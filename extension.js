// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Firefox Picture of the Day Wallpaper
 *
 * Fetches Mozilla's Merino picture-of-the-day feed (the same one Firefox's home
 * wallpaper widget uses) and sets the image as GNOME's desktop wallpaper, once
 * every hour by default. Attribution metadata is stored next to the image.
 */

// gettext is exported from the EGO base module itself (there is NO
// resource:///org/gnome/shell/misc/gettext.js - importing it threw ImportError).
import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { fetchFeed, downloadImage, savePicture, saveMeta, extensionFor, PICTURE_MODES, loadMeta, storageDir, pruneOldPictures } from './helper.js';
import { AttributionOverlay } from './overlay.js';

// The FEED_URL is hardcoded, and I pray it doesn't change very often
// I personally think exposing this in the settings would be more clutter than usefulness
const FEED_URL = 'https://merino.services.mozilla.com/api/v1/rss/picture-of-the-day';
// Slightly longer than the transport timeout so a hung peer still self-heals.
const WATCHDOG_SECONDS = 45;

export default class FirefoxPotdExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._background = new Gio.Settings({ schema_id: 'org.gnome.desktop.background' }); // The one thing I wanna touch

        // Notification source for the attribution toast. Created here, dropped
        // in disable(); null-check on use because Shell may destroy it itself.
        this._notifSource = new MessageTray.Source({ title: _('Picture of the Day'), iconName: 'camera-photo-symbolic' });
        Main.messageTray.add(this._notifSource);

        // Attribution overlay: built and parented in its own enable().
        this._overlay = new AttributionOverlay();
        this._overlay.enable();

        // One refresh now, then every interval seconds. The source id lives and
        // dies next to its creation; removal sits in disable().
        const interval = Math.max(60, this._settings.get_uint('interval-seconds'));

        // Show yesterday's photo name right away; refresh replaces it.
        const cachedMeta = loadMeta();
        if (cachedMeta && typeof cachedMeta.author === 'string') {
            this._overlay.setAuthor(cachedMeta.author);
        }

        // Re-apply the saved wallpaper IMMEDIATELY on enable/login. The hourly
        // refresh's dedupe gate skips the gsettings write when nothing changed,
        // so without this a clobbered/reset picture-uri would stay broken until
        // a genuinely new photo arrives.
        this._applyCachedWallpaper();
        this._applyPlacement();

        // Visibility from settings - live via the changed-handler below.
        this._overlay.setShowOverlay(this._settings.get_boolean('show-attribution'));

        // Click on the pill: toast with full attribution, then open Commons.
        this._overlay.setClickHandler(() => this._onAttributionClicked());

        // Right-click opens the extension's settings dialog (openPreferences()
        // is a first-class Extension method since shell 45! Yippie!).
        this._overlay.setSecondaryClickHandler(() => this.openPreferences());

        this._refresh();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, interval, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });

        // React to settings changes live. _interval tracks the CURRENT timer so
        // comparisons never use a stale closure value.
        this._interval = interval;
        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            // Picture mode
            if (key === 'picture-mode') {
                this._applyMode();
                return;
            }

            // Attribution position (corner and offset)
            if (key === 'overlay-corner' || key === 'attribution-voffset') {
                this._applyPlacement();
                return;
            }

            // Whether we show it at all, if you toggle this we can't be friends
            if (key === 'show-attribution') {
                this._overlay.setShowOverlay(this._settings.get_boolean('show-attribution'));
                return;
            }

            // Refresh interval, funky logic included
            const newInterval = Math.max(60, this._settings.get_uint('interval-seconds'));
            if (newInterval === this._interval) {
                return;
            }
            GLib.Source.remove(this._timerId);
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, newInterval, () => {
                this._refresh();
                return GLib.SOURCE_CONTINUE;
            });
            this._interval = newInterval;
        });
    }

    _applyMode() {
        // Map our string setting to the background enum VALUE (explicit map -
        // positions in any list would silently shift every mode after a
        // removal; see PICTURE_MODES in helper.js).
        const mode = this._settings.get_string('picture-mode');
        this._background.set_enum('picture-options',
            PICTURE_MODES[mode] ?? PICTURE_MODES.zoom);
    }

    /** Write the cached picture back to gsettings synchronously - no network,
     *  no dedupe gate. Guards against a missing/renamed file; in that case the next _refresh() self-heals via its own
     *  imageFile existence check and applies the new download normally. */
    _applyCachedWallpaper() {
        const cached = loadMeta();

        if (!cached || !cached.imageFile)
            return; // Nothing found in the cache, so we're outta here

        // Otherwise, we found something, so it must be the image
        const path = `${storageDir()}/${cached.imageFile}`;
        if (!Gio.File.new_for_path(path).query_exists(null))
            return;
        const uri = `file://${path}`;

        // Set both light mode and dark mode wallpaper URIs
        this._background.set_string('picture-uri', uri);
        this._background.set_string('picture-uri-dark', uri);
        this._applyMode();
    }

    _applyPlacement() {
        this._overlay.setPlacement(
            this._settings.get_string('overlay-corner'),
            this._settings.get_uint('attribution-voffset')
        );
    }

    /** Overlay pill clicked: toast the whole attribution, then open Commons. */
    _onAttributionClicked() {
        const meta = loadMeta();
        if (!meta)
            return;

        // 1) Toast with title / description / license.
        try {
            let source = this._notifSource;
            if (source) {
                // Reuse unless it was destroyed underneath us.
                const notification = new MessageTray.Notification({
                    source,
                    title: meta.title || _('Picture of the Day'),
                    body: [meta.description,
                           meta.author ? `${_('Photo by')} ${meta.author}` : _('Uncredited'), // Just in case the attribution doesn't include an author
                           meta.licenseLabel].filter(Boolean).join('\n'),
                });
                source.addNotification(notification);
            }
        } catch (e) {
            logError(e, 'firefox-potd-toast');
        }

        // 2) Open the photo's original URL on Wikimedia Commons.
        if (meta.filePage) {
            let opened = false;
            try {
                opened = Gio.AppInfo.launch_default_for_uri(meta.filePage);
            } catch (e) {
                logError(e, 'firefox-potd-open');
            }
            if (!opened) {
                // Fallback: hand the URI to the desktop's xdg-open handler.
                try {
                    opened = GLib.spawn_command_line_async(
                        `xdg-open ${GLib.shell_quote(meta.filePage)}`);
                } catch (e) {
                    logError(e, 'firefox-potd-open-fallback');
                }
            }
        } else {
            // Visible reason when the browser stays shut: stale meta.
            log('firefox-potd: click ignored - meta has no filePage yet');
        }
    }

    disable() {
        // Remove sources first.
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = null;
        }
        if (this._watchdogId) {
            GLib.Source.remove(this._watchdogId);
            this._watchdogId = null;
        }

        // Teardown the overlay.
        if (this._overlay) {
            this._overlay.disable();
            this._overlay = null;
        }

        // Cancel in-flight async work so a late callback cannot write anywhere.
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        this._inFlight = false;

        // Then release what we hold.
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        // Then release what we hold. The notif source must be DESTROYED, not
        // just dereferenced: the tray keeps sources in its own tracking hash,
        // so a nulled-but-alive Source latches across enable/disable cycles.
        if (this._notifSource) {
            this._notifSource.destroy();
            this._notifSource = null;
        }
        this._background = null;
        this._settings = null;
    }

    async _refresh() {
        // Re-entry guard, cleared on EVERY exit path.
        if (this._inFlight) {
            return;
        }
        this._inFlight = true;

        try {
            this._cancellable = new Gio.Cancellable();
            // Watchdog: cancel ourselves if the peer accepts and never answers.
            this._watchdogId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, WATCHDOG_SECONDS, () => {
                this._watchdogId = null;
                if (this._cancellable) {
                    this._cancellable.cancel();
                }
                return GLib.SOURCE_REMOVE;
            });

            // fetchFeed already normalizes; do NOT normalize twice. Don't ask me how fun this was to debug.
            const picture = await fetchFeed(FEED_URL, this._cancellable);
            if (!picture) {
                log('firefox-potd: feed had no usable image');
                return;
            }

            // Cheap gate: same published date means the same daily rotation
            // slot - don't even download. The filePage check heals metas saved
            // by older builds; the imageFile existence check re-applies after a
            // manual delete (identical bytes land on the same hash-named path).
            const cached = loadMeta();
            if (cached && cached.publishedDate === picture.publishedDate
                    && typeof cached.filePage !== 'undefined'
                    && cached.imageFile
                    && Gio.File.new_for_path(`${storageDir()}/${cached.imageFile}`).query_exists(null)) {
                return;
            }

            const { data, contentType } = await downloadImage(picture.imageUrl, this._cancellable);
            const ext = extensionFor(contentType); // They are .webp connoisseurs, but just in case
            const { path } = await savePicture(data, ext, this._cancellable);
            // Remember the filename so the gate above can verify it survived.
            picture.imageFile = `${path.split('/').pop()}`;
            await saveMeta(picture, this._cancellable);

            // Update the author in the attribution overlay
            if (typeof picture.author === 'string') {
                this._overlay.setAuthor(picture.author);
            }

            // Only touch the wallpaper once we're sure we have a file on disk.
            const uri = `file://${path}`;
            this._background.set_string('picture-uri', uri);
            this._background.set_string('picture-uri-dark', uri);
            this._applyMode();

            // Housekeeping LAST: keep only N newest pictures (0 = all). Age is
            // judged here - right after a new picture was downloaded.
            pruneOldPictures(this._settings.get_uint('keep-pictures'), this._cancellable)
                .catch(e => logError(e, 'firefox-potd-prune'));
        } catch (e) {
            logError(e, 'firefox-potd');
        } finally {
            if (this._watchdogId) {
                GLib.Source.remove(this._watchdogId);
                this._watchdogId = null;
            }
            this._inFlight = false; // Release the guard, we're good (allegedly)
        }
    }
}
