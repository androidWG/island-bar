// Capsule rect computation for both layout modes. All returned rects are in
// stage (physical) pixels and clamped to the primary monitor.

function corners(radius, {tl = true, tr = true, br = true, bl = true} = {}) {
    return {
        tl: tl ? radius : 0,
        tr: tr ? radius : 0,
        br: br ? radius : 0,
        bl: bl ? radius : 0,
    };
}

function actorRect(actor) {
    const [x, y] = actor.get_transformed_position();
    const [w, h] = actor.get_transformed_size();
    if (![x, y, w, h].every(Number.isFinite) || w < 1 || h < 1)
        return null;
    return {x, y, w, h};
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

function islandsSpecs(settings, boxes, monitor, scale, panelVisible) {
    const specs = [];
    const inset = Math.round(settings.islandInset * scale);
    const gap = Math.round(settings.islandGap * scale);
    const gapLeft = Math.floor(gap / 2);
    const gapRight = gap - gapLeft;

    for (const box of boxes) {
        const rects = visibleChildren(box, panelVisible)
            .map(actorRect)
            .filter(rect => rect !== null)
            .sort((a, b) => a.x - b.x);

        for (let i = 0; i < rects.length; i++) {
            const rect = rects[i];
            const prev = rects[i - 1];
            const next = rects[i + 1];

            // Interior edges sit at the midpoint between two adjacent
            // indicators, so the configured gap is the final seam width and is
            // independent of both the inset and the theme's inter-indicator
            // spacing. Only the section's outer ends use the inset.
            const x = prev
                ? (prev.x + prev.w + rect.x) / 2 + gapLeft
                : rect.x - inset;
            const x2 = next
                ? (rect.x + rect.w + next.x) / 2 - gapRight
                : rect.x + rect.w + inset;
            const height = rect.h - 2 * inset;
            if (x2 - x < 1 || height < 1)
                continue;

            const clamped = clampToMonitor({x, y: rect.y + inset, w: x2 - x, h: height}, monitor);
            if (!clamped)
                continue;

            const radius = Math.min(clamped.h / 2, clamped.w / 2);
            specs.push({...clamped, radius, corners: corners(radius), scale});
        }
    }
    return specs;
}

function connectedSpecs(settings, boxes, monitor, scale, panelVisible) {
    const specs = [];
    const inset = Math.round(settings.islandInset * scale);
    const gap = Math.round(settings.connectedGap * scale);
    const gapLeft = Math.floor(gap / 2);
    const gapRight = gap - gapLeft;

    const collect = box => visibleChildren(box, panelVisible)
        .map(actorRect)
        .filter(rect => rect !== null)
        .sort((a, b) => a.x - b.x);

    for (const box of boxes) {
        const rects = collect(box);
        if (!rects.length)
            continue;

        // Gap 0 = one continuous section. Draw it as a single actor: abutting
        // per-indicator actors leave a visible seam because each one carries its
        // own blur effect and its own grain tile.
        if (gap === 0) {
            const first = rects[0];
            const last = rects[rects.length - 1];
            const x = first.x - inset;
            const x2 = last.x + last.w + inset;
            const height = first.h - 2 * inset;
            if (x2 - x < 1 || height < 1)
                continue;

            const clamped = clampToMonitor(
                {x, y: first.y + inset, w: x2 - x, h: height}, monitor);
            if (!clamped)
                continue;

            const radius = Math.min(clamped.h / 2, clamped.w / 2);
            specs.push({...clamped, radius, corners: corners(radius), scale});
            continue;
        }

        for (let i = 0; i < rects.length; i++) {
            const rect = rects[i];
            const prev = rects[i - 1];
            const next = rects[i + 1];

            // Interior edges meet at the midpoint of the space between the
            // indicators, so the configured gap is the final seam width and
            // gap 0 fuses the islands into one continuous shape.
            const x = prev
                ? (prev.x + prev.w + rect.x) / 2 + gapLeft
                : rect.x - inset;
            const x2 = next
                ? (rect.x + rect.w + next.x) / 2 - gapRight
                : rect.x + rect.w + inset;
            const height = rect.h - 2 * inset;
            if (x2 - x < 1 || height < 1)
                continue;

            const clamped = clampToMonitor({x, y: rect.y + inset, w: x2 - x, h: height}, monitor);
            if (!clamped)
                continue;

            const radius = Math.min(clamped.h / 2, clamped.w / 2);
            specs.push({
                ...clamped,
                radius,
                corners: corners(radius, {
                    tl: !prev,
                    bl: !prev,
                    tr: !next,
                    br: !next,
                }),
                scale,
            });
        }
    }
    return specs;
}

export function collectSpecs({settings, boxes, monitor, scale, panelVisible}) {
    if (settings.mode === 'connected')
        return connectedSpecs(settings, boxes, monitor, scale, panelVisible);
    return islandsSpecs(settings, boxes, monitor, scale, panelVisible);
}