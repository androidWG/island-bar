import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {
    ExtensionPreferences,
    gettext as _,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const BMS_UUID = 'blur-my-shell@aunetx';

const clamp = (value, lower, upper) => Math.min(upper, Math.max(lower, value));

// Read-only view of Blur my Shell's Popup blur switch.
function blurMyShellPopupSettings() {
    try {
        const shellSettings = Gio.Settings.new('org.gnome.shell');
        const enabled = shellSettings.get_strv('enabled-extensions');
        const disabled = shellSettings.get_strv('disabled-extensions');
        const defaultList = shellSettings.get_default_value('enabled-extensions')
            ?.deep_unpack() ?? [];
        if (disabled.includes(BMS_UUID))
            return null;
        if (!enabled.includes(BMS_UUID) && !defaultList.includes(BMS_UUID))
            return null;

        const schemaDir = GLib.build_filenamev([
            GLib.get_user_data_dir(), 'gnome-shell', 'extensions',
            BMS_UUID, 'schemas',
        ]);
        const source = Gio.SettingsSchemaSource.new_from_directory(
            schemaDir, Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup(
            'org.gnome.shell.extensions.blur-my-shell.popup', true);
        if (!schema)
            return null;

        return new Gio.Settings({settings_schema: schema});
    } catch {
        return null;
    }
}

// True when Blur my Shell is enabled and actually blurs popups, the only state
// in which it paints the islands.
function blurMyShellReady(popupSettings) {
    if (!popupSettings)
        return false;
    try {
        return popupSettings.get_boolean('blur');
    } catch {
        return false;
    }
}

function parseColor(spec) {
    const rgba = new Gdk.RGBA();
    return rgba.parse(spec) ? rgba : null;
}

// The setting stores a CSS colour, so the picker always writes it back as
// rgba(r,g,b,a): 8-bit RGB and alpha rounded to three decimals.
function formatColor(rgba) {
    const channel = value => Math.round(clamp(value, 0, 1) * 255);

    // Opacity is the background-opacity setting, so the stored colour stays
    // fully opaque and the picker never introduces a second alpha.
    return `rgba(${channel(rgba.red)},${channel(rgba.green)},${channel(rgba.blue)},1)`;
}

export default class IslandBarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        window.set_default_size(560, 720);

        const settingsIds = [];
        const watch = (key, callback) => {
            settingsIds.push(settings.connect(`changed::${key}`, callback));
        };

        let cleanedUp = false;
        const cleanup = () => {
            if (cleanedUp)
                return;

            cleanedUp = true;
            for (const id of settingsIds)
                settings.disconnect(id);
            settingsIds.length = 0;
        };

        window.connect('close-request', () => {
            cleanup();
            return false;
        });

        const page = new Adw.PreferencesPage({
            title: _('Island Bar'),
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        const layoutGroup = new Adw.PreferencesGroup({
            title: _('Layout'),
            description: _('Grouping and outer spacing'),
        });
        page.add(layoutGroup);

        const appearanceGroup = new Adw.PreferencesGroup({
            title: _('Appearance'),
            description: _('Colour and opacity of the islands'),
        });
        page.add(appearanceGroup);

        const blurGroup = new Adw.PreferencesGroup({
            title: _('Blur'),
            description: _('Backdrop blur and grain'),
        });
        page.add(blurGroup);

        const advancedGroup = new Adw.PreferencesGroup({
            title: _('Advanced'),
            description: _('Bar height, island spacing and maximize behaviour'),
        });
        page.add(advancedGroup);

        // Layout: outer padding. Adw.SpinRow.value is a double while the keys are
        // integers, so the rows are synchronised explicitly and rounded.
        const addIntSpinRow = (group, key, title, subtitle, lower, upper) => {
            const adjustment = new Gtk.Adjustment({
                lower,
                upper,
                step_increment: 1,
                page_increment: Math.max(1, Math.round((upper - lower) / 4)),
                value: clamp(settings.get_int(key), lower, upper),
            });
            const row = new Adw.SpinRow({title, subtitle, adjustment});
            row.digits = 0;

            let syncing = false;
            row.connect('notify::value', () => {
                if (syncing)
                    return;

                const value = clamp(Math.round(row.value), lower, upper);
                if (row.value !== value) {
                    syncing = true;
                    row.value = value;
                    syncing = false;
                }

                if (settings.get_int(key) !== value)
                    settings.set_int(key, value);
            });

            const syncRow = () => {
                const value = clamp(settings.get_int(key), lower, upper);
                if (row.value === value)
                    return;

                syncing = true;
                row.value = value;
                syncing = false;
            };
            watch(key, syncRow);

            group.add(row);
            return row;
        };

        // Doubles in [0, 1] are shown as whole percentages on a slider.
        // `mapping` converts between a linear 0-100 slider position and the
        // percentage it stands for, for non-linear (logarithmic) controls.
        const addPercentSpinRow = (group, key, title, subtitle, mapping = {}) => {
            const toSlider = mapping.toSlider ?? (percent => percent);
            const fromSlider = mapping.fromSlider ?? (position => position);
            const marks = mapping.marks ?? [25, 50, 75];
            // Mark labels go through Pango markup, so the notches can be
            // labelled in a smaller size than the row text.
            const markLabel = mark => `<small>${mark}%</small>`;

            const adjustment = new Gtk.Adjustment({
                lower: 0,
                upper: 100,
                step_increment: 1,
                page_increment: 10,
                value: clamp(Math.round(toSlider(settings.get_double(key) * 100)), 0, 100),
            });
            const scale = new Gtk.Scale({adjustment, hexpand: true, round_digits: 0});
            scale.draw_value = false;
            // Give the slider a wide track so it spans about half the window;
            // ActionRow suffix widgets otherwise collapse to their natural width.
            scale.width_request = 180;

            const suffix = new Gtk.Label({label: '%'});
            suffix.add_css_class('dim-label');
            suffix.valign = Gtk.Align.CENTER;

            const row = new Adw.ActionRow({title, subtitle});
            row.add_suffix(scale);
            row.add_suffix(suffix);

            for (const mark of marks)
                scale.add_mark(toSlider(mark), Gtk.PositionType.BOTTOM, markLabel(mark));

            let syncing = false;
            scale.connect('value-changed', () => {
                if (syncing)
                    return;

                const percent = clamp(Math.round(fromSlider(scale.get_value())), 0, 100);
                const snapped = toSlider(percent);
                if (Math.abs(scale.get_value() - snapped) > 1e-6) {
                    syncing = true;
                    scale.set_value(snapped);
                    syncing = false;
                }

                if (Math.round(settings.get_double(key) * 100) !== percent)
                    settings.set_double(key, percent / 100);
            });

            const syncRow = () => {
                const percent = clamp(Math.round(settings.get_double(key) * 100), 0, 100);
                const position = toSlider(percent);
                if (Math.abs(scale.get_value() - position) < 1e-6)
                    return;

                syncing = true;
                scale.set_value(position);
                syncing = false;
            };
            watch(key, syncRow);

            group.add(row);
            return row;
        };

        // Colour rows store a CSS string; opacity is always a separate setting, so
        // the picker writes the colour back fully opaque. Uses Gtk.ColorDialogButton
        // on GTK 4.10+, and a raw CSS entry fallback on older runtimes.
        const addColorRow = (group, key, title, subtitle, dialogTitle, tooltip) => {
            const row = new Adw.ActionRow({title, subtitle});
            group.add(row);

            const readStoredColor = () => {
                const stored = parseColor(settings.get_string(key));
                if (stored) {
                    stored.alpha = 1;
                    return stored;
                }

                // An invalid external value should not make the picker black.
                const fallback = parseColor(
                    settings.get_default_value(key).get_string()
                );
                return fallback ?? new Gdk.RGBA();
            };

            if (Gtk.ColorDialogButton && Gtk.ColorDialog) {
                const dialog = new Gtk.ColorDialog({
                    title: dialogTitle,
                    modal: true,
                    with_alpha: false,
                });
                const button = new Gtk.ColorDialogButton({
                    dialog,
                    valign: Gtk.Align.CENTER,
                    tooltip_text: tooltip,
                });

                button.rgba = readStoredColor();

                let syncing = false;
                button.connect('notify::rgba', () => {
                    if (syncing)
                        return;

                    const value = formatColor(button.rgba);
                    if (settings.get_string(key) !== value)
                        settings.set_string(key, value);
                });

                watch(key, () => {
                    syncing = true;
                    button.rgba = readStoredColor();
                    syncing = false;
                });

                row.add_suffix(button);
            } else {
                // Gtk.ColorDialogButton is GTK 4.10+. Keep the raw CSS string editable
                // on older runtimes, and only write it once it parses.
                const entry = new Gtk.Entry({
                    text: settings.get_string(key),
                    valign: Gtk.Align.CENTER,
                    tooltip_text: _('CSS colour, for example #rrggbb or rgba(r,g,b,a)'),
                });

                let syncing = false;
                entry.connect('changed', () => {
                    if (syncing)
                        return;

                    const rgba = parseColor(entry.text.trim());
                    if (!rgba) {
                        entry.add_css_class('error');
                        return;
                    }

                    entry.remove_css_class('error');
                    const value = formatColor(rgba);
                    if (settings.get_string(key) !== value)
                        settings.set_string(key, value);
                });

                watch(key, () => {
                    if (entry.has_focus)
                        return;

                    syncing = true;
                    entry.text = settings.get_string(key);
                    entry.remove_css_class('error');
                    syncing = false;
                });

                row.add_suffix(entry);
            }

            return row;
        };

        addIntSpinRow(
            layoutGroup,
            'padding-top',
            _('Top padding'),
            _('Space between the top screen edge and the islands, in px'),
            0,
            40
        );
        addIntSpinRow(
            layoutGroup,
            'padding-bottom',
            _('Bottom padding'),
            _('Space between the bottom screen edge and the islands, in px'),
            0,
            40
        );
        addIntSpinRow(
            layoutGroup,
            'padding-horizontal',
            _('Horizontal padding'),
            _('Space between the screen sides and the islands, applied symmetrically, in px'),
            0,
            60
        );

        // Appearance: background colour.
        addColorRow(
            appearanceGroup,
            'background-color',
            _('Background colour'),
            _('Base colour of the islands; opacity is set below'),
            _('Choose island colour'),
            _('Choose the island background colour')
        );

        // Opacity of the island background (previously mixed into the colour).
        addPercentSpinRow(
            appearanceGroup,
            'background-opacity',
            _('Opacity'),
            _('Opacity of the island background, in percent')
        );

        // Forced opacity for indicators that paint their own pill.
        addPercentSpinRow(
            appearanceGroup,
            'indicator-opacity',
            _('Indicator opacity'),
            _('Opacity of indicators with their own colour (screen recording and sharing). 100% keeps the stock colours.')
        );

        // The same indicators leave a dark ring in their transparent stock border.
        const indicatorBorderSwitch = new Adw.SwitchRow({
            title: _('Hide indicator ring'),
            subtitle: _('Fill the transparent border of the coloured indicators so the island does not show through as a ring'),
        });
        appearanceGroup.add(indicatorBorderSwitch);
        settings.bind('indicator-border-enabled', indicatorBorderSwitch, 'active',
            Gio.SettingsBindFlags.DEFAULT);

        // Border: switch plus colour and opacity rows, enabled by the switch.
        const borderSwitch = new Adw.SwitchRow({
            title: _('Border'),
            subtitle: _('Draw a 1px border around each island'),
        });
        appearanceGroup.add(borderSwitch);
        settings.bind('border-enabled', borderSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);

        const borderColorRow = addColorRow(
            appearanceGroup,
            'border-color',
            _('Border colour'),
            _('Colour of the island border; opacity is set below'),
            _('Choose border colour'),
            _('Choose the island border colour')
        );

        const borderOpacityRow = addPercentSpinRow(
            appearanceGroup,
            'border-opacity',
            _('Border opacity'),
            _('Opacity of the island border, in percent')
        );

        const updateBorderRows = () => {
            const enabled = settings.get_boolean('border-enabled');
            borderColorRow.sensitive = enabled;
            borderOpacityRow.sensitive = enabled;
        };
        updateBorderRows();
        watch('border-enabled', updateBorderRows);

        // Blur: a three-way choice between no blur, Island Bar's own blur, and Blur my
        // Shell's popup blur. The linked buttons mirror Blur my Shell's own
        // BlurModeRow, with plain labels because its symbolic icons are private.
        const blurModeRow = new Adw.ActionRow({
            title: _('Blur'),
            subtitle: _('Blur my Shell applies its Popups settings to the islands'),
        });
        const modeBox = new Gtk.Box({valign: Gtk.Align.CENTER});
        modeBox.add_css_class('linked');

        const modeButtons = new Map();
        let modeGroup = null;
        for (const [value, label] of [
            ['off', _('Off')],
            ['builtin', _('Built-in')],
            ['bms', _('Blur my Shell')],
        ]) {
            const button = new Gtk.ToggleButton({label});
            if (modeGroup)
                button.set_group(modeGroup);
            else
                modeGroup = button;
            modeButtons.set(value, button);
            modeBox.append(button);
        }

        const currentMode = () => {
            const mode = settings.get_string('blur-mode');
            return mode === 'off' || mode === 'bms' ? mode : 'builtin';
        };
        const selectMode = mode => {
            const button = modeButtons.get(mode);
            if (button && !button.active)
                button.active = true;
        };

        for (const [value, button] of modeButtons) {
            button.connect('toggled', () => {
                if (button.active && currentMode() !== value)
                    settings.set_string('blur-mode', value);
            });
        }
        selectMode(currentMode());

        blurModeRow.add_suffix(modeBox);
        blurGroup.add(blurModeRow);

        const blurSizeRow = addIntSpinRow(
            blurGroup,
            'blur-size',
            _('Blur size'),
            _('Strength of the blur, from 0 to 100'),
            0,
            100
        );

        const blurBrightnessRow = addPercentSpinRow(
            blurGroup,
            'blur-brightness',
            _('Blur brightness'),
            _('Brightness of the blurred backdrop, in percent. 100% leaves it unchanged; lower values darken the blur.')
        );

        // grain-amount is a double in [0, 1], shown as a percentage on a
        // logarithmic slider: most of the travel covers 0-5 %, where the noise
        // change is clearly visible, while the top of the range stays coarse.
        const grainRow = addPercentSpinRow(
            blurGroup,
            'grain-amount',
            _('Grain amount'),
            _('Amount of noise over the islands, in percent'),
            {
                toSlider: percent => 100 * (percent / 100) ** (1 / 3),
                fromSlider: position => 100 * (position / 100) ** 3,
                marks: [1, 5, 25, 100],
            }
        );

        // Replaces the sliders in Blur my Shell mode.
        const bmsNoteRow = new Adw.ActionRow({
            title: _('Look set by Blur my Shell'),
            subtitle: _('Blur pipeline, strength and border come from its Popups settings; colour and opacity still paint the maximized bar'),
        });

        // Blur my Shell only paints the islands while it is enabled and its Popup
        // blur is on; until then the islands are deliberately transparent.
        const bmsWarningRow = new Adw.ActionRow({
            title: _('Blur my Shell is not blurring'),
            subtitle: _('Enable it and turn on its Popup blur; the islands stay transparent until then'),
        });
        bmsWarningRow.add_prefix(new Gtk.Image({icon_name: 'dialog-warning-symbolic'}));

        blurGroup.add(bmsNoteRow);
        blurGroup.add(bmsWarningRow);

        let bmsPopup = blurMyShellPopupSettings();

        const updateBlurRows = () => {
            const mode = currentMode();
            selectMode(mode);

            const builtin = mode === 'builtin';
            const bms = mode === 'bms';

            blurModeRow.subtitle = bms
                ? _('Look set by Blur my Shell, using its Popup blur')
                : builtin
                    ? _('Backdrop blur drawn by Island Bar')
                    : _('No backdrop blur; the islands keep their tint');

            blurSizeRow.visible = !bms;
            blurBrightnessRow.visible = !bms;
            grainRow.visible = !bms;
            bmsNoteRow.visible = bms;

            // "Off" keeps the islands tinted but leaves the sliders inert.
            blurSizeRow.sensitive = builtin;
            blurBrightnessRow.sensitive = builtin;
            grainRow.sensitive = builtin;

            // Blur my Shell paints border and grain itself, and hides them behind
            // its own background rules.
            borderSwitch.visible = !bms;
            borderColorRow.visible = !bms;
            borderOpacityRow.visible = !bms;

            bmsWarningRow.visible = bms && !blurMyShellReady(bmsPopup);
        };
        updateBlurRows();
        watch('blur-mode', updateBlurRows);

        // Re-read the Blur my Shell switch whenever the page is shown again; the
        // extension may have been enabled or its setting changed in between.
        page.connect('map', () => {
            bmsPopup = blurMyShellPopupSettings();
            updateBlurRows();
        });

        // Advanced: height and island spacing.
        addIntSpinRow(
            advancedGroup,
            'bar-height',
            _('Bar height'),
            _('Height of the bar content, before padding'),
            24,
            64
        );
        addIntSpinRow(
            advancedGroup,
            'island-gap',
            _('Island gap'),
            _('Space added between islands; the indicators move apart'),
            0,
            40
        );
        addIntSpinRow(
            advancedGroup,
            'island-inset',
            _('Island inset'),
            _('Padding between the islands and the bar edges; the indicators shrink with it'),
            0,
            20
        );

        const animationsRow = new Adw.SwitchRow({
            title: _('Animate transitions'),
            subtitle: _('Fade the islands and their blur when entering or leaving the overview or a maximized state'),
        });
        advancedGroup.add(animationsRow);
        settings.bind(
            'animations-enabled',
            animationsRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const opaqueRow = new Adw.SwitchRow({
            title: _('Opaque when maximized'),
            subtitle: _('Use a full-width opaque bar while a window is maximized'),
        });
        advancedGroup.add(opaqueRow);
        settings.bind(
            'opaque-when-maximized',
            opaqueRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const paddingRow = new Adw.SwitchRow({
            title: _('Keep padding while maximized'),
            subtitle: _('Keep the padding from the Layout section while maximized, instead of removing it for a more compact bar'),
        });
        advancedGroup.add(paddingRow);
        settings.bind(
            'padding-maximized',
            paddingRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const animateRow = new Adw.SwitchRow({
            title: _('Animate when maximizing'),
            subtitle: _('Ease the bar padding when a window is maximized or restored, so the indicators rise and lower instead of jumping. More visible with bigger padding. NOTE: This means the islands are recomputed every frame, which costs more with blur enabled.'),
        });
        advancedGroup.add(animateRow);
        settings.bind(
            'animate-maximized',
            animateRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        // Keeping the padding means there is no padding change to animate.
        // Deliberately independent of the overview/maximize fade toggle.
        const updateAnimateRow = () => {
            animateRow.sensitive = !settings.get_boolean('padding-maximized');
        };
        updateAnimateRow();
        watch('padding-maximized', updateAnimateRow);

        const bmsRow = new Adw.ActionRow({
            title: _('Blur my Shell'),
            subtitle: _("With Built-in blur, Island Bar hides Blur my Shell's full-width panel blur; popup, dash and overview blurs are untouched. With Blur my Shell blur, the islands opt into its Popup blur instead."),
            activatable: false,
        });
        advancedGroup.add(bmsRow);
    }
}