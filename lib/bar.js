// Installs the runtime-generated panel stylesheet. The panel itself only
// becomes transparent and gets the configured height/padding; capsules paint
// all backgrounds.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const STYLE_CLASS = 'island-bar';

export class BarStyle {
    constructor(settings) {
        this._settings = settings;
        this._theme = null;
        this._file = null;
        this._path = null;
        this._collapsed = false;
    }

    enable() {
        const dir = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'island-bar']);
        try {
            GLib.mkdir_with_parents(dir, 0o755);
        } catch (e) {
            console.error(`island-bar: could not create stylesheet directory: ${e}`);
        }
        this._path = GLib.build_filenamev([dir, 'extension.css']);
        this._theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        this.refresh();
        Main.panel.add_style_class_name(STYLE_CLASS);
    }

    setCollapsed(collapsed) {
        if (this._collapsed === collapsed)
            return;
        this._collapsed = collapsed;
        this.refresh();
    }

    // St CSS pixels are logical; StThemeNode applies the scale factor itself,
    // so settings values go into the stylesheet unscaled.
    refresh() {
        if (!this._theme || !this._path)
            return;

        const top = this._collapsed ? 0 : this._settings.paddingTop;
        const bottom = this._collapsed ? 0 : this._settings.paddingBottom;
        const side = this._collapsed ? 0 : this._settings.paddingHorizontal;
        const height = this._settings.barHeight;

        // Indicators that paint their own pill (recording/sharing) use theme
        // colours as an inset box-shadow. Only override when the user asks for
        // less than full opacity; at 100% the stock rules (and their hover
        // states) stay untouched.
        const indicator = Math.round(this._settings.indicatorOpacity * 1000) / 1000;
        const indicatorCss = indicator < 1
            ? `#panel.${STYLE_CLASS}.${STYLE_CLASS} .panel-button.screen-recording-indicator {
    box-shadow: inset 0 0 0 100px rgba(192, 28, 40, ${indicator}) !important;
}
#panel.${STYLE_CLASS}.${STYLE_CLASS} .panel-button.screen-sharing-indicator {
    box-shadow: inset 0 0 0 100px rgba(255, 120, 0, ${indicator}) !important;
}
`
            : '';

        const css = `/* The class is repeated to out-rank Blur my Shell's #panel.dark-panel
   skin, which is equally specific but loads after this sheet. */
#panel.${STYLE_CLASS}.${STYLE_CLASS} {
    background-color: transparent !important;
    background-gradient-start: transparent !important;
    background-gradient-end: transparent !important;
    box-shadow: none !important;
    border: none !important;
    height: ${height}px !important;
    margin: ${top}px ${side}px ${bottom}px ${side}px !important;
}
${indicatorCss}`;

        if (!GLib.file_set_contents(this._path, css))
            return;

        const file = Gio.File.new_for_path(this._path);
        try {
            if (this._file)
                this._theme.unload_stylesheet(this._file);
            this._theme.load_stylesheet(file);
            this._file = file;
        } catch (e) {
            console.error(`island-bar: stylesheet load failed: ${e}`);
        }
    }

    destroy() {
        try {
            Main.panel.remove_style_class_name(STYLE_CLASS);
        } catch { /* panel gone */ }

        if (this._theme && this._file) {
            try {
                this._theme.unload_stylesheet(this._file);
            } catch { /* theme gone */ }
        }
        this._file = null;
        this._theme = null;

        if (this._path) {
            try {
                Gio.File.new_for_path(this._path).delete(null);
            } catch { /* already gone */ }
            this._path = null;
        }
    }
}