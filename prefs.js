// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Preferences for Firefox Picture of the Day Wallpaper.
 */

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

// Picture-mode values + meta reader live in helper.js (shared with the shell
// side; no shell imports inside, so prefs may import it).
import { PICTURE_MODES, loadMeta } from './helper.js';

export default class FirefoxPotdPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const _ = this.gettext.bind(this);
        const settings = this.getSettings();

        // ------------------------------------------------------------------
        // --- Behavior tab -------------------------------------------------
        // ------------------------------------------------------------------
        const behaviorPage = new Adw.PreferencesPage({ title: _('Behavior'), icon_name: 'preferences-system-symbolic' });
        window.add(behaviorPage);

        const generalBehaviorGroup = new Adw.PreferencesGroup();
        behaviorPage.add(generalBehaviorGroup);

        // --- Picture mode -------------------------------------------------
        // PICTURE_MODES is a name->enum-VALUE map (see helper.js); the combo
        // only needs the KEY list, positions carry no meaning here.
        const modes = Object.keys(PICTURE_MODES);
        let initial = modes.indexOf(settings.get_string('picture-mode'));
        if (initial < 0)
            initial = modes.indexOf('zoom');

        const modeRow = new Adw.ComboRow({ title: _('Picture mode') });
        modeRow.subtitle = _('How the wallpaper image is rendered on screen.');

        const pmStore = new Gtk.StringList();
        for (const pmLabel of [
            _('Wallpaper'),
            _('Centered'),
            _('Scaled'),
            _('Stretched'),
            _('Zoom (Default)'),
            _('Spanned (across monitors)'),
        ])
            pmStore.append(pmLabel);
        modeRow.model = pmStore;
        modeRow.selected = initial;
        
        // Property access, not set_* C-names: this build exposes neither form
        // reliably, but properties always work.
        modeRow.connect('notify::selected', () => {
            const m = modes[modeRow.selected];
            if (m) {
                settings.set_string('picture-mode', m);
            }
        });
        generalBehaviorGroup.add(modeRow);

        // --- Refresh interval ---------------------------------------------
        const refreshAdj = new Gtk.Adjustment({ lower: 60, upper: 86400, stepIncrement: 1 });
        const intervalRow = new Adw.SpinRow({
            title: _('Refresh interval'),
            subtitle: _('How often to re-fetch the picture (seconds).'),
            adjustment: refreshAdj,
        });
        intervalRow.value = settings.get_uint('interval-seconds');
        intervalRow.connect('notify::value', () => {
            settings.set_uint('interval-seconds', Math.round(intervalRow.value));
        });
        generalBehaviorGroup.add(intervalRow);

        // --- Old pictures to keep ----------------------------------------------
        const keepAdj = new Gtk.Adjustment({ lower: 0, upper: 999, stepIncrement: 1 });
        const keepRow = new Adw.SpinRow({
            title: _('Old pictures to keep'),
            subtitle: _('How many picture files are kept in the storage directory. 0 keeps all of them.'),
            adjustment: keepAdj,
        });
        keepRow.value = settings.get_uint('keep-pictures');
        keepRow.connect('notify::value', () => {
            settings.set_uint('keep-pictures', Math.round(keepRow.value));
        });
        generalBehaviorGroup.add(keepRow);

        // ------------------------------------------------------------------
        // --- Appearance tab -----------------------------------------------
        // ------------------------------------------------------------------
        const appearancePage = new Adw.PreferencesPage({ title: _('Appearance'), icon_name: 'applications-graphics-symbolic' });
        window.add(appearancePage);

        const generalAppearanceGroup = new Adw.PreferencesGroup();
        appearancePage.add(generalAppearanceGroup);

        // --- Show attribution toggle ----------------------------------------
        const showRow = new Adw.SwitchRow({ title: _('Show attribution') });
        showRow.subtitle = _('Display the attribution overlay on the desktop.');
        showRow.active = settings.get_boolean('show-attribution');
        showRow.connect('notify::active', () => {
            settings.set_boolean('show-attribution', showRow.active);
        });
        generalAppearanceGroup.add(showRow);

        // --- Attribution poosition ----------------------------------------
        const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

        const cornerRow = new Adw.ComboRow({ title: _('Attribution position') });
        cornerRow.subtitle = _('Screen corner that shows the attribution overlay.');

        const cornerStore = new Gtk.StringList();
        for (const label of [
            _('Top left'),
            _('Top right'),
            _('Bottom left'),
            _('Bottom right'),
        ])
            cornerStore.append(label);

        cornerRow.model = cornerStore;
        cornerRow.selected = Math.max(0, CORNERS.indexOf(settings.get_string('overlay-corner')));

        cornerRow.connect('notify::selected', () => {
            const c = CORNERS[cornerRow.selected];
            if (c) {
                settings.set_string('overlay-corner', c);
            }
        });
        generalAppearanceGroup.add(cornerRow);

        // --- Vertical offset --------------------------------------------------
        const vOffsetAdj = new Gtk.Adjustment({ lower: 0, upper: 960, stepIncrement: 1 });
        const vOffsetRow = new Adw.SpinRow({
            title: _('Attribution vertical offset'),
            subtitle: _('Distance from the nearest horizontal border, in pixels.'),
            adjustment: vOffsetAdj,
        });
        vOffsetRow.value = settings.get_uint('attribution-voffset');
        vOffsetRow.connect('notify::value', () => {
            settings.set_uint('attribution-voffset', Math.round(vOffsetRow.value));
        });
        generalAppearanceGroup.add(vOffsetRow);

        // ------------------------------------------------------------------
        // --- About tab ----------------------------------------------------
        // ------------------------------------------------------------------
        const aboutPage = new Adw.PreferencesPage({ title: _('About'), icon_name: 'help-about-symbolic' });
        window.add(aboutPage);

        // --- POTD Attribution ---------------------------------------------
        const attributionGroup = new Adw.PreferencesGroup({ title: _('Picture of the Day') });
        aboutPage.add(attributionGroup);

        // Meta missing/corrupt → loadMeta() returns null; just show nothing extra.
        const meta = loadMeta();
        if (meta) {
            attributionGroup.add(new Adw.ActionRow({
                title: meta.title || _('Picture of the Day'),
                subtitle: meta.description || '',
            }));

            if (meta.author) {
                attributionGroup.add(new Adw.ActionRow({ title: `${_('Photo by')}: ${meta.author}` }));
            }
            
            if (meta.licenseLabel) {
                attributionGroup.add(new Adw.ActionRow({ title: `${_('License')}: ${meta.licenseLabel}` }));
            }
        } else {
            attributionGroup.add(new Adw.ActionRow({ title: _('No picture fetched yet.') }));
        }

        // --- Extension Attribution ----------------------------------------
        const aboutGroup = new Adw.PreferencesGroup({ title: _('About the Extension') });
        aboutPage.add(aboutGroup);
        
        aboutGroup.add(new Adw.ActionRow({ title: _('Extension by Felipe Mellado U. 🇨🇱') }));
        aboutGroup.add(new Adw.ActionRow({ title: 'https://github.com/famellad/gnome-shell-extension-firefox-potd' }));
        aboutGroup.add(new Adw.ActionRow({ title: _('Licensed under LGPL-2.1, 2026') }));
    }
}
