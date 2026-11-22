// Capsule pool and signal wiring. Rects are computed in lib/rects.js; this
// module owns chrome actors, overview/maximized opacity, and trigger signals.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {collectSpecs} from './rects.js';
import {addCapsuleActor} from './chrome.js';

const CAPSULE_NAME = 'island-bar-capsule';
const FULL_OPACITY = 255;
const OVERVIEW_FADE_MS = 450;
const MAXIMIZED_FADE_MS = 450;
const OVERVIEW_FADE_DELAY_MS = 100;
const MIN_CONTENT_HEIGHT = 16;

export class Capsules {
    constructor({settings, appearance, blur, frame}) {
        this._settings = settings;
        this._appearance = appearance;
        this._blur = blur;
        this._frame = frame;

        this._capsules = [];
        this._connections = [];
        this._childSignals = new Map();
        this._overviewHidden = Main.overview.visible;
        this._maximizedHidden = false;
        this._hideDelayId = 0;
        this._enabled = false;
    }

    get _boxes() {
        return [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox]
            .filter(box => !!box);
    }

    enable() {
        this._enabled = true;

        this._listen(Main.panel, 'notify::allocation', () => this._frame?.queue());
        this._listen(Main.panel, 'notify::visible', () => this._frame?.queue());

        for (const box of this._boxes) {
            this._listen(box, 'notify::allocation', () => this._frame?.queue());
            this._listen(box, 'child-added', () => {
                this._syncChildSignals();
                this._frame?.queue();
            });
            this._listen(box, 'child-removed', () => {
                this._syncChildSignals();
                this._frame?.queue();
            });
        }

        this._listen(Main.layoutManager, 'monitors-changed', () => {
            this._syncChildSignals();
            this._frame?.queue();
        });

        const primary = Main.layoutManager.primaryMonitor;
        if (primary && typeof primary.connect === 'function')
            this._listen(primary, 'notify::geometry', () => this._frame?.queue());

        this._listen(Main.sessionMode, 'updated', () => this._frame?.queue());
        this._listen(global.display, 'workareas-changed', () => this._frame?.queue());

        // Both signals fire when the overview transition starts, so the fade
        // runs alongside the overview animation instead of after it. A short
        // delay keeps the islands on screen through the first beat.
        this._listen(Main.overview, 'showing', () => {
            this._overviewHidden = true;
            this._applyHidden(OVERVIEW_FADE_MS, OVERVIEW_FADE_DELAY_MS);
        });
        this._listen(Main.overview, 'hiding', () => {
            this._overviewHidden = false;
            this._applyHidden(OVERVIEW_FADE_MS, OVERVIEW_FADE_DELAY_MS);
        });
        this._listen(Main.overview, 'hidden', () => this._frame?.queue());

        this._syncChildSignals();
        // Capsules created while the overview is already open must start
        // without blur, matching their starting opacity.
        this._blur?.setFade(this._hidden ? 0 : 1);
        this._frame?.queue();
    }

    get _hidden() {
        return this._overviewHidden || this._maximizedHidden;
    }

    setMaximized(hidden) {
        if (this._maximizedHidden === hidden)
            return;
        this._maximizedHidden = hidden;
        this._applyHidden(MAXIMIZED_FADE_MS);
    }

    _listen(object, signal, callback) {
        try {
            this._connections.push([object, object.connect(signal, callback)]);
        } catch (e) {
            console.error(`island-bar: could not connect ${signal}: ${e}`);
        }
    }

    _syncChildSignals() {
        const seen = new Set();
        for (const box of this._boxes) {
            let children;
            try {
                children = box.get_children();
            } catch { /* box disposed during teardown */ continue; }
            for (const child of children) {
                seen.add(child);
                if (this._childSignals.has(child))
                    continue;
                try {
                    const id = child.connect('notify::visible', () => this._frame?.queue());
                    this._childSignals.set(child, id);
                } catch { /* child already gone */ }
            }
        }

        for (const [child, id] of this._childSignals) {
            if (seen.has(child))
                continue;
            try {
                child.disconnect(id);
            } catch { /* already destroyed */ }
            this._childSignals.delete(child);
        }
    }

    // Gap and inset are applied as real margins on the panel children, so the
    // indicators themselves move and shrink; the capsule then covers each child
    // exactly and can never be smaller than the pill painted on it.
    _applyMargins() {
        if (!this._settings)
            return;

        const settings = this._settings;
        const gap = settings.islandGap;
        const inset = settings.islandInset;
        const vertical = Math.min(inset,
            Math.max(0, Math.floor((settings.barHeight - MIN_CONTENT_HEIGHT) / 2)));
        const half = Math.floor(gap / 2);
        const rest = gap - half;

        for (const box of this._boxes) {
            let children;
            try {
                children = box.get_children();
            } catch { /* box disposed during teardown */ continue; }

            const visible = children.filter(child =>
                child.visible && child.opacity > 0 &&
                child.width > 1 && child.height > 1);
            const first = visible[0] ?? null;
            const last = visible[visible.length - 1] ?? null;

            for (const child of children) {
                const shown = visible.includes(child);
                this._setMargins(child,
                    shown && child === first ? inset : shown ? half : 0,
                    shown && child === last ? inset : shown ? rest : 0,
                    shown ? vertical : 0,
                    shown ? vertical : 0);
            }
        }
    }

    _setMargins(actor, left, right, top, bottom) {
        try {
            if (actor.get_margin_left() !== left)
                actor.set_margin_left(left);
            if (actor.get_margin_right() !== right)
                actor.set_margin_right(right);
            if (actor.get_margin_top() !== top)
                actor.set_margin_top(top);
            if (actor.get_margin_bottom() !== bottom)
                actor.set_margin_bottom(bottom);
        } catch { /* child destroyed */ }
    }

    _resetMargins() {
        for (const box of this._boxes) {
            let children;
            try {
                children = box.get_children();
            } catch { /* box disposed */ continue; }
            for (const child of children)
                this._setMargins(child, 0, 0, 0, 0);
        }
    }

    recompute() {
        if (!this._enabled)
            return;
        this._applyMargins();
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor) {
            this._applySpecs([]);
            return;
        }

        const context = St.ThemeContext.get_for_stage(global.stage);
        const scale = context?.scale_factor > 0 ? context.scale_factor : 1;
        const specs = collectSpecs({
            settings: this._settings,
            boxes: this._boxes,
            monitor,
            scale,
            panelVisible: Main.panel.visible,
        });
        this._applySpecs(specs);
    }

    _createCapsule() {
        const wanted = this._hidden ? 0 : FULL_OPACITY;
        const actor = new St.Widget({
            name: CAPSULE_NAME,
            reactive: false,
            opacity: wanted,
            width: 1,
            height: 1,
        });

        addCapsuleActor(actor);
        return {actor};
    }

    _applySpecs(specs) {
        while (this._capsules.length < specs.length)
            this._capsules.push(this._createCapsule());

        for (let i = 0; i < specs.length; i++) {
            const capsule = this._capsules[i];
            const spec = specs[i];
            capsule.actor.set_position(spec.x, spec.y);
            capsule.actor.set_size(spec.w, spec.h);
            this._appearance.apply(capsule.actor, spec);
            this._blur?.apply(capsule.actor, spec);
        }

        while (this._capsules.length > specs.length)
            this._removeCapsule(this._capsules.pop());
    }

    _removeCapsule(capsule) {
        this._blur?.forget(capsule.actor);
        try {
            Main.layoutManager.removeChrome(capsule.actor);
        } catch { /* not tracked */ }
        capsule.actor.destroy();
    }

    _applyHidden(duration, delay = 0) {
        this._cancelHideDelay();

        const wait = this._settings.animationsEnabled ? delay : 0;
        if (wait <= 0) {
            this._applyHiddenNow(duration);
            return;
        }

        this._hideDelayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait, () => {
            this._hideDelayId = 0;
            this._applyHiddenNow(duration);
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._hideDelayId, '[island-bar] capsule fade delay');
    }

    _cancelHideDelay() {
        if (!this._hideDelayId)
            return;
        GLib.source_remove(this._hideDelayId);
        this._hideDelayId = 0;
    }

    _applyHiddenNow(duration) {
        const hidden = this._hidden;
        const target = hidden ? 0 : FULL_OPACITY;
        const ms = this._settings.animationsEnabled ? duration : 0;

        for (const capsule of this._capsules) {
            if (capsule.actor.opacity === target)
                continue;
            if (!ms) {
                capsule.actor.remove_transition('opacity');
                capsule.actor.opacity = target;
                continue;
            }
            capsule.actor.ease({
                opacity: target,
                duration: ms,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }

        // The blur cannot fade through opacity (BACKGROUND mode pins its own
        // alpha), so animate its radius/brightness in step with the capsules.
        if (ms)
            this._blur?.fadeTo(hidden ? 0 : 1, ms);
        else
            this._blur?.setFade(hidden ? 0 : 1);
    }

    destroy() {
        this._enabled = false;

        this._cancelHideDelay();
        this._resetMargins();
        for (const [object, id] of this._connections) {
            try {
                object.disconnect(id);
            } catch { /* already gone */ }
        }
        this._connections = [];

        for (const [child, id] of this._childSignals) {
            try {
                child.disconnect(id);
            } catch { /* already destroyed */ }
        }
        this._childSignals.clear();

        for (const capsule of this._capsules)
            this._removeCapsule(capsule);
        this._capsules = [];
        this._frame = null;
        this._appearance = null;
        this._blur = null;
        this._settings = null;
    }
}