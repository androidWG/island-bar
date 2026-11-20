// Installs the runtime-generated panel stylesheet. The panel itself only
// becomes transparent and gets the configured height/padding; capsules paint
// all backgrounds.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const STYLE_CLASS = 'island-bar';

// Indicators that paint their own pill fill it with an inset box-shadow, which
// stops at the padding box: the stock 3px transparent border therefore shows
// the capsule behind as a dark ring. Matching the border colour to the fill
// removes the ring without moving the icon. These mirror the stock shell theme
// shades, one per state, so hover and checked keep tracking the theme.
const INDICATORS = [
    {
        name: 'screen-recording-indicator',
        states: [
            {selectors: [''], rgb: '192, 28, 40'},
            {selectors: [':focus', ':hover'], rgb: '214, 31, 45'},
            {selectors: [':active', ':checked'], rgb: '224, 42, 55'},
            {selectors: [':active:hover', ':checked:hover'], rgb: '225, 51, 64'},
        ],
    },
    {
        name: 'screen-sharing-indicator',
        states: [
            {selectors: [''], rgb: '255, 120, 0'},
            {selectors: [':focus', ':hover'], rgb: '255, 134, 26'},
            {selectors: [':active', ':checked'], rgb: '255, 144, 46'},
            {selectors: [':active:hover', ':checked:hover'], rgb: '255, 150, 56'},
        ],
    },
];

// Highlight states of a normal panel button, with the stock theme's alphas.
const CLOCK_STATES = [
    {selectors: [':focus', ':hover'], alpha: 0.17},
    {selectors: [':active', ':checked'], alpha: 0.28},
    {selectors: [':active:hover', ':checked:hover'], alpha: 0.32},
];

// The stock panel button is 3px of transparent border around the coloured box,
// so a highlight stops short of the pill edge and the capsule shows through as
// a rim. St only clips a background to the padding box when the node has a
// border, so that border is what makes the rim appear at all.

// The class is repeated to out-rank Blur my Shell's #panel.dark-panel skin,
// which is equally specific but loads after this sheet.
function scope(selector, overview = false) {
    const overviewClass = overview ? ':overview' : '';
    return `#panel.${STYLE_CLASS}.${STYLE_CLASS}${overviewClass} ${selector}`;
}

function rule(selectors, declarations) {
    return `${selectors.join(',\n')} {\n    ${declarations.join('\n    ')}\n}`;
}

export class BarStyle {
    constructor(settings) {
        this._settings = settings;
        this._theme = null;
        this._file = null;
        this._path = null;
        this._collapsed = false;
        this._overviewHidden = false;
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

    // In the overview the capsules are hidden and the stock bar is shown, so the
    // generated overrides are dropped and the theme's own look returns.
    setOverviewHidden(hidden) {
        if (this._overviewHidden === hidden)
            return;
        this._overviewHidden = hidden;
        this.refresh();
    }

    // Overrides the stock theme's own panel-button look where the capsules make
    // it wrong: the self-coloured indicators' transparent border, and the clock,
    // whose highlight the theme paints on its inner label instead of the button.
    _buttonOverridesCss() {
        if (this._overviewHidden)
            return '';

        const indicator = Math.round(this._settings.indicatorOpacity * 1000) / 1000;
        const translucent = indicator < 1;
        const fixRing = this._settings.indicatorBorderEnabled;
        const rules = [];

        for (const {name, states} of INDICATORS) {
            for (const {selectors, rgb} of states) {
                const declarations = [];
                if (translucent) {
                    declarations.push(
                        `box-shadow: inset 0 0 0 100px rgba(${rgb}, ${indicator}) !important;`);
                }
                if (fixRing) {
                    const color = translucent
                        ? `rgba(${rgb}, ${indicator})` : `rgb(${rgb})`;
                    declarations.push(`border-color: ${color} !important;`);
                }
                if (declarations.length) {
                    const scoped = selectors.map(selector =>
                        scope(`.panel-button.${name}${selector}`));
                    rules.push(rule(scoped, declarations));
                }
            }
        }

        // The theme blanks the clock button's own fill and repaints its highlight
        // on `.clock`, a label narrower than the button the capsule covers — the
        // gap between them read as padding. Paint the button itself instead, at
        // the theme's own hover/checked alphas (0.17 / 0.28 / 0.32), and keep the
        // label clear so the two do not stack.
        //
        // The highlight is an inset box-shadow, as in the stock theme, not a
        // background colour: a background fills the whole border box, which
        // would paint over the rim the theme leaves at the pill edge. St also
        // only clips a background to the padding box when the node has a
        // border, so the stock 3px transparent border is restored alongside —
        // that border is what the capsule shows through as the rim. The stock
        // rule already pins this button's own shadow to `none !important`, so
        // only the border needs putting back.
        const clock = '.panel-button.clock-display';
        rules.push(rule([scope(clock)],
            ['border: 3px solid transparent !important;']));
        rules.push(rule([scope(`${clock} .clock`)], ['box-shadow: none !important;']));
        for (const {selectors, alpha} of CLOCK_STATES) {
            rules.push(rule(selectors.map(selector => scope(`${clock}${selector}`)), [
                `box-shadow: inset 0 0 0 100px rgba(255, 255, 255, ${alpha}) !important;`,
            ]));
        }

        return rules.join('\n');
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
        const buttonOverridesCss = this._buttonOverridesCss();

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
${buttonOverridesCss}`;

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
