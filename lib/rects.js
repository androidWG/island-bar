// Capsule rect computation. A capsule covers exactly the panel child it belongs
// to: gap and inset are real layout margins on those children (see
// lib/capsules.js), so the backdrop can never end up smaller than the indicator
// painted on top of it. All returned rects are in stage pixels, clamped to the
// primary monitor.

import {getScaleFactor} from './geometry.js';

// Reads the actor's stage position (stable through a theme reload) and the
// committed allocation size (logical px, only updated by an actual allocate,
// so also stable while the runtime stylesheet is being unloaded/reloaded).
// get_transformed_size() is avoided because it returns a transient value
// during that invalidation — indicator-opacity itself reloads the sheet, and
// one collapsed frame would leave the capsule shrunk until some later setting
// happened to trigger a fresh pass.
function actorRect(actor) {
    const [x, y] = actor.get_transformed_position();
    if (!Number.isFinite(x) || !Number.isFinite(y))
        return null;
    const box = actor.get_allocation_box();
    const w = box.get_width();
    const h = box.get_height();
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1)
        return null;
    const scale = getScaleFactor();
    return {x, y, w: w * scale, h: h * scale};
}

function clampToMonitor(rect, monitor) {
    const x1 = Math.max(monitor.x, Math.round(rect.x));
    const y1 = Math.max(monitor.y, Math.round(rect.y));
    const x2 = Math.min(monitor.x + monitor.width, Math.round(rect.x + rect.w));
    const y2 = Math.min(monitor.y + monitor.height, Math.round(rect.y + rect.h));
    if (x2 - x1 < 1 || y2 - y1 < 1)
        return null;
    return {x: x1, y: y1, w: x2 - x1, h: y2 - y1};
}

function visibleChildren(box, panelVisible) {
    if (!panelVisible || !box.visible || box.opacity <= 0)
        return [];
    return box.get_children().filter(child =>
        child.visible && child.opacity > 0 &&
        child.width > 1 && child.height > 1);
}

function rectSpec(rect, monitor, scale) {
    const clamped = clampToMonitor(rect, monitor);
    if (!clamped)
        return null;
    return {...clamped, radius: Math.min(clamped.h / 2, clamped.w / 2), scale};
}

// One actor for the whole run, so abutting children share a single blur effect
// and a single grain tile instead of showing a seam at every boundary.
function unionRect(rects) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const rect of rects) {
        x1 = Math.min(x1, rect.x);
        y1 = Math.min(y1, rect.y);
        x2 = Math.max(x2, rect.x + rect.w);
        y2 = Math.max(y2, rect.y + rect.h);
    }
    return {x: x1, y: y1, w: x2 - x1, h: y2 - y1};
}

// Children are only fused when they really touch; a section that still has
// theme spacing between its items keeps one capsule per item.
function contiguous(rects) {
    for (let i = 1; i < rects.length; i++) {
        if (rects[i].x - (rects[i - 1].x + rects[i - 1].w) > 2)
            return false;
    }
    return true;
}

export function collectSpecs({settings, boxes, monitor, scale, panelVisible}) {
    const gap = settings.mode === 'connected'
        ? settings.connectedGap
        : settings.islandGap;
    const specs = [];

    for (const box of boxes) {
        const rects = visibleChildren(box, panelVisible)
            .map(actorRect)
            .filter(rect => rect !== null)
            .sort((a, b) => a.x - b.x);
        if (!rects.length)
            continue;

        if (gap === 0 && contiguous(rects)) {
            const spec = rectSpec(unionRect(rects), monitor, scale);
            if (spec)
                specs.push(spec);
            continue;
        }

        for (const rect of rects) {
            const spec = rectSpec(rect, monitor, scale);
            if (spec)
                specs.push(spec);
        }
    }
    return specs;
}
