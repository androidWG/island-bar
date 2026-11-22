// The opaque full-width actor shown while a window is maximized.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {getScaleFactor} from './geometry.js';
import {colorToCss} from './appearance.js';
import {addCapsuleActor} from './chrome.js';

const NAME = 'island-bar-maxbar';

export class MaxBar {
    constructor(settings, blurEnabledGetter) {
        this._settings = settings;
        this._blurEnabled = blurEnabledGetter;
        this._actor = null;
    }

    ensure() {
        if (this._actor)
            return;

        this._actor = new St.Widget({
            name: NAME,
            reactive: false,
            opacity: 0,
            width: 1,
            height: 1,
        });

        addCapsuleActor(this._actor);
    }

    layout() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!this._actor || !monitor)
            return;

        const scale = getScaleFactor();
        // The panel keeps its vertical padding while maximized when asked, so the
        // opaque bar has to grow with it to cover the whole bar region.
        const vertical = this._settings.paddingMaximized
            ? this._settings.paddingTop + this._settings.paddingBottom
            : 0;
        const height = Math.max(1, Math.round((this._settings.barHeight + vertical) * scale));
        const color = colorToCss(this._settings.backgroundColor, true);

        this._actor.set_position(monitor.x, monitor.y);
        this._actor.set_size(monitor.width, height);
        this._actor.style = `background-color: ${color}; border-radius: 0px;`;
    }

    show() {
        this.ensure();
        this.layout();
        this._fade(255, 200);
    }

    hide() {
        if (this._actor)
            this._fade(0, 200);
    }

    setOverviewHidden(hidden) {
        if (this._actor)
            this._fade(hidden ? 0 : 255, hidden ? 150 : 200);
    }

    _fade(opacity, duration) {
        if (!this._settings.animationsEnabled) {
            this._actor.remove_transition('opacity');
            this._actor.opacity = opacity;
            return;
        }
        this._actor.ease({
            opacity,
            duration,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    destroy() {
        if (!this._actor)
            return;
        try {
            Main.layoutManager.removeChrome(this._actor);
        } catch { /* not tracked */ }
        this._actor.destroy();
        this._actor = null;
        this._settings = null;
    }
}