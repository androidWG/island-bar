// The overview paints the live wallpaper clipped to the work area, and lays the
// HIDDEN-state workspace box at the work area too. The strip behind the top bar
// is therefore painted by the overview backdrop (#222226), which island-bar's
// transparent panel shows as a grey flash while the overview closes. Both
// decisions are made in private shell methods; patch them on the prototype to
// cover the full monitor, and restore the exact originals on disable.

import Graphene from 'gi://Graphene';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {WorkspaceBackground} from 'resource:///org/gnome/shell/ui/workspace.js';
import {ControlsState} from 'resource:///org/gnome/shell/ui/overviewControls.js';

export class OverviewGeometry {
    constructor() {
        this._enabled = false;
        this._originalClipBounds = null;
        this._originalBorderRadius = null;
        this._layoutPrototype = null;
        this._originalComputeBox = null;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        this._patchClipBounds();
        this._patchBorderRadius();
        this._patchWorkspaceBox();
        this._refreshClipBounds();
    }

    _patchClipBounds() {
        this._originalClipBounds = WorkspaceBackground.prototype._updateRoundedClipBounds;
        WorkspaceBackground.prototype._updateRoundedClipBounds = function () {
            const monitor = Main.layoutManager.monitors[this._monitorIndex];
            const workArea = this._workarea;

            // 0 while the overview is hidden, 1 in the window picker and app
            // grid. Blend the stock work-area rect into the monitor rect so the
            // wallpaper grows to the top of the screen with the closing
            // overview, and the workspace card keeps its rounded corners at the
            // picker size instead of showing a monitor-sized square crop.
            const t = Math.min(1, Math.max(0, this._stateAdjustment.value));

            const rect = new Graphene.Rect();
            rect.origin.x = Math.round((workArea.x - monitor.x) * t);
            rect.origin.y = Math.round((workArea.y - monitor.y) * t);
            rect.size.width = Math.round(
                workArea.width + (monitor.width - workArea.width) * (1 - t));
            rect.size.height = Math.round(
                workArea.height + (monitor.height - workArea.height) * (1 - t));

            this._bgManager.backgroundActor.content.set_rounded_clip_bounds(rect);
        };
    }

    // The clip bounds above depend on the overview state, but the shell only
    // recomputes them when the background or the work area changes. The state
    // adjustment updates the corner radius on every frame of the transition, so
    // recompute the bounds from there.
    _patchBorderRadius() {
        this._originalBorderRadius = WorkspaceBackground.prototype._updateBorderRadius;
        const original = this._originalBorderRadius;
        WorkspaceBackground.prototype._updateBorderRadius = function () {
            original.call(this);
            this._updateRoundedClipBounds();
        };
    }

    // The HIDDEN box is the one the wallpaper is allocated to while the overview
    // closes, so it must span the monitor instead of the work area.
    // WINDOW_PICKER and APP_GRID keep their own layout: their work-area offset
    // must stay, or the whole overview shifts up.
    _patchWorkspaceBox() {
        const layout = Main.overview._overview?.controls?.layout_manager;
        if (!layout) {
            console.error('island-bar: overview layout unavailable; ' +
                'the overview wallpaper stays at the work area');
            return;
        }

        // ControlsManagerLayout is not exported; the instance prototype is the
        // only handle on the method.
        this._layoutPrototype = Object.getPrototypeOf(layout);
        this._originalComputeBox =
            this._layoutPrototype._computeWorkspacesBoxForState;

        const original = this._originalComputeBox;
        this._layoutPrototype._computeWorkspacesBoxForState =
            function (state, box, ...args) {
                if (state !== ControlsState.HIDDEN)
                    return original.call(this, state, box, ...args);

                // vfunc_allocate shifts the box down by the work-area offset
                // before calling this, so it starts at the panel and is only
                // work-area tall. Move it back to the monitor origin and add
                // the height above it back.
                const offsetY = box.y1;
                const fullBox = box.copy();
                const [width, height] = fullBox.get_size();
                fullBox.set_origin(0, 0);
                fullBox.set_size(width, height + offsetY);
                return fullBox;
            };
    }

    // WorkspaceBackground instances created before enable() already applied the
    // stock clip, so refresh the existing ones now.
    _refreshClipBounds() {
        for (const background of this._backgrounds())
            background._updateRoundedClipBounds();
    }

    *_backgrounds() {
        const display = Main.overview._overview?.controls?._workspacesDisplay;
        if (!display?._workspacesViews)
            return;

        for (const view of display._workspacesViews) {
            const workspaces = view._workspaces ?? [view._workspace];
            for (const workspace of workspaces) {
                if (workspace?._background)
                    yield workspace._background;
            }
        }
    }

    destroy() {
        if (!this._enabled)
            return;
        this._enabled = false;

        if (this._originalClipBounds) {
            WorkspaceBackground.prototype._updateRoundedClipBounds =
                this._originalClipBounds;
            this._originalClipBounds = null;
        }

        if (this._originalBorderRadius) {
            WorkspaceBackground.prototype._updateBorderRadius =
                this._originalBorderRadius;
            this._originalBorderRadius = null;
        }

        if (this._layoutPrototype && this._originalComputeBox) {
            this._layoutPrototype._computeWorkspacesBoxForState =
                this._originalComputeBox;
            this._layoutPrototype = null;
            this._originalComputeBox = null;
        }

        // Put the restored work-area clip back on whatever is already on screen.
        this._refreshClipBounds();
    }
}