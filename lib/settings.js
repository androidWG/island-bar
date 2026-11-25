// Typed access to the extension settings, with defensive parsing and clamping.

const DEFAULT_COLOR = Object.freeze({r: 0, g: 0, b: 0, a: 1});

function clamp(value, min, max) {
    if (!Number.isFinite(value))
        return min;
    return Math.min(max, Math.max(min, value));
}

function clampInt(value, fallback, min, max) {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(clamp(num, min, max)) : fallback;
}

function clampDouble(value, fallback, min, max) {
    const num = Number(value);
    return Number.isFinite(num) ? clamp(num, min, max) : fallback;
}

function parseHex(value) {
    const hex = value.slice(1);
    let r, g, b, a = 1;
    if (hex.length === 3 || hex.length === 4) {
        r = parseInt(hex[0].repeat(2), 16);
        g = parseInt(hex[1].repeat(2), 16);
        b = parseInt(hex[2].repeat(2), 16);
        if (hex.length === 4)
            a = parseInt(hex[3].repeat(2), 16) / 255;
    } else if (hex.length === 6 || hex.length === 8) {
        r = parseInt(hex.slice(0, 2), 16);
        g = parseInt(hex.slice(2, 4), 16);
        b = parseInt(hex.slice(4, 6), 16);
        if (hex.length === 8)
            a = parseInt(hex.slice(6, 8), 16) / 255;
    } else {
        return null;
    }
    if (![r, g, b, a].every(Number.isFinite))
        return null;
    return {r, g, b, a};
}

function parseChannel(text, max) {
    if (typeof text !== 'string')
        return NaN;
    const value = parseFloat(text);
    if (!Number.isFinite(value))
        return NaN;
    return text.trim().endsWith('%') ? value * max / 100 : value;
}

// Accepts rgba()/rgb(), #rgb/#rgba/#rrggbb/#rrggbbaa.
// Returns null when the string is not understood.
export function parseColor(value) {
    if (typeof value !== 'string')
        return null;
    const text = value.trim().toLowerCase();
    if (text.startsWith('#'))
        return parseHex(text);

    const match = text.match(/^rgba?\((.*)\)$/);
    if (!match)
        return null;
    const parts = match[1].split(/[\s,/]+/).filter(part => part.length > 0);
    if (parts.length < 3 || parts.length > 4)
        return null;
    const channels = [
        parseChannel(parts[0], 255),
        parseChannel(parts[1], 255),
        parseChannel(parts[2], 255),
        parts.length === 4 ? parseChannel(parts[3], 1) : 1,
    ];
    if (!channels.every(Number.isFinite))
        return null;
    const [r, g, b, a] = channels;
    return {
        r: Math.round(clamp(r, 0, 255)),
        g: Math.round(clamp(g, 0, 255)),
        b: Math.round(clamp(b, 0, 255)),
        a: clamp(a, 0, 1),
    };
}

export class Settings {
    constructor(settings) {
        this._settings = settings;
        this._ids = [];
    }

    get paddingTop() {
        return clampInt(this._settings.get_int('padding-top'), 8, 0, 40);
    }

    get paddingBottom() {
        return clampInt(this._settings.get_int('padding-bottom'), 8, 0, 40);
    }

    get paddingHorizontal() {
        return clampInt(this._settings.get_int('padding-horizontal'), 12, 0, 60);
    }

    // Only the RGB channels matter: opacity is now its own setting.
    get backgroundColor() {
        const color = parseColor(this._settings.get_string('background-color')) ?? DEFAULT_COLOR;
        return {r: color.r, g: color.g, b: color.b, a: 1};
    }

    get backgroundOpacity() {
        return clampDouble(this._settings.get_double('background-opacity'), 0.25, 0, 1);
    }

    get indicatorOpacity() {
        return clampDouble(this._settings.get_double('indicator-opacity'), 1, 0, 1);
    }

    get indicatorBorderEnabled() {
        return this._settings.get_boolean('indicator-border-enabled');
    }

    get borderEnabled() {
        return this._settings.get_boolean('border-enabled');
    }

    get borderOpacity() {
        return clampDouble(this._settings.get_double('border-opacity'), 0.2, 0, 1);
    }

    // Only the RGB channels matter: opacity is its own setting.
    get borderColor() {
        const color = parseColor(this._settings.get_string('border-color')) ?? DEFAULT_COLOR;
        return {r: color.r, g: color.g, b: color.b, a: 1};
    }

    get blurMode() {
        const mode = this._settings.get_string('blur-mode');
        return mode === 'off' || mode === 'bms' ? mode : 'builtin';
    }

    // The built-in blur only runs in builtin mode; other code that asks whether
    // blur is wanted at all keeps this simple question.
    get blurEnabled() {
        return this.blurMode === 'builtin';
    }

    get blurSize() {
        return clampInt(this._settings.get_int('blur-size'), 12, 0, 100);
    }

    get blurBrightness() {
        return clampDouble(this._settings.get_double('blur-brightness'), 0.6, 0, 1);
    }

    

    get grainAmount() {
        return clampDouble(this._settings.get_double('grain-amount'), 0.10, 0, 1);
    }

    get animationsEnabled() {
        return this._settings.get_boolean('animations-enabled');
    }

    get opaqueWhenMaximized() {
        return this._settings.get_boolean('opaque-when-maximized');
    }

    get paddingMaximized() {
        return this._settings.get_boolean('padding-maximized');
    }

    get animateMaximized() {
        return this._settings.get_boolean('animate-maximized');
    }

    get barHeight() {
        return clampInt(this._settings.get_int('bar-height'), 36, 24, 64);
    }

    get islandGap() {
        return clampInt(this._settings.get_int('island-gap'), 4, 0, 40);
    }

    get islandInset() {
        return clampInt(this._settings.get_int('island-inset'), 3, 0, 20);
    }

    connectChanged(keys, callback) {
        const ids = [];
        for (const key of keys) {
            const id = this._settings.connect(`changed::${key}`, callback);
            this._ids.push(id);
            ids.push(id);
        }
        return ids;
    }

    disconnect(ids) {
        for (const id of ids) {
            try {
                this._settings.disconnect(id);
            } catch { /* already disconnected */ }
            const index = this._ids.indexOf(id);
            if (index !== -1)
                this._ids.splice(index, 1);
        }
    }

    destroy() {
        this.disconnect([...this._ids]);
        this._ids = [];
        this._settings = null;
    }
}