// SPDX-License-Identifier: LGPL-2.1-or-later
// Transport layer for the picture-of-the-day feed. No shell imports here: this
// module must stay loadable from any process context.
// AI generated, human reviewed.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0'; // Mmmm... Soup...

// Plain-callback async wrapper: Gio._promisify on Soup.Session behaves
// differently inside gnome-shell than in standalone gjs, so we do it by hand.
function sendAndRead(session, message, cancellable) {
    return new Promise((resolve, reject) => {
        session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable, (obj, res) => {
            try {
                resolve(obj.send_and_read_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

/** Fetch the Merino feed and return a validated payload. Throws on any failure. */
export async function fetchFeed(endpoint, cancellable) {
    const session = new Soup.Session();
    // Watchdog: a peer that accepts and never answers must not latch us.
    session.timeout = 30;

    const message = Soup.Message.new('GET', endpoint);
    const bytes = await sendAndRead(session, message, cancellable);

    if (message.status_code !== 200) {
        throw new Error(`feed status ${message.status_code}`);
    }

    // TextDecoder is the gjs-sanctioned way to decode bytes; ByteArray is not.
    const payload = JSON.parse(new TextDecoder().decode(bytes.get_data()));
    if (typeof payload !== 'object' || payload === null) {
        throw new Error('feed payload is not an object');
    }

    return normalize(payload);
}

/** Map the raw Merino shape onto ours. Returns null when no usable image.
 *  Deliberately NO thumbnail fallback: a low-res wallpaper applied silently
 *  is worse than skipping the day - missing hi-res means "no usable image",
 *  and tomorrow's refresh self-heals. */
export function normalize(raw) {
    const imageUrl = typeof raw.high_res_image_url === 'string' && raw.high_res_image_url
        ? raw.high_res_image_url
        : '';

    if (!imageUrl) {
        return null;
    }

    return {
        imageUrl, // The actual URL we're gonna download
        title: typeof raw.title === 'string' ? raw.title : '',
        description: typeof raw.description === 'string' ? raw.description : '',
        publishedDate: typeof raw.published_date === 'string' ? raw.published_date : '',
        author: typeof raw.author === 'string' ? raw.author : '',
        licenseLabel: typeof raw.license_label === 'string' ? raw.license_label : '',
        filePage: typeof raw.file_page === 'string' ? raw.file_page : '', // Wikimedia Commons file page - the photo's "original URL"
    };
}

/** Download the image bytes and verify they really are an image. */
export async function downloadImage(url, cancellable) {
    const session = new Soup.Session();
    session.timeout = 30;

    const message = Soup.Message.new('GET', url);
    const bytes = await sendAndRead(session, message, cancellable);

    if (message.status_code !== 200) {
        throw new Error(`image status ${message.status_code}`);
    }

    const contentType = message.response_headers.get_one('content-type') ?? '';
    if (!contentType.startsWith('image/')) {
        throw new Error(`image content-type "${contentType}"`);
    }

    // get_data() yields the Uint8Array that Gio.File.replace_contents wants;
    // passing the GBytes itself throws 'Expected type guint8'.
    return { data: bytes.get_data(), contentType };
}

/** File extension implied by the content type. */
export function extensionFor(contentType) {
    if (contentType.includes('webp')) {
        return 'webp'; // The likely outcome, tbh
    }

    if (contentType.includes('png')) {
        return 'png';
    }

    return 'jpg'; // If it's ever a .gif I'm hanging my programming socks.
}

/** Picture-mode values -> org.gnome.desktop.background picture-options enum
 *  VALUES (not positions!). 'none' is intentionally omitted: a wallpaper
 *  extension whose mode can be "no wallpaper" defeats its own purpose. If a
 *  stored value is unknown, callers fall back to zoom. */
export const PICTURE_MODES = {
    wallpaper: 1,
    centered: 2,
    scaled: 3,
    stretched: 4,
    zoom: 5,
    spanned: 6,
};

/** SHA256 of image bytes - content identity across URL/date churn.
 *  Verified against the known digest of 'abc' on this GJS build. */
function hashBytes(bytes) {
    const cs = new GLib.Checksum(GLib.ChecksumType.SHA256);
    cs.update(bytes);
    return cs.get_string();
}

/** Read stored attribution metadata; null when absent or unreadable. */
export function loadMeta() {
    const file = Gio.File.new_for_path(`${storageDir()}/pic-of-day.json`);
    if (!file.query_exists(null)) {
        return null;
    }

    try {
        // load_contents returns [success, contents:Uint8Array, etag].
        const [, contents] = file.load_contents(null);
        const meta = JSON.parse(new TextDecoder().decode(contents));
        if (typeof meta === 'object' && meta !== null) {
            return meta;
        }
    } catch (e) {
        logError(e, 'firefox-potd-meta');
    }

    return null;
}

/** Picture-of-the-day storage spot: ~/Pictures/Firefox-POTD.
 *  Note: deliberately NOT get_user_special_dir(PICTURES) - my machine maps
 *  PICTURES to ~/Desktop for some ungodly reason, which would file wallpapers in the wrong place. */
export function storageDir() {
    return `${GLib.get_home_dir()}/Pictures/Firefox-POTD`;
}

/** Keep only the @keep newest pictures in storageDir (0 = keep all).
 *  Age is judged by file mtime; run it right after saving a new picture. */
export async function pruneOldPictures(keep, cancellable) {
    if (!keep) // It's 0 and we keep em' all
        return;

    const dir = Gio.File.new_for_path(storageDir());
    let enumerator;
    try {
        enumerator = dir.enumerate_children(
            'standard::name,time::modified',
            0,
            cancellable
        );
    } catch (e) {
        logError(e, 'firefox-potd-prune');
        return;
    }

    const files = [];
    let info;
    while ((info = enumerator.next_file(cancellable))) {
        if (info.get_name() === 'pic-of-day.json')
            continue; // attribution metadata - never prune it
        if (info.get_file_type() === Gio.FileType.REGULAR)
            files.push(info);
    }

    // Newest first; anything past slot @keep-1 has to go.
    files.sort((a, b) =>
        b.get_attribute_uint64('time::modified') - a.get_attribute_uint64('time::modified')
    );

    for (const f of files.slice(keep)) {
        try {
            dir.get_child(f.get_name()).delete(cancellable);
        } catch (e) {
            // A vanished file is not news.
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                logError(e, 'firefox-potd-prune');
        }
    }
}

/** Write the picture content-addressed: <sha256>.<ext> in storageDir.
 *  Filename == identity, so identical bytes always land on the same path and
 *  gsettings churn disappears. Returns {path, hash}. */
export async function savePicture(bytes, ext, cancellable) {
    const dir = Gio.File.new_for_path(storageDir());
    if (!dir.query_exists(null)) {
        dir.make_directory_with_parents(null);
    }

    const hash = hashBytes(bytes);
    const target = `${storageDir()}/${hash}.${ext}`;

    // Direct write; once-per-day single file needs no atomicity theatrics.
    Gio.File.new_for_path(target).replace_contents(
        bytes,
        null,
        false,
        Gio.FileCreateFlags.REPLACE_DESTINATION,
        cancellable
    );

    return { path: target, hash };
}

/** Persist feed metadata for attribution (title/description/author/license). */
export async function saveMeta(picture, cancellable) {
    const dir = Gio.File.new_for_path(storageDir());
    if (!dir.query_exists(null)) {
        dir.make_directory_with_parents(null);
    }

    const meta = JSON.stringify(picture, null, 2);
    Gio.File.new_for_path(`${storageDir()}/pic-of-day.json`).replace_contents(
        new TextEncoder().encode(meta),
        null,
        false,
        Gio.FileCreateFlags.REPLACE_DESTINATION,
        cancellable
    );
}