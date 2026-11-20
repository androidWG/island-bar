// Blur my Shell coexistence. BMS paints a full-width blurred strip inside the
// panel box for its Panel blur; while island-bar is enabled we hide it by
// actor name only, never importing BMS modules or touching its settings.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const BMS_UUID = 'blur-my-shell@aunetx';
const GROUP_NAME = 'bms-panel-backgroundgroup';
const WIDGET_NAME = 'bms-panel-blurred-widget';

export class Bms {
    constructor() {
        this._targets = new Map();
        this._connections = [];
        this._enabled = false;
    }

    enable() {
        this._enabled = true;

        this._listen(Main.layoutManager.panelBox, 'child-added', () => this._sync());
        this._listen(Main.layoutManager.panelBox, 'child-removed', () => this._sync());

        if (Main.extensionManager) {
            this._listen(Main.extensionManager, 'extension-state-changed', (...args) => {
                const isBms = args.some(arg =>
                    arg === BMS_UUID || arg?.uuid === BMS_UUID);
                if (isBms)
                    this._sync();
            });
        }

        this._sync();
    }

    _listen(object, signal, callback) {
        try {
            this._connections.push([object, object.connect(signal, callback)]);
        } catch (e) {
            console.error(`island-bar: could not connect ${signal}: ${e}`);
        }
    }

    _findTargets() {
        const found = new Set();
        const panelBox = Main.layoutManager.panelBox;

        for (const child of panelBox.get_children()) {
            if (child.name === GROUP_NAME) {
                found.add(child);
                continue;
            }
            if (child.name === WIDGET_NAME) {
                found.add(child);
                continue;
            }
            for (const grandchild of child.get_children?.() ?? []) {
                if (grandchild.name === GROUP_NAME || grandchild.name === WIDGET_NAME)
                    found.add(grandchild);
            }
        }
        return found;
    }

    _sync() {
        if (!this._enabled)
            return;

        const found = this._findTargets();

        for (const [actor, target] of this._targets) {
            if (found.has(actor))
                continue;
            try {
                actor.disconnect(target.id);
            } catch { /* actor gone */ }
            try {
                actor.opacity = target.opacity;
            } catch { /* actor gone */ }
            this._targets.delete(actor);
        }

        for (const actor of found) {
            if (!this._targets.has(actor)) {
                const opacity = actor.opacity;
                const id = actor.connect('notify::opacity', () => {
                    if (actor.opacity !== 0)
                        actor.opacity = 0;
                });
                this._targets.set(actor, {id, opacity});
            }
            if (actor.opacity !== 0)
                actor.opacity = 0;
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

        for (const [actor, target] of this._targets) {
            try {
                actor.disconnect(target.id);
            } catch { /* actor gone */ }
            try {
                actor.opacity = target.opacity;
            } catch { /* actor gone */ }
        }
        this._targets.clear();
    }
}