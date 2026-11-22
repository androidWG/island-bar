// Installs the runtime-generated panel stylesheet. The panel itself only
// becomes transparent and gets the configured height/padding; capsules paint
// all backgrounds.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const STYLE_CLASS = 'island-bar';

// Button overrides are toggled with a class instead of a stylesheet reload, so
// entering or leaving the overview never unloads the sheet mid-transition.
const OVERRIDES_CLASS = 'island-overrides';

// Vertical padding is animated as a real panel margin whenever the maximized
// state toggles, so the indicators rise and lower instead of jumping. Keep it
// in step with the capsule/maxbar fades.
const PADDING_MS = 200;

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
function scope(selector, extraClass = '') {
    const suffix = extraClass ? `.${extraClass}` : '';
    return `#panel.${STYLE_CLASS}.${STYLE_CLASS}${suffix} ${selector}`;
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
        this._fallbackId = 0;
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
        Main.panel.add_style_class_name(STYLE_CLASS);
        this._applyOverridesClass();
        this.refresh();
    }

    setCollapsed(collapsed) {
        if (this._collapsed === collapsed)
            return;

        const prev = this._targets();
        this._collapsed = collapsed;
        const targets = this._targets();

        const panel = Main.panel;

        // Horizontal padding never animates; move it with the ease so the whole
        // toggle is one gesture.
        if (panel.margin_left !== targets.side) {
            panel.margin_left = targets.side;
            panel.margin_right = targets.side;
        }

        // Nothing to do if the vertical padding is already there (e.g. the
        // padding itself is 0), but still make sure the sheet matches.
        if (prev.top === targets.top && prev.bottom === targets.bottom) {
            this.refresh();
            return;
        }

        // Animation off: land the target immediately.
        if (!this._settings.animateMaximized || !this._settings.animationsEnabled) {
            this._clearFallback();
            try {
                panel.remove_transition('margin-top');
                panel.remove_transition('margin-bottom');
            } catch { /* nothing running */ }
            panel.margin_top = targets.top;
            panel.margin_bottom = targets.bottom;
            this.refresh(true);
            return;
        }

        // St only reapplies the stylesheet's margin on a restyle, and a mid-ease
        // restyle would stop the transition, so the sheet is left holding the
        // old value until the move finishes.
        this._clearFallback();
        try {
            panel.ease({
                margin_top: targets.top,
                margin_bottom: targets.bottom,
                duration: PADDING_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => this._settlePadding(),
            });
        } catch (e) {
            console.error(`island-bar: padding animation failed: ${e}`);
            this.refresh(true);
            return;
        }

        // Safety net: if a restyle cancels the transition, onComplete never runs
        // and the sheet would keep the old margin, so land the target anyway.
        this._fallbackId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PADDING_MS + 50, () => {
            this._fallbackId = 0;
            this._settlePadding();
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._fallbackId, '[island-bar] padding settle');
    }

    // The padding ease has landed: write the committed CSS, including any reload
    // a settings change asked for while the transition was running.
    _settlePadding() {
        this._clearFallback();
        this.refresh(true);
    }

    _clearFallback() {
        if (this._fallbackId) {
            GLib.source_remove(this._fallbackId);
            this._fallbackId = 0;
        }
    }

    // In the overview the capsules are hidden and the stock bar is shown, so the
    // generated button overrides are dropped. The class toggle keeps the sheet
    // loaded, so the overview transition never unloads it.
    setOverviewHidden(hidden) {
        if (this._overviewHidden === hidden)
            return;
        this._overviewHidden = hidden;
        this._applyOverridesClass();
    }

    _applyOverridesClass() {
        try {
            if (this._overviewHidden)
                Main.panel.remove_style_class_name(OVERRIDES_CLASS);
            else
                Main.panel.add_style_class_name(OVERRIDES_CLASS);
        } catch { /* panel gone */ }
    }

    // Overrides the stock theme's own panel-button look where the capsules make
    // it wrong: the self-coloured indicators' transparent border, and the clock,
    // whose highlight the theme paints on its inner label instead of the button.
    _buttonOverridesCss() {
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
                        scope(`.panel-button.${name}${selector}`, OVERRIDES_CLASS));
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
        rules.push(rule([scope(clock, OVERRIDES_CLASS)],
            ['border: 3px solid transparent !important;']));
        rules.push(rule([scope(`${clock} .clock`, OVERRIDES_CLASS)],
            ['box-shadow: none !important;']));
        for (const {selectors, alpha} of CLOCK_STATES) {
            rules.push(rule(selectors.map(selector =>
                scope(`${clock}${selector}`, OVERRIDES_CLASS)), [
                `box-shadow: inset 0 0 0 100px rgba(255, 255, 255, ${alpha}) !important;`,
            ]));
        }

        return rules.join('\n');
    }

    // St CSS pixels are logical; StThemeNode applies the scale factor itself,
    // so settings values go into the stylesheet unscaled.
    //
    // The sheet carries the committed margin for the current collapsed state.
    // St reapplies it whenever the panel restyles (see _st_theme_node_apply_margins
    // in st-theme-node.c), and that reapplication stops a running margin
    // transition, so a reload is deferred while the collapse/expand ease is live.
    refresh(force = false) {
        if (!this._theme || !this._path)
            return;

        if (!force && this._fallbackId) {
            // A padding ease is in flight; reload once it settles so the
            // transition is not cut short.
            return;
        }

        const height = this._settings.barHeight;
        const buttonOverridesCss = this._buttonOverridesCss();
        const {top, bottom, side} = this._targets();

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

    // Target margins for the current collapsed/expanded state. Collapsing only
    // removes the padding when the user has not asked to keep it while maximized.
    _targets() {
        const collapsed = this._collapsed && !this._settings.paddingMaximized;
        return {
            top: collapsed ? 0 : this._settings.paddingTop,
            bottom: collapsed ? 0 : this._settings.paddingBottom,
            side: collapsed ? 0 : this._settings.paddingHorizontal,
        };
    }

    destroy() {
        this._clearFallback();
        for (const cls of [STYLE_CLASS, OVERRIDES_CLASS]) {
            try {
                Main.panel.remove_style_class_name(cls);
            } catch { /* panel gone */ }
        }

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
