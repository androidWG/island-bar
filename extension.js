// island-bar: GNOME Shell 50 top-bar islands. Wiring only; all behaviour lives
// in lib/.

import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Settings} from './lib/settings.js';
import {FrameQueue} from './lib/geometry.js';
import {Grain} from './lib/grain.js';
import {Appearance} from './lib/appearance.js';
import {BarStyle} from './lib/bar.js';
import {Capsules} from './lib/capsules.js';
import {loadBlur, BlurManager} from './lib/blur.js';
import {Maximized} from './lib/maximized.js';
import {Bms} from './lib/bms.js';
import {OverviewGeometry} from './lib/overview-geometry.js';

const STYLE_KEYS = [
    'background-color', 'background-opacity', 'blur-size', 'blur-brightness',
    'grain-amount', 'island-gap', 'island-inset', 'border-enabled', 'border-color', 'border-opacity',
];
const BAR_KEYS = [
    'padding-top', 'padding-bottom', 'padding-horizontal', 'bar-height',
    'indicator-opacity', 'indicator-border-enabled', 'padding-maximized',
];

export default class IslandBarExtension extends Extension {
    constructor(metadata) {
        super(metadata);
        this._enabled = false;
        this._settings = null;
        this._frame = null;
        this._grain = null;
        this._appearance = null;
        this._bar = null;
        this._capsules = null;
        this._blur = null;
        this._maximized = null;
        this._bms = null;
        this._overviewGeometry = null;
        this._theme = null;
        this._scaleId = 0;
        this._monitorsId = 0;
        this._overviewShowingId = 0;
        this._overviewHiddenId = 0;
    }

    async enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        try {
            this._settings = new Settings(this.getSettings());
            this._frame = new FrameQueue(() => this._capsules?.recompute());

            this._grain = new Grain(this._settings, () => this._frame?.queue());
            this._grain.enable();
            this._appearance = new Appearance(this._settings, this._grain);

            const Blur = await loadBlur();
            if (!this._enabled) {
                this._cleanup();
                return;
            }
            this._blur = Blur ? new BlurManager(Blur, this._settings) : null;

            this._bar = new BarStyle(this._settings);
            this._bar.enable();

            this._capsules = new Capsules({
                settings: this._settings,
                appearance: this._appearance,
                blur: this._blur,
                frame: this._frame,
            });
            this._capsules.enable();

            this._maximized = new Maximized({
                settings: this._settings,
                bar: this._bar,
                appearance: this._appearance,
                onStateChanged: active => this._capsules?.setMaximized(active),
            });
            this._maximized.enable();

            this._bms = new Bms();
            this._bms.enable();

            this._overviewGeometry = new OverviewGeometry();
            this._overviewGeometry.enable();

            this._settings.connectChanged(BAR_KEYS, () => {
                this._bar?.refresh();
                this._maximized?.refresh();
                this._frame?.queue();
            });
            this._settings.connectChanged(STYLE_KEYS, () => {
                this._appearance?.invalidate();
                this._maximized?.refresh();
                this._frame?.queue();
            });

            // A mode switch rebuilds the capsule pool: Blur my Shell only looks
            // at a surface once, so the opt-in class must be on the actor before
            // it first joins Main.uiGroup. The capsules then restyle themselves.
            this._settings.connectChanged(['blur-mode'], () => {
                this._appearance?.invalidate();
                this._capsules?.reload();
            });
            this._settings.connectChanged(['opaque-when-maximized'],
                () => this._maximized?.refresh());

            this._theme = St.ThemeContext.get_for_stage(global.stage);
            this._scaleId = this._theme.connect('notify::scale-factor', () => {
                this._appearance?.invalidate();
                this._bar?.refresh();
                this._maximized?.refresh();
                this._frame?.queue();
            });

            this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
                this._bar?.refresh();
                this._frame?.queue();
            });

            this._bar.setOverviewHidden(Main.overview.visible);
            this._overviewShowingId = Main.overview.connect('showing',
                () => this._bar?.setOverviewHidden(true));
            this._overviewHiddenId = Main.overview.connect('hidden',
                () => this._bar?.setOverviewHidden(false));

            this._frame.queue();
        } catch (e) {
            console.error(`island-bar: enable failed: ${e}\n${e.stack ?? ''}`);
            this._cleanup();
            this._enabled = false;
        }
    }

    disable() {
        if (!this._enabled && !this._settings)
            return;
        this._enabled = false;
        this._cleanup();
    }

    _cleanup() {
        const safe = (label, fn) => {
            try {
                fn();
            } catch (e) {
                console.error(`island-bar: cleanup of ${label} failed: ${e}`);
            }
        };

        safe('scale signal', () => {
            if (this._scaleId && this._theme)
                this._theme.disconnect(this._scaleId);
        });
        this._scaleId = 0;
        this._theme = null;

        safe('monitor signal', () => {
            if (this._monitorsId)
                Main.layoutManager.disconnect(this._monitorsId);
        });
        this._monitorsId = 0;

        safe('overview signals', () => {
            if (this._overviewShowingId)
                Main.overview.disconnect(this._overviewShowingId);
            if (this._overviewHiddenId)
                Main.overview.disconnect(this._overviewHiddenId);
        });
        this._overviewShowingId = 0;
        this._overviewHiddenId = 0;

        safe('overview geometry', () => this._overviewGeometry?.destroy());
        this._overviewGeometry = null;

        safe('bms', () => this._bms?.destroy());
        this._bms = null;

        safe('maximized', () => this._maximized?.destroy());
        this._maximized = null;

        safe('capsules', () => this._capsules?.destroy());
        this._capsules = null;

        safe('frame queue', () => this._frame?.destroy());
        this._frame = null;

        safe('blur', () => this._blur?.destroy());
        this._blur = null;

        safe('bar', () => this._bar?.destroy());
        this._bar = null;

        safe('grain', () => this._grain?.destroy());
        this._grain = null;

        safe('appearance', () => {
            this._appearance = null;
        });

        safe('settings', () => this._settings?.destroy());
        this._settings = null;
    }
}