// Capsule pool and signal wiring. Rects are computed in lib/rects.js; this
// module owns chrome actors, overview/maximized opacity, and trigger signals.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {collectSpecs} from './rects.js';
import {addCapsuleActor} from './chrome.js';

const CAPSULE_NAME = 'island-bar-capsule';
const FULL_OPACITY = 255;
const OVERVIEW_FADE_MS = 150;
const MAXIMIZED_FADE_MS = 200;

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
        this._enabled = false;
    }

    get _boxes() {
        return [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox]
            .filter(box => !!box);
    }

    enable() {
        this._enabled = true;

        this._listen(Main.panel, 'notify::allocation', () => this._frame.queue());
        this._listen(Main.panel, 'notify::visible', () => this._frame.queue());

        for (const box of this._boxes) {
            this._listen(box, 'notify::allocation', () => this._frame.queue());
            this._listen(box, 'child-added', () => {
                this._syncChildSignals();
                this._frame.queue();
            });
            this._listen(box, 'child-removed', () => {
                this._syncChildSignals();
                this._frame.queue();
            });
        }

        this._listen(Main.layoutManager, 'monitors-changed', () => {
            this._syncChildSignals();
            this._frame.queue();
        });

        const primary = Main.layoutManager.primaryMonitor;
        if (primary && typeof primary.connect === 'function')
            this._listen(primary, 'notify::geometry', () => this._frame.queue());

        this._listen(Main.sessionMode, 'updated', () => this._frame.queue());
        this._listen(global.display, 'workareas-changed', () => this._frame.queue());

        this._listen(Main.overview, 'showing', () => {
            this._overviewHidden = true;
            this._applyHidden(OVERVIEW_FADE_MS);
        });
        this._listen(Main.overview, 'hidden', () => {
            this._overviewHidden = false;
            this._applyHidden(OVERVIEW_FADE_MS);
            this._frame.queue();
        });

        this._syncChildSignals();
        this._frame.queue();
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
            for (const child of box.get_children()) {
                seen.add(child);
                if (this._childSignals.has(child))
                    continue;
                try {
                    const id = child.connect('notify::visible', () => this._frame.queue());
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

    recompute() {
        if (!this._enabled)
            return;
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
        const wanted = this._overviewHidden || this._maximizedHidden ? 0 : FULL_OPACITY;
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

    _applyHidden(duration) {
        const target = this._overviewHidden || this._maximizedHidden ? 0 : FULL_OPACITY;
        for (const capsule of this._capsules) {
            if (capsule.actor.opacity === target)
                continue;
            capsule.actor.ease({
                opacity: target,
                duration,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    destroy() {
        this._enabled = false;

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