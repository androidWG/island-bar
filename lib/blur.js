// One Blur.BlurEffect per capsule. The typelib is optional: without it the
// extension keeps working with solid capsules.
//
// BACKGROUND-mode blur ignores the actor's paint opacity: the library pins the
// blur's alpha to 255 and only the actor's own content fades, so easing
// actor.opacity makes the blur pop out in a single frame. The one knob that is
// honoured is the radius: `radius == 0` skips the blur path entirely (the
// effect paints the actor alone), and BACKGROUND mode re-blurs every frame, so
// animating the radius to zero fades the blur out without touching opacity.

import GLib from 'gi://GLib';

const FADE_INTERVAL_MS = 16;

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

function clamp01(value) {
    return Math.min(1, Math.max(0, value));
}

// Same curve as the capsule opacity ease (Clutter.EASE_OUT_QUAD).
function easeOutQuad(t) {
    return t * (2 - t);
}

export class BlurManager {
    constructor(Blur, settings) {
        this._Blur = Blur;
        this._settings = settings;
        this._effects = new Map();
        this._fade = 1;
        this._fadeId = 0;
    }

    // Radius actually handed to the effect: the configured size scaled by the
    // fade, so 1 is the user's blur and 0 removes it.
    _radius() {
        return Math.round(this._settings.blurSize * this._fade);
    }

    // Brightness at the current fade: the configured (usually darkening) value
    // when fully shown, 1.0 (no change) when fully hidden, so the fading blur
    // converges on the raw backdrop instead of leaving a dark smear.
    _brightness() {
        const configured = this._settings.blurBrightness;
        return 1 + (configured - 1) * this._fade;
    }

    // Jump to a fade value without animating. Used at enable time so capsules
    // created while the overview is open start without blur.
    setFade(value) {
        this._cancelFade();
        this._fade = clamp01(value);
        this._applyFade();
    }

    // Fade the blur in (target 1) or out (target 0) over duration ms.
    fadeTo(target, duration) {
        target = clamp01(target);
        if (!this._settings)
            return;

        if (this._fadeId)
            this._cancelFade();

        const start = this._fade;
        if (start === target || duration <= 0) {
            this._fade = target;
            this._applyFade();
            return;
        }

        const startUs = GLib.get_monotonic_time();
        const self = this;
        this._fadeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FADE_INTERVAL_MS, () => {
            if (!self._settings || !self._Blur) {
                self._fadeId = 0;
                return GLib.SOURCE_REMOVE;
            }

            const elapsed = (GLib.get_monotonic_time() - startUs) / 1000;
            const progress = Math.min(1, elapsed / duration);
            self._fade = start + (target - start) * easeOutQuad(progress);
            self._applyFade();

            if (progress >= 1) {
                self._fade = target;
                self._fadeId = 0;
                self._applyFade();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
        GLib.Source.set_name_by_id(this._fadeId, '[island-bar] blur fade');
    }

    _cancelFade() {
        if (!this._fadeId)
            return;
        GLib.source_remove(this._fadeId);
        this._fadeId = 0;
    }

    _applyFade() {
        if (!this._settings)
            return;
        const radius = this._radius();
        const brightness = this._brightness();
        for (const entry of this._effects.values()) {
            if (entry.radius !== radius) {
                entry.radius = radius;
                try {
                    entry.effect.set_radius(radius);
                } catch { /* effect gone */ }
            }
            if (entry.brightness !== brightness) {
                entry.brightness = brightness;
                try {
                    entry.effect.set_brightness(brightness);
                } catch { /* effect gone */ }
            }
        }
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

        const brightness = this._brightness();
        if (entry.brightness !== brightness) {
            entry.brightness = brightness;
            entry.effect.set_brightness(brightness);
        }

        // Use the fadable radius so a geometry pass mid-fade does not reset the
        // animation back to the configured size.
        const radius = this._radius();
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
        this._cancelFade();
        for (const entry of this._effects.values())
            this._detach(entry);
        this._effects.clear();
        this._Blur = null;
        this._settings = null;
    }
}