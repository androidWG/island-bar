# Island Bar

A GNOME Shell extension that turns the top bar into floating islands.

Instead of one solid strip across the screen, the bar is drawn as rounded islands
floating over the wallpaper, with real backdrop blur behind them. One island per
visible indicator.

Requires GNOME Shell 50. Nothing outside the top bar is touched — no dock, dash,
overview changes, menus, notifications or theme generation.

## Install

```bash
make install     # copies to ~/.local/share/gnome-shell/extensions/androidwg@island-bar
```

Then log out and back in on Wayland, or press <kbd>Alt</kbd>+<kbd>F2</kbd> and
type `r` on X11.

To build a distributable zip:

```bash
make pack        # writes the extension zip into build/androidwg@island-bar.shell-extension.zip
```

Enable it from Extensions, then open its preferences to adjust the look.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Top / bottom padding | 8 / 8 px | Space between the screen edge and the islands |
| Horizontal padding | 12 px | Space on both screen sides (symmetric) |
| Background colour | `#000000` | Base colour of the islands (RGB only) |
| Opacity | 25 % | Opacity of the island background |
| Blur behind the islands | on | Backdrop blur over the wallpaper and windows |
| Blur size | 12 | Blur strength |
| Blur brightness | 60 % | Brightness of the blurred backdrop; 100 % leaves it unchanged, lower values darken it |
| Grain amount | 10 % | Noise texture over the islands, on a logarithmic slider |
| Indicator opacity | 100 % | Opacity of indicators with their own colour (recording/sharing); lower values let the blur show through |
| Hide indicator ring | on | Fill the transparent border of coloured indicators so the island does not show through as a ring |
| Border | off | Draw a 1px border around each island |
| Border colour | `#ffffff` | Colour of the island border |
| Border opacity | 20 % | Opacity of the island border |
| Bar height | 36 px | Height of the bar content, before padding |
| Island gap | 4 px | Space added between islands in Islands mode |
| Island inset | 3 px | Padding between each island and the bar edges |
| Opaque when maximized | on | Full-width opaque bar while a window is maximized |
| Keep padding while maximized | on | Keep the Layout padding while maximized instead of collapsing it (disables the animation below) |
| Animate when maximizing | off | Ease the bar padding on maximize/restore so the indicators rise and lower instead of jumping |
| Animate transitions | on | Fade the islands and their blur when entering or leaving the overview or a maximized state |

All adjustments apply live; the preferences window has no Apply button.

When a window on the primary monitor is maximized, the islands fade out and an
opaque full-width bar takes their place. By default the outer padding is kept;
with *Keep padding while maximized* off it is collapsed so the bar sits flush
against the screen edges, and *Animate when maximizing* eases that change so the
indicators rise and lower with the bar (that ease recomputes the islands every
frame, which costs more with blur on).

## Blur my Shell

Island Bar draws its own blurred islands, so while it is active it hides Blur my
Shell's full-width panel blur actor and out-specifies its panel skin CSS, keeping
the panel itself transparent. Popup, dash and overview blurs are left untouched.
Nothing from Blur my Shell is imported and its settings are never modified.

## Notes

- Blur samples the stage behind the bar, so a window dragged under the bar is
  blurred live, not just the wallpaper.
- Islands fade out when the overview opens, leaving the stock transparent top bar.