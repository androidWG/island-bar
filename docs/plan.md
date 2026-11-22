# island-bar — implementation plan

**Extension UUID:** `androidwg@island-bar`
**Target:** GNOME Shell 50+ (developed and validated on GNOME Shell 50.6, GJS 1.88.1, Fedora 44)
**Repo layout:** project lives at the repository root (`~/Repos/island-bar`), not in a nested
`androidwg@island-bar/` folder.

Goal: turn the top bar into floating "islands" (one capsule per indicator) or "connected
islands" (one capsule per panel section), with configurable padding, colour, our own
blur + tint + grain, and an opaque full-width bar while a window is maximized — and only the
top bar is touched.

---

## 1. Non-goals

Explicitly **out of scope**, even though Open Bar does them: dock, dash, overview, overview
search, quick settings menu styling, notification/menu styling, workspace pills, app grid,
bottom bar, bar position (top only), per-app rules, theme/CSS generation UI, candybar effects,
neon/border effects, Fitts-law edge widgets, GTK headerbars.

No other shell actor is styled. Everything else in the shell keeps the stock theme.

---

## 2. Verified facts (spikes already run in an isolated GNOME 50.6 shell)

These are measured, not assumed. All were reproduced with throwaway extensions in
`/tmp/opencode/spike*` against `/tmp/gnome-extension-debug` (private XDG dirs, 1280×720).

| # | Fact | Evidence |
|---|------|----------|
| 1 | GNOME 50 ships an introspectable **`Blur-1.0`** typelib (`/usr/lib64/girepository-1.0/Blur-1.0.typelib`, `libblur-effect-1.0.so.1`) exporting `Blur.BlurEffect` with `radius` (int), `brightness` (float), `corner-radius` (float), `mode` (`ACTOR`/`BACKGROUND`). | `/usr/share/gir-1.0/Blur-1.0.gir` |
| 2 | `gi://Blur` **loads inside the shell process** and the effect renders a real backdrop blur that is **masked to the rounded corners** — no square bleed. `mode=BACKGROUND` blurs what is behind the actor, then paints the actor on top. | spike `spike-blur@test`: radius 30/80/140 with corner-radius 0/20/30, screenshots `spike3.png`, `spike11crop.png` |
| 3 | Children added to `Main.panel` that the Panel's custom `vfunc_allocate` does not allocate are **never painted**; `InjectionManager.overrideMethod(Main.panel, 'vfunc_allocate', …)` did **not** intercept, and `Clutter.BindConstraint` cannot help because the actor is never allocated. | spikes `spike6`–`spike8`: no pills, no log from the override |
| 4 | Pill actors added to **`Main.uiGroup`** and positioned with `set_position`/`set_size` render correctly, including `border-radius` + background colour. Reordering with `Main.uiGroup.set_child_below_sibling(pill, Main.layoutManager.panelBox)` puts them **behind the panel content** while staying above windows. | spike `spike10.png` |
| 5 | Panel geometry is driven by CSS on `#panel`: `height: 36px` makes each section box 36 px tall, and `margin: 8px 12px` grows `layoutManager.panelBox` to `height + 2*margin` (measured 52 px), which is what the work area and the hot-corner barrier read. | spike log `SPIKE3: panelBox height=52`, `box=72x36` |
| 6 | Section boxes give exact geometry from `get_transformed_position()` / `get_transformed_size()` (accounts for RTL, monitor offset and the overview's `translation_y` animation). A `notify::allocation` → `Meta.LaterType.BEFORE_REDRAW` round trip is enough to stay in sync. Values are `NaN` before the first allocation and must be guarded. | spike `spike10.png`, log `pill0 at 2,12 92x28` |
| 7 | A `Clutter.ShaderEffect` **bypasses the actor's rounded background** (corners become square), so it cannot be used for grain on a rounded capsule. A `Clutter.ShaderEffect` with a trivial shader does take effect, so only corner handling rules it out. | spike `spike13crop.png`: cyan pill, square corners |
| 8 | A PNG set as `background-image` on the pill **is clipped by `border-radius`** and renders as visible grain when generated at the pill's exact size and stretched with `background-size: 100% 100%`. | spike `spike13crop.png`: green pill |
| 9 | Blur my Shell v78 does **not** use `Blur-1.0` or `Shell.BlurEffect`; it has its own dual-Kawase paint-node pipeline (`effects/blur/dual_kawase_blur.js`). Its *panel* blur draws one full-width blurred strip behind `panelBox` (`components/panel/panel_background.js`) and makes the panel itself transparent. | BMS source read locally |
| 10 | Blur my Shell only blurs popups via `bms-popup-blur-target` (`components/popup/targets.js`); **no panel opt-in exists**. Its popup blur actor is only discovered inside `Main.uiGroup` and a few fixed containers — not inside `panelBox`. | BMS source + `docs/extension-integration.md` |
| 11 | BMS's rounded-corner correctness comes from an SDF corner mask in its final shader pass; `corner-radius` = 0 (its panel default) is what produces the "black rectangle" artifacts users report when a *custom* floating panel is used. | BMS source, `render/shader/rounded_mask.js` |
| 12 | Blur **cannot** be put on the panel's own buttons: `Panel` sets `set_offscreen_redirect(ALWAYS)` (`js/ui/panel.js:435`), so a `BlurEffect` on a `.panel-button` samples the panel's empty offscreen instead of the stage backdrop. Tested by applying it to every button over a cyan/magenta split backdrop — the pill interior kept a **hard** colour edge, no blur. | spike3, `spike18b.png` |
| 13 | Consequence: Open Bar's CSS-on-button approach can never support backdrop blur (that is why its only Blur my Shell advice is "turn Panel Blur off"). "No geometry sync" and "working blur" are mutually exclusive for this design. | facts 9–12 |

Consequence: **we do not need to write a Kawase pipeline.** `Blur.BlurEffect` gives us the
blur with correct rounded masking, which is exactly the visual result BMS produces. If the
typelib is ever missing, blur is skipped with a logged warning instead of shipping a fallback
renderer (the extension still works as solid capsules).

---

## 3. Architecture

### 3.1 Actor model

```
Main.uiGroup
├── <windows>
├── island-bar pills (chrome actors, z-ordered below panelBox)
│   ├── island[0..n]   one per visible indicator (islands mode) / one per section (connected mode)
│   └── maxBar         one full-width opaque actor (maximized mode only)
└── Main.layoutManager.panelBox        (St.BoxLayout, height = bar + outer padding)
    └── Main.panel                     (#panel: transparent, height = bar)
        ├── _leftBox    (content only, no background)
        ├── _centerBox
        └── _rightBox
```

- The panel keeps its children untouched: no reparenting, no `addToStatusArea` interference,
  other extensions keep working.
- `#panel` is made transparent and shrunk/grown with CSS; the backgrounds are our own actors.
- Pills are added with `Main.layoutManager.addChrome(pill, {affectsInputRegion: false,
  affectsStruts: false, trackFullscreen: true})` and then reordered **below** `panelBox`.
  `trackFullscreen` makes them disappear in fullscreen for free.
- Pills are `reactive: false`; clicks reach the real panel buttons.
- **Never use `visible` to hide a pill** (chrome tracking owns it). Use `opacity` and keep a
  minimum size of 1×1 so `Blur.BlurEffect` never gets a zero-sized offscreen (Cogl asserts
  `width >= 1`).

### 3.2 Geometry sync

One dirty flag + one `BEFORE_REDRAW` later:

```
signal sources → mark dirty → later → recompute all capsules
```

Sources: `notify::allocation` on `Main.panel`, on `_leftBox`, `_centerBox`, `_rightBox`;
`child-added`/`child-removed` on each box (buttons, quick-settings items, notification
counters); `notify::visible` on each box child; `monitors-changed` and
`notify::geometry` on the primary monitor; `Main.overview` showing/hiding (fade-out to the
stock bar); `Main.sessionMode` `updated`.

Each capsule covers exactly one panel child allocation (or a whole section when the seam is
zero). Spacing is produced by real layout margins on the section children, not by shrinking the
capsule: `island-gap`/`connected-gap` become left/right margins (half per side, so the visible
seam equals the setting) and `island-inset` becomes top/bottom margins plus the outer margins at
a section's ends. The indicators therefore move and shrink with the settings, so a capsule can
never end up smaller than the pill painted on top of it. A right-hand section keeps its outer
edge pinned and pushes its indicators leftwards as the gap grows; the left section pushes
rightwards; the centre section spreads symmetrically. Margins are only applied to visible
children (a hidden indicator must not reserve space) and are reset on disable. Rects are clamped
to the monitor rect and skipped when the source is not visible or has zero size. `bar-height`
still sets the section height; the vertical inset is clamped so at least 16 px of content height
survive.

### 3.3 Modes

**Islands (default)** — one capsule per visible child of each section box. Children are the
`St.Bin` wrappers in `_leftBox`/`_centerBox`/`_rightBox` (their child is a
`PanelMenu.Button` or `PanelMenu.ButtonBox`). Gap between capsules = `island-gap`. At 0 the
children touch and the section is drawn as a single actor, so abutting capsules share one blur
effect and one grain tile instead of showing a seam.

**Connected** — `connected-gap` behaves the same way, applied inside a section:
- `connected-gap = 0` → the section is a single fused capsule, one actor, rounded at its ends;
- `connected-gap > 0` → one capsule per indicator with a real slit of that many pixels of
  wallpaper between them.

Both modes use the same margin pass and the same capsule factory; only the setting that feeds the
margins differs. Islands vs connected is therefore a spacing/grouping difference, not a second
code path.

Both modes share the same pill factory; only the grouping of source actors differs, so the
islands/connected toggle is a regroup + re-style, not a second code path.

**Why capsules are our own actors and not CSS on the buttons** (fact 12/13): a blur effect on a
`.panel-button` is inert because the panel is offscreen-redirected. The capsule approach is
therefore the only way to get a real backdrop blur behind a rounded surface — at the price of
geometry sync, which is bounded and same-frame (below).

**Sync cost, explicitly:**
- connected mode: 3 rects, from the boxes' own allocations — coarse and stable;
- islands mode: N rects, from each button's `get_transformed_position()` /
  `get_transformed_size()` (exact actor rects, no arithmetic except our inset);
- every rect is recomputed inside the same `BEFORE_REDRAW` pass that follows the layout that
  moved it, so there is no frame lag; a stale rect is impossible unless a relayout happens
  without an allocation change (not a case the shell produces).
- **Documented fallback if sync ever misbehaves in practice:** islands mode degrades to CSS
  pills on the buttons (no blur), connected mode keeps 3 blurred capsules. Same settings,
  same prefs, blur unavailable in islands mode only. This is the escape hatch, not the plan.

### 3.4 Appearance

- Radius = `min(capsuleHeight / 2, radius)`, i.e. a capsule by default.
- Background colour from settings is RGB only; its opacity is a separate setting
  (`background-opacity`, the former blur-tint knob), so the colour picker never carries alpha.
  One actor paints one colour over the blurred backdrop.
- Hover/press highlights stay the stock `.panel-button` inset shadows (already rounded and
  clipped), so interactive feedback keeps looking native. Our stylesheet deliberately leaves
  `.panel-button` alone: the theme paints the recording/sharing indicators as
  `box-shadow: inset 0 0 0 100px <colour>`, so clearing button shadows would erase those
  colours. `indicator-opacity` (< 100 %) additionally re-paints those two indicators at the
  same theme colours with lower alpha, so the blur shows through. Because the fill is an inset
  shadow it stops at the padding box, leaving the stock 3px transparent border to show the island
  as a dark ring; `indicator-border-enabled` (default on) sets `border-color` to the same shade,
  including the hover/checked shades, so the ring is gone at any opacity.
- The clock is the one exception, because the theme sets `box-shadow: none !important` on
  `.panel-button.clock-display` and re-paints its hover/checked highlight on the inner
  `.clock` label instead. That label is narrower than the button the capsule covers (the button
  keeps `-natural-hpadding: 12px`), so the highlight looked padded inside the island. We clear the
  label and reproduce the stock highlight on the button itself at the theme's own alphas
  (0.17 / 0.28 / 0.32 white), keeping it an inset `box-shadow` and restoring the stock 3px
  transparent border. Both are needed: St only takes the cairo prerender path for an inset shadow
  when the node has a border or a non-transparent background colour, so with the theme's
  `border: none` the shadow is dropped; and a highlight that stops at the padding box is what
  leaves the rim the capsule shows through.
- In the overview the capsules are hidden and the stock bar shows, so all of the above overrides
  are dropped and the theme's own look returns unchanged. The overview wallpaper is extended over
  the full monitor — its rounded clip and the HIDDEN-state workspace box are patched on the shell
  prototypes and restored on disable — so the strip behind the transparent bar shows the desktop
  instead of the overview backdrop.

### 3.5 Blur

Per capsule (one `Blur.BlurEffect` each, `mode = BACKGROUND`):

```
radius        = blur-size        (0–100, default 30 — same scale BMS uses)
brightness    = 0.6              (matches BMS default, keeps the glass readable)
corner-radius = capsule radius
```

Rules:
- Blur is only attached once the capsule has a real size; detached/reattached when the
  capsule is collapsed, and never attached to a 1×1 actor (assert avoidance).
- Blur radius and corner radius are re-applied on settings change and on theme scale change.
- Blur is **not** applied to `maxBar` (it is opaque by definition) — saves a full-width pass.
- In the overview, capsules fade out and the **stock transparent top bar is restored**
  (default GNOME look, no islands, no blur); capsules fade back in when the overview closes.
  This is the reviewed choice. The tint fades through the capsule's `opacity`, and the blur
  fades through its **radius** (0 disables the blur path), because `BACKGROUND` mode pins the
  blur alpha to 255 and ignores the actor's paint opacity. Chrome tracking keeps ownership of
  `visible`.
- Because a capsule samples the **stage** framebuffer (it is a sibling of `panelBox`, not a
  descendant of the panel), a window dragged under the bar is blurred live — BMS's "dynamic"
  behaviour, for free. No wallpaper-only static mode is needed.

### 3.6 Grain

Runtime-generated noise texture per capsule size (verified in spike #8):

- 32-bit RGBA PNG, `w×h` = capsule size × `St.ThemeContext.scale_factor`;
- light/dark uniform noise, alpha = `grain * 0.35`, generated with
  `GdkPixbuf.Pixbuf.new_from_bytes(...)` + `save_to_buffer('png')` + `GLib.file_set_contents`
  into `$XDG_RUNTIME_DIR/island-bar/noise-<w>x<h>@<scale>.png`;
- applied as `background-image: url(...); background-size: 100% 100%;` so it is clipped by the
  capsule's `border-radius`;
- regenerated at most every 250 ms and only when the size changed by more than 2 px; stale
  files are cleaned on `enable()` and the directory is removed on `disable()`;
- `grain = 0` removes the image entirely (no file, no URL).

Rationale: `Clutter.ShaderEffect` destroys rounded corners (spike #7); a texture does not and
needs no GLSL.

### 3.7 Opaque when maximized

- Detection (state-based, not focus-based): any window on the panel's monitor whose workspace
  it is showing on, `!is_hidden()`, not `DESKTOP`, not fullscreen, and
  `maximized_horizontally || maximized_vertically`. Same rule Open Bar uses.
- Signals: `global.display` `window-entered-monitor`/`window-left-monitor` and
  `window-created`, `global.window_manager` `switch-workspace`, per-window-actor
  `notify::visible`, `notify::minimized`, `size-changed`, `shown`, `global.window_group`
  `child-added`/`child-removed`, and per-`Meta.Window`
  `notify::maximized-horizontally`/`notify::maximized-vertically`,
  `notify::fullscreen`, `notify::minimized`, `unmanaged`. The `Meta.Window` signals are
  attached from `global.display.list_all_windows()` too, because a window that is maximized
  while it maps can reach its final state before actor tracking sees it.
- Effect of the state: **all** outer padding collapses to 0 (vertical and horizontal — the
  reference screenshot shows the bar flush with the screen edges), the section capsules fade
  out, and
  `maxBar` (full monitor width, radius 0, fully opaque colour) fades in. Both transitions
  use `ease({duration: 200})` on opacity, so nothing jumps while the work area changes.
- Suppressed while the overview is visible (the bar is transparent there and capsules are
  faded out by the overview rule).
- When off, the toggle simply skips this state machine.

### 3.8 Blur my Shell coexistence

Requirements: never break BMS; never let BMS paint behind our islands.

- BMS's *panel* blur creates `bms-panel-backgroundgroup` inside `panelBox`, which would paint
  a full-width blurred strip behind and around our capsules. While our extension is enabled
  **and** BMS's panel blur is on, we set that actor's `opacity` to 0 and re-assert it on
  `notify::opacity`. On `disable()` we restore its original opacity. Lookup is by actor name
  only; we never import or monkey-patch BMS code, and no BMS API is called.
- BMS additionally adds a panel skin class (`#panel.dark-panel`, `.light-panel`,
  `.transparent-panel`, `.contrasted-panel`, `.gradient-panel*`) whose `background-color`
  rule has the same specificity as ours and loads later, so the panel is painted dark while
  our capsules float on it. Our generated stylesheet therefore repeats the class
  (`#panel.island-bar.island-bar`) and clears the gradient stops, giving it strictly higher
  specificity regardless of extension enable order. No BMS class is removed or modified.
- We also watch `Main.extensionManager` `extension-state-changed` for
  `blur-my-shell@aunetx` so this works when BMS is enabled after us, and re-check on
  `enable()`.
- We deliberately do **not** use `bms-popup-blur-target`: it is a popup-only mechanism
  (facts #10), uses Popups settings/pipeline, and its scan never reaches `panelBox`, so
  capsules inside the panel would not be blurred by it anyway.
- Our own blur keeps working with BMS's popup/dash/overview blurs untouched, because we only
  ever touch the top bar.
- Prefs shows a one-line note when BMS panel blur is detected as on ("Blur my Shell's *Panel*
  blur is on; island-bar hides its strip while active").
- Validation includes BMS enabled + ours enabled, both blur on, screenshots at rest,
  overview, and maximized.

---

## 4. Settings

Schema `org.gnome.shell.extensions.island-bar`, path
`/org/gnome/shell/extensions/island-bar/`.

| Key | Type | Default | Range | Prefs |
|---|---|---|---|---|
| `padding-top` | i | 8 | 0–40 | slider, px |
| `padding-bottom` | i | 8 | 0–40 | slider, px |
| `padding-horizontal` | i | 12 | 0–60 | slider, px (symmetric, both sides) |
| `background-color` | s | `#000000` | — | colour picker (RGB only) |
| `background-opacity` | d | 0.25 | 0.0–1.0 | slider (island opacity) |
| `blur-enabled` | b | true | — | switch |
| `blur-size` | i | 12 | 0–100 | slider |
| `blur-brightness` | d | 0.6 | 0.0–1.0 | percent slider (100% = unchanged) |
| `grain-amount` | d | 0.10 | 0.0–1.0 | slider |
| `indicator-border-enabled` | b | true | — | switch (fill the stock transparent border of self-coloured indicators) |
| `indicator-opacity` | d | 1.0 | 0.0–1.0 | slider (forced opacity for self-coloured indicators) |
| `border-enabled` | b | false | — | switch |
| `border-color` | s | `#ffffff` | — | colour picker (RGB only) |
| `border-opacity` | d | 0.2 | 0.0–1.0 | slider |
| `animations-enabled` | b | true | — | switch |
| `opaque-when-maximized` | b | true | — | switch |
| `padding-maximized` | b | true | — | switch (Advanced; keep the padding while maximized) |
| `animate-maximized` | b | false | — | switch (Advanced; ease the padding on maximize) |
| `bar-height` | i | 36 | 24–64 | spin (Advanced) |
| `island-gap` | i | 4 | 0–40 | spin (Advanced) |
| `island-inset` | i | 3 | 0–20 | spin (Advanced) |

`island-inset` pads the indicators themselves inside the bar (top, bottom and the outer ends of
each section), so the capsule stays flush with the indicator it backs; it is user-facing under
Advanced, per review.

`padding-horizontal` is symmetric (reviewed): equal breathing room on both sides of a full-width
bar, one slider.

Prefs page (`prefs.js`, libadwaita): a "Layout" group (padding sliders), an "Appearance"
group (RGB colour picker, background opacity, indicator opacity, border switch +
opacity slider), a "Blur" group (switch +
sliders, insensitive when off), and an "Advanced" group (bar height, island gap, island inset,
opaque when maximized) plus the BMS note. All Advanced keys are normal
user-facing settings, not hidden. Changes apply live (settings `changed::` handlers, no apply
button).

---

## 5. Files (repo root)

```
metadata.json               uuid androidwg@island-bar, shell-version ["50"], settings-schema
extension.js                Extension subclass: enable/disable wiring only
prefs.js                    ExtensionPreferences subclass (Adw page)
stylesheet.css              panel transparency / height / margin overrides (static)
schemas/org.gnome.shell.extensions.island-bar.gschema.xml
lib/settings.js             typed settings reader, one change signal, clamping
lib/bar.js                  CSS install/uninstall, panel class, geometry constants
lib/capsules.js             capsule pool, grouping (islands/connected), geometry sync
lib/appearance.js           colour/tint/radius/style string building, grain texture wiring
lib/grain.js                noise PNG generation + cache + cleanup
lib/blur.js                 Blur.BlurEffect attach/detach/apply
lib/maximized.js            maximize state machine + maxBar fade
lib/bms.js                  Blur my Shell panel-strip suppression
lib/geometry.js             dirty-flag + BEFORE_REDRAW scheduler (shared)
README.md                   usage, screenshots, settings table, BMS note
docs/plan.md                this file
Makefile                    `make pack` / `make install` / `make validate`
.gitignore                  *.zip, schemas/gschemas.compiled, run/ noise
```

`stylesheet.css` stays static (panel rules only); per-capsule styling is inline on our actors,
so no generated stylesheet has to be written to disk and loaded, unlike Open Bar.

---

## 6. Passes

### Pass 1 — sketch (end-to-end, rough)
Repo scaffold, schema, prefs skeleton, transparent panel with padding/height, capsule pool with
**connected mode only**, solid background colour, islands/connected toggle as a no-op,
maximize state machine with `maxBar`. Validation: extension enables, capsules render behind
the panel, padding/height react to settings, maximize fade works, disable restores stock bar.

### Pass 2 — structure
Islands mode (per-indicator capsules, gap, visibility tracking), connected segment seams
(`connected-gap`, fused at 0), `island-inset`, `Blur.BlurEffect` per capsule, tint compositing,
grain texture generation, BMS suppression, overview fade-out to the stock bar, monitor and
fullscreen handling, full prefs page (including all Advanced keys), live settings application.

### Pass 3 — detail / hardening
Enable/disable idempotency and leak checks (signals, later sources, actors, tmp files),
animation polish, odd cases (no centre box, one indicator, hidden indicators, RTL,
HiDPI/fractional scaling, 2 monitors, session modes, overview transitions), performance
(no per-frame work, no texture churn), packaging, README, validation matrix run, final
review.

Each pass ends with the isolated-session validation matrix below, a ranked known-issues list
in the progress file, and a screenshot set for the reviewer.

---

## 7. Validation matrix

Run in the isolated session (`gnome-extension-debug` harness); real-session install only
after the user approves.

| Check | How |
|---|---|
| Enable/disable ×3, enable→disable→enable | no JS error, capsules gone, `#panel` restored, no leftover actors (`uiGroup` child count), no leftover signals |
| Enable with an exception mid-way | `disable()` still cleans up |
| Padding 0 / 12 / 40 | capsule and panel geometry, work area, hot corner |
| Islands ↔ connected | regroup, gaps, no orphan capsules |
| Blur on/off, size 0/30/100 | rounded corners clean at every size, no Cogl assert |
| Tint 0/0.5/1, grain 0/0.5/1 | visual, plus noise file cleanup |
| Maximize on/off | bar becomes full-width opaque, work area follows, no flash |
| Overview enter/exit | capsules fade out, stock transparent bar shown, fade back in on exit, no stale rects |
| Fullscreen window | capsules hidden, restored after |
| 2 monitors / scale 1.25 | geometry and grain scale |
| BMS enabled (panel blur on) + ours | BMS strip suppressed, popups still blurred, disable restores BMS |
| Prefs open | every control bound both ways, no a11y warnings |
| `gnome-extensions pack` + install into clean data dir | activates, prefs open |
| Review checklist | `gnome-extension-dev/references/review-checklist.md` (private-use items only) |

Screenshots at each visual check, cropped to the bar, kept for the reviewer.

---

## 8. Risks and unknowns

1. **`Blur-1.0` availability.** Verified on 50.6 only. Guarded import; if absent, log once and
   disable blur. If a future shell renames/removes it, capsules stay solid colour.
   Mitigation: pin `shell-version: ["50"]`, document.
2. **Blur cost.** One offscreen pass set per capsule (≈6–10 capsules). At radius 30 the cost is
   comparable to a single BMS panel blur; measured during Pass 3 (`perf` or a counter around
   the paint). If it is too heavy at radius 100, cap radius or offer "blur only on hover"
   (not planned).
3. **BMS internals.** Suppression depends on the actor name `bms-panel-backgroundgroup`. If a
   future BMS renames it, the strip reappears (visible defect, no crash). Mitigation: match by
   name *or* by the `bms-panel-blurred-widget` child name, and log a warning when neither is
   found while BMS reports panel blur on.
4. **Panel `vfunc_allocate`.** We do not touch it (spike #3), so no conflict with Dash to
   Panel or other panel extensions.
5. **Margins change the work area.** With padding, maximized windows leave the padding strip
   empty and start below it; this is the intended "floating bar" look and matches the
   screenshots. The maximize state machine collapses padding so a maximized window meets the
   bar exactly.
6. **Theme/scale variations.** Radius/height are computed from stage scale; verify at 1.25 and
   2.0 (fractional rounding, grain texture size).
7. **Center box drift.** Adding a horizontal inset to section capsules can slightly move the
   centred clock; tolerance ≤1 px, clamp the inset so the centre capsule never re-centres.
8. **Capsule/content sync.** The capsules are separate actors, so their rects must track the
   boxes/buttons. Bounded by design (same-frame `BEFORE_REDRAW` recompute from exact
   `get_transformed_*` rects) and verified visually at every pass; fallback in §3.3 if it
   ever misbehaves. Blur itself cannot desync — it is an effect on the capsule, not a second
   actor.

---

## 9. Review decisions (resolved)

All four questions were answered in review; they are now requirements, not options.

1. **Horizontal padding** — symmetric, one `padding-horizontal` slider.
2. **`connected-gap`** — the seam between indicators *inside* a connected section
   (`gaps-reference`); 0 fuses the section into one capsule, >0 separates its segments.
3. **Overview** — fall back to the stock transparent top bar; capsules fade out on overview
   enter and back in on exit.
4. **Advanced settings** — `bar-height`, `island-gap`, `island-inset`, `connected-gap` are all
   user-facing rows in an Advanced prefs group (nothing hidden).

Decided from the reference screenshot, no further input needed: the maximised bar collapses
all padding (flush with the screen edges). Only the grain alpha curve (`grain * 0.35`) is left
to be tuned visually in Pass 2.
