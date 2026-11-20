# Island Bar

A GNOME Shell extension that turns the top bar into floating islands.

Instead of one solid strip across the screen, the bar is drawn as rounded islands
floating over the wallpaper, with real backdrop blur behind them. Works in two
modes: one island per indicator, or one connected island per bar section.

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

## Modes

- **Islands** — one island per visible indicator. The gap between islands is set
  by *Island gap*; the indicators themselves move apart, so the island always
  covers the indicator it backs.
- **Connected islands** — one island per bar section (left, centre, right). The
  section is divided into one segment per indicator, separated by the *Connected
  island gap*. Setting the gap to 0 fuses the section into a single capsule.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Mode | Islands | One island per indicator, or one per bar section |
| Top / bottom padding | 8 / 8 px | Space between the screen edge and the islands |
| Horizontal padding | 12 px | Space on both screen sides (symmetric) |
| Background colour | `#000000` | Base colour of the islands (RGB only) |
| Opacity | 25 % | Opacity of the island background |
| Blur behind the islands | on | Backdrop blur over the wallpaper and windows |
| Blur size | 12 | Blur strength |
| Grain amount | 10 % | Noise texture over the islands |
| Indicator opacity | 100 % | Opacity of indicators with their own colour (recording/sharing); lower values let the blur show through |
| Bar height | 36 px | Height of the bar content, before padding |
| Island gap | 4 px | Space added between islands in Islands mode |
| Island inset | 3 px | Padding between each island / indicator and the bar edges |
| Connected island gap | 4 px | Space between indicators inside a connected island |
| Opaque when maximized | on | Full-width opaque bar while a window is maximized |

All adjustments apply live; the preferences window has no Apply button.

When a window on the primary monitor is maximized, the islands fade out and an
opaque full-width bar takes their place, with the outer padding collapsed so it
sits flush against the screen edges.

## Blur my Shell

Island Bar draws its own blurred islands, so while it is active it hides Blur my
Shell's full-width panel blur actor and out-specifies its panel skin CSS, keeping
the panel itself transparent. Popup, dash and overview blurs are left untouched.
Nothing from Blur my Shell is imported and its settings are never modified.

## Notes

- Blur samples the stage behind the bar, so a window dragged under the bar is
  blurred live, not just the wallpaper.
- Islands fade out when the overview opens, leaving the stock transparent top bar.