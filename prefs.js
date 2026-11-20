import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {
    ExtensionPreferences,
    gettext as _,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const MODE_VALUES = ['islands', 'connected'];

const clamp = (value, lower, upper) => Math.min(upper, Math.max(lower, value));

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
            description: _('Bar height, island spacing, connected seam and maximize behaviour'),
        });
        page.add(advancedGroup);

        // Layout: mode.
        const modeRow = new Adw.ComboRow({
            title: _('Mode'),
            subtitle: _('One island per indicator, or one island per bar section'),
            model: Gtk.StringList.new([
                _('Islands'),
                _('Connected islands'),
            ]),
        });
        layoutGroup.add(modeRow);

        const syncModeRow = () => {
            const index = MODE_VALUES.indexOf(settings.get_string('mode'));
            modeRow.selected = index >= 0 ? index : 0;
        };
        syncModeRow();
        modeRow.connect('notify::selected', () => {
            const mode = MODE_VALUES[modeRow.selected];
            if (mode && settings.get_string('mode') !== mode)
                settings.set_string('mode', mode);
        });
        watch('mode', syncModeRow);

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

        // Doubles in [0, 1] are shown as whole percentages on a slider with
        // notches at quarter marks (25, 50, 75 %).
        const addPercentSpinRow = (group, key, title, subtitle) => {
            const adjustment = new Gtk.Adjustment({
                lower: 0,
                upper: 100,
                step_increment: 1,
                page_increment: 10,
                value: clamp(Math.round(settings.get_double(key) * 100), 0, 100),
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

            for (const value of [25, 50, 75])
                scale.add_mark(value, Gtk.PositionType.BOTTOM, null);

            let syncing = false;
            scale.connect('value-changed', () => {
                if (syncing)
                    return;

                const percent = clamp(Math.round(scale.get_value()), 0, 100);
                if (scale.get_value() !== percent) {
                    syncing = true;
                    scale.set_value(percent);
                    syncing = false;
                }

                if (Math.round(settings.get_double(key) * 100) !== percent)
                    settings.set_double(key, percent / 100);
            });

            const syncRow = () => {
                const percent = clamp(Math.round(settings.get_double(key) * 100), 0, 100);
                if (scale.get_value() === percent)
                    return;

                syncing = true;
                scale.set_value(percent);
                syncing = false;
            };
            watch(key, syncRow);

            group.add(row);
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
        const colorRow = new Adw.ActionRow({
            title: _('Background colour'),
            subtitle: _('Base colour of the islands; opacity is set below'),
        });
        appearanceGroup.add(colorRow);

        const readStoredColor = () => {
            const stored = parseColor(settings.get_string('background-color'));
            if (stored) {
                stored.alpha = 1;
                return stored;
            }

            // An invalid external value should not make the picker black.
            const fallback = parseColor(
                settings.get_default_value('background-color').get_string()
            );
            return fallback ?? new Gdk.RGBA();
        };

        if (Gtk.ColorDialogButton && Gtk.ColorDialog) {
            const dialog = new Gtk.ColorDialog({
                title: _('Choose island colour'),
                modal: true,
                with_alpha: false,
            });
            const button = new Gtk.ColorDialogButton({
                dialog,
                valign: Gtk.Align.CENTER,
                tooltip_text: _('Choose the island background colour'),
            });

            button.rgba = readStoredColor();

            let syncing = false;
            button.connect('notify::rgba', () => {
                if (syncing)
                    return;

                const value = formatColor(button.rgba);
                if (settings.get_string('background-color') !== value)
                    settings.set_string('background-color', value);
            });

            const syncRow = () => {
                syncing = true;
                button.rgba = readStoredColor();
                syncing = false;
            };
            watch('background-color', syncRow);

            colorRow.add_suffix(button);
        } else {
            // Gtk.ColorDialogButton is GTK 4.10+. Keep the raw CSS string editable
            // on older runtimes, and only write it once it parses.
            const entry = new Gtk.Entry({
                text: settings.get_string('background-color'),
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
                if (settings.get_string('background-color') !== value)
                    settings.set_string('background-color', value);
            });

            const syncRow = () => {
                if (entry.has_focus)
                    return;

                syncing = true;
                entry.text = settings.get_string('background-color');
                entry.remove_css_class('error');
                syncing = false;
            };
            watch('background-color', syncRow);

            colorRow.add_suffix(entry);
        }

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

        // Blur: switch and dependent rows.
        const blurSwitch = new Adw.SwitchRow({
            title: _('Blur behind the islands'),
            subtitle: _('Blurs the wallpaper and windows behind each island'),
        });
        blurGroup.add(blurSwitch);
        settings.bind('blur-enabled', blurSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);

        const blurSizeRow = addIntSpinRow(
            blurGroup,
            'blur-size',
            _('Blur size'),
            _('Strength of the blur, from 0 to 100'),
            0,
            100
        );

        // grain-amount is a double in [0, 1], shown as a whole percentage.
        const grainRow = addPercentSpinRow(
            blurGroup,
            'grain-amount',
            _('Grain amount'),
            _('Amount of noise over the islands, in percent')
        );

        const updateBlurRows = () => {
            const enabled = settings.get_boolean('blur-enabled');
            for (const row of [blurSizeRow, grainRow])
                row.sensitive = enabled;
        };
        updateBlurRows();
        watch('blur-enabled', updateBlurRows);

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
        addIntSpinRow(
            advancedGroup,
            'connected-gap',
            _('Connected island gap'),
            _('Space between indicators inside a connected island. Zero fuses the section.'),
            0,
            40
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

        const bmsRow = new Adw.ActionRow({
            title: _('Blur my Shell'),
            subtitle: _("Island Bar hides Blur my Shell's full-width panel blur while it is active; popup, dash and overview blurs are untouched."),
            activatable: false,
        });
        advancedGroup.add(bmsRow);
    }
}