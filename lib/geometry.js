// Shared single-shot BEFORE_REDRAW scheduler and scale helper.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

export function getScaleFactor() {
    try {
        const context = St.ThemeContext.get_for_stage(global.stage);
        const scale = context?.scale_factor;
        return Number.isFinite(scale) && scale > 0 ? scale : 1;
    } catch {
        return 1;
    }
}

// Queues one callback for the next before-redraw pass. Further queue() calls
// before the pass only mark the flag: no duplicate later sources, no work while
// the frame stays clean.
export class FrameQueue {
    constructor(callback) {
        this._callback = callback;
        this._source = 0;
        this._dirty = false;
        this._destroyed = false;
    }

    queue() {
        if (this._destroyed || !this._callback)
            return 0;
        this._dirty = true;
        if (this._source)
            return this._source;
        this._source = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._source = 0;
            if (this._dirty && !this._destroyed) {
                this._dirty = false;
                this._callback();
            }
            return GLib.SOURCE_REMOVE;
        });
        return this._source;
    }

    destroy() {
        this._destroyed = true;
        this._dirty = false;
        this._callback = null;
        if (this._source) {
            try {
                global.compositor.get_laters().remove(this._source);
            } catch { /* source already removed */ }
            this._source = 0;
        }
    }
}