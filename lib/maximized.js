// Maximize state machine: while a window is maximized on the primary monitor,
// collapse the bar padding and cross-fade the islands with one opaque
// full-width maxBar capsule.

import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {FrameQueue} from './geometry.js';
import {MaxBar} from './maxbar.js';

const FADE_MS = 200;

export class Maximized {
    constructor({settings, bar, onStateChanged}) {
        this._settings = settings;
        this._bar = bar;
        this._onStateChanged = onStateChanged;
        this._maxBar = new MaxBar(settings, () => settings.blurEnabled);

        this._frame = new FrameQueue(() => this._check());
        this._connections = [];
        this._windowSignals = new Map();
        this._metaSignals = new Map();
        this._active = false;
        this._enabled = false;
    }

    enable() {
        this._enabled = true;
        this._frame.queue();

        this._listen(global.display, 'window-created', (_display, window) => {
            this._trackWindow(window);
            this._onWindowEvent();
        });
        this._listen(global.display, 'window-entered-monitor', () => this._onWindowEvent());
        this._listen(global.display, 'window-left-monitor', () => this._onWindowEvent());
        this._listen(global.window_manager, 'switch-workspace', () => this._onWindowEvent());
        this._listen(global.window_group, 'child-added', () => this._onWindowEvent());
        this._listen(global.window_group, 'child-removed', () => this._onWindowEvent());
        this._listen(Main.layoutManager, 'monitors-changed', () => this._onWindowEvent());
        this._listen(Main.sessionMode, 'updated', () => this._onWindowEvent());

        this._listen(Main.overview, 'showing', () => this._maxBar.setOverviewHidden(true));
        this._listen(Main.overview, 'hidden', () => {
            // Only bring the maxBar back if the maximized state is still active;
            // otherwise it stays hidden and a black bar would linger at the top.
            this._maxBar.setOverviewHidden(!this._active);
            this._frame.queue();
        });

        this._syncWindowSignals();
        this._trackExistingWindows();
        this._frame?.queue();
    }

    refresh() {
        this._frame?.queue();
    }

    _listen(object, signal, callback) {
        try {
            this._connections.push([object, object.connect(signal, callback)]);
        } catch (e) {
            console.error(`island-bar: could not connect ${signal}: ${e}`);
        }
    }

    _onWindowEvent() {
        this._trackExistingWindows();
        this._syncWindowSignals();
        this._frame.queue();
    }

    _allWindows() {
        try {
            return global.display.list_all_windows?.() ?? [];
        } catch {
            return [];
        }
    }

    _trackExistingWindows() {
        for (const window of this._allWindows())
            this._trackWindow(window);
    }

    // Meta windows outlive their actors, so maximize/minimize notifications are
    // attached to the window itself. This catches windows that are mapped (or
    // maximized) before the actor tracking below has seen them.
    _trackWindow(window) {
        if (!window || this._metaSignals.has(window))
            return;

        const callback = () => this._onWindowEvent();
        const ids = [];
        for (const signal of ['notify::maximized-horizontally',
            'notify::maximized-vertically', 'notify::fullscreen',
            'notify::minimized']) {
            const id = this._tryConnect(window, signal, callback);
            if (id)
                ids.push(id);
        }

        let unmanagedId = 0;
        if (ids.length || window.maximized_horizontally || window.maximized_vertically) {
            unmanagedId = this._tryConnect(window, 'unmanaged', () => {
                this._untrackWindow(window);
                this._onWindowEvent();
            });
        }

        this._metaSignals.set(window, {ids, unmanagedId});
    }

    _untrackWindow(window) {
        const data = this._metaSignals.get(window);
        if (!data)
            return;
        for (const id of data.ids) {
            try {
                window.disconnect(id);
            } catch { /* window gone */ }
        }
        if (data.unmanagedId) {
            try {
                window.disconnect(data.unmanagedId);
            } catch { /* window gone */ }
        }
        this._metaSignals.delete(window);
    }

    _tryConnect(object, signal, callback) {
        try {
            return object.connect(signal, callback);
        } catch {
            return 0;
        }
    }

    _syncWindowSignals() {
        const actors = global.get_window_actors();
        const alive = new Set(actors);

        for (const [actor, data] of this._windowSignals) {
            if (!alive.has(actor))
                this._disconnectWindow(actor, data);
        }

        for (const actor of actors) {
            if (this._windowSignals.has(actor))
                continue;

            const callback = () => this._onWindowEvent();
            const data = {
                ids: [
                    this._tryConnect(actor, 'notify::visible', callback),
                    this._tryConnect(actor, 'size-changed', callback),
                    this._tryConnect(actor, 'shown', callback),
                    this._tryConnect(actor, 'notify::minimized', callback),
                ].filter(id => id !== 0),
                window: actor.meta_window,
                windowIds: [],
            };
            if (data.window) {
                const signals = [
                    'notify::minimized',
                    'notify::maximized-horizontally',
                    'notify::maximized-vertically',
                ];
                for (const signal of signals) {
                    const id = this._tryConnect(data.window, signal, callback);
                    if (id)
                        data.windowIds.push(id);
                }
            }
            this._windowSignals.set(actor, data);
        }
    }

    _disconnectWindow(actor, data) {
        for (const id of data.ids) {
            try {
                actor.disconnect(id);
            } catch { /* actor gone */ }
        }
        for (const id of data.windowIds) {
            try {
                data.window.disconnect(id);
            } catch { /* window gone */ }
        }
        this._windowSignals.delete(actor);
    }

    _computeActive() {
        if (!this._settings.opaqueWhenMaximized)
            return false;

        const primary = Main.layoutManager.primaryMonitor;
        const primaryIndex = Main.layoutManager.primaryIndex;
        if (!primary || primaryIndex < 0)
            return false;

        for (const actor of global.get_window_actors()) {
            const window = actor.meta_window;
            if (!window || window.get_monitor() !== primaryIndex)
                continue;
            if (!window.showing_on_its_workspace())
                continue;
            if (window.is_hidden())
                continue;
            if (window.get_window_type() === Meta.WindowType.DESKTOP)
                continue;
            if (window.is_fullscreen())
                continue;
            if (!window.maximized_horizontally && !window.maximized_vertically)
                continue;
            return true;
        }
        return false;
    }

    _check() {
        if (!this._enabled)
            return;

        if (this._active)
            this._maxBar.layout();

        // While the overview is open the stock transparent bar is shown; do
        // not start or stop the maximized state until it is closed again.
        if (Main.overview.visible)
            return;

        this._setActive(this._computeActive());
    }

    _setActive(active) {
        if (this._active === active)
            return;
        this._active = active;

        if (active)
            this._enter();
        else
            this._leave();
    }

    _enter() {
        this._bar?.setCollapsed(true);
        this._maxBar.show();
        this._onStateChanged?.(true);
    }

    _leave() {
        this._bar?.setCollapsed(false);
        this._maxBar.hide();
        this._onStateChanged?.(false);
    }

    destroy() {
        this._enabled = false;
        this._frame?.destroy();
        this._frame = null;

        for (const [object, id] of this._connections) {
            try {
                object.disconnect(id);
            } catch { /* already gone */ }
        }
        this._connections = [];

        for (const [actor, data] of this._windowSignals)
            this._disconnectWindow(actor, data);
        this._windowSignals.clear();

        for (const window of [...this._metaSignals.keys()])
            this._untrackWindow(window);
        this._metaSignals.clear();

        this._maxBar.destroy();
        this._bar?.setCollapsed(false);
        this._bar = null;
        this._settings = null;
        this._onStateChanged = null;
        this._active = false;
    }
}