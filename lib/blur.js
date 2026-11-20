// One Blur.BlurEffect per capsule. The typelib is optional: without it the
// extension keeps working with solid capsules.

let warned = false;

export async function loadBlur() {
    try {
        const module = await import('gi://Blur');
        return module.default ?? module;
    } catch (e) {
        if (!warned) {
            warned = true;
            console.warn(`island-bar: blur unavailable, continuing without it (${e.message})`);
        }
        return null;
    }
}

export class BlurManager {
    constructor(Blur, settings) {
        this._Blur = Blur;
        this._settings = settings;
        this._effects = new Map();
    }

    // spec: {w, h, radius} in physical pixels.
    apply(actor, spec) {
        const wanted = this._settings.blurEnabled &&
            this._settings.blurSize > 0 &&
            spec.w >= 2 && spec.h >= 2;

        let entry = this._effects.get(actor);

        if (!wanted) {
            this._detach(entry);
            return;
        }

        if (!entry) {
            entry = {
                actor,
                effect: new this._Blur.BlurEffect(),
                attached: false,
                radius: -1,
                corner: -1,
                brightness: -1,
            };
            entry.effect.set_mode(this._Blur.BlurMode.BACKGROUND);
            this._effects.set(actor, entry);
        }

        const brightness = this._settings.blurBrightness;
        if (entry.brightness !== brightness) {
            entry.brightness = brightness;
            entry.effect.set_brightness(brightness);
        }

        const radius = this._settings.blurSize;
        if (entry.radius !== radius) {
            entry.radius = radius;
            entry.effect.set_radius(radius);
        }
        if (entry.corner !== spec.radius) {
            entry.corner = spec.radius;
            entry.effect.set_corner_radius(spec.radius);
        }
        if (!entry.attached) {
            try {
                actor.add_effect(entry.effect);
                entry.attached = true;
            } catch (e) {
                console.error(`island-bar: blur attach failed: ${e}`);
            }
        }
    }

    _detach(entry) {
        if (!entry?.attached)
            return;
        try {
            entry.actor.remove_effect(entry.effect);
        } catch { /* actor already gone */ }
        entry.attached = false;
    }

    // The capsule actor is being destroyed; effects go with it.
    forget(actor) {
        const entry = this._effects.get(actor);
        if (!entry)
            return;
        this._detach(entry);
        this._effects.delete(actor);
    }

    destroy() {
        for (const entry of this._effects.values())
            this._detach(entry);
        this._effects.clear();
        this._Blur = null;
        this._settings = null;
    }
}