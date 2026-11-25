// Builds the per-capsule inline style: tinted background, rounded corners,
// optional grain texture. Strings are cached so geometry passes do not restyle
// unchanged capsules.

import Gio from 'gi://Gio';

function clamp01(value) {
    return Math.min(1, Math.max(0, value));
}

// Island colour: RGB from the background colour, alpha from the opacity slider.
export function islandColor(base, opacity) {
    return {r: base.r, g: base.g, b: base.b, a: clamp01(opacity)};
}

export function colorToCss(color, forceOpacity = false) {
    const alpha = forceOpacity ? 1 : Math.round(clamp01(color.a) * 1000) / 1000;
    return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

// CSS pixel radius for a spec, clamped nowhere: rects.js already stops at half
// the shorter side.
function cornersFor(spec) {
    const scale = spec.scale > 0 ? spec.scale : 1;
    const radius = `${Math.max(0, Math.round(spec.radius / scale))}px`;
    return `${radius} ${radius} ${radius} ${radius}`;
}

export class Appearance {
    constructor(settings, grain) {
        this._settings = settings;
        this._grain = grain;
        this._cache = new Map();
        this._lastStyle = new WeakMap();
        this._lastShape = new WeakMap();
        this.invalidate();
    }

    invalidate() {
        this._cache.clear();
        this._color = colorToCss(islandColor(
            this._settings.backgroundColor,
            this._settings.backgroundOpacity));
        // 1px border in the user's border colour; opacity comes from its own
        // setting, so the stored colour stays fully opaque.
        if (this._settings.borderEnabled) {
            const base = this._settings.borderColor;
            const color = colorToCss({r: base.r, g: base.g, b: base.b, a: this._settings.borderOpacity});
            this._border = ` border: 1px solid ${color};`;
        } else {
            this._border = '';
        }
    }

    // spec: {x, y, w, h, radius, scale}
    apply(actor, spec) {
        const style = this._styleFor(spec);
        if (this._lastStyle.get(actor) === style)
            return;
        this._lastStyle.set(actor, style);
        actor.style = style;
    }

    // Shape-only style: the corners, and nothing else. Blur my Shell reads them
    // off the surface's theme node and paints the rest (background included)
    // from its own stylesheet, so a capsule must not carry our own tint, border
    // or grain when it is blurred that way.
    applyShape(actor, spec) {
        const corners = cornersFor(spec);
        if (this._lastShape.get(actor) === corners)
            return;
        this._lastShape.set(actor, corners);
        actor.style = `border-radius: ${corners};`;
    }

    _styleFor(spec) {
        const scale = spec.scale > 0 ? spec.scale : 1;
        const corners = cornersFor(spec);

        let image = '';
        if (this._settings.grainAmount > 0 && this._grain) {
            const path = this._grain.getPath(spec.w / scale, spec.h / scale);
            if (path) {
                const uri = Gio.File.new_for_path(path).get_uri();
                image = ` background-image: url("${uri}");`;
            }
        }

        const key = `${this._color}|${corners}|${image}|${this._border}`;
        let style = this._cache.get(key);
        if (!style) {
            style = `background-color: ${this._color}; border-radius: ${corners};${this._border}${image}`;
            this._cache.set(key, style);
        }
        return style;
    }
}