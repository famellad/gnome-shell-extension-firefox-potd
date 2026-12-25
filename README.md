# Firefox Picture of the Day Wallpaper

A GNOME Shell extension that fetches the **Wikimedia Commons picture of the day** -
the same feed Mozilla's Merino service powers, and the one Firefox's new-tab wallpaper
widget uses - and sets it as your desktop wallpaper. It also shows a small attribution
pill (camera icon + author name) in any screen corner, with full photo credits on click.

Works on GNOME Shell 51. Only tested in Wayland.

## Features

- Daily wallpaper from the Merino `picture-of-the-day` feed, refreshed hourly by default
- Attribution overlay pill: left-click to open the source page in Wikimedia Commons (with a nice notification showing all the attribution info as well), right-click to open this extension's settings
- Content-addressed image storage (`~/Pictures/Firefox-POTD/`, filename = SHA-256 of the
  bytes) so identical downloads never churn gsettings
- Optional pruning: keep only N newest pictures (0 = keep all (default); adjustable)
- All picture-mode, refresh-interval, overlay position and visibility options in a native
  Adwaita settings dialog; Spanish translation included, more languages welcome.

## Installation

From source (development / personal use):

Clone this repository

Then:
```sh
cd gnome-shell-extension-firefox-potd
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/firefox-potd@famellad.github.io
gnome-extensions enable firefox-potd@famellad.github.io
```

Then log out and log back in, go into your Extensions or Extension Manager app and enable Firefox Picture of the Day.

Or build a zip with `gnome-extensions pack --podir=po` and install via the Extensions app.

> **Note:** after editing files in place, code changes need a full session restart on
> Wayland (`enable`/`disable` toggling is **NOT** enough).

## Uninstallation

Remove the symlink and the stored pictures:

```sh
rm ~/.local/share/gnome-shell/extensions/firefox-potd@famellad.github.io
# And only if you want to remove the photos, otherwise you can safely remove just the JSON instead
rm -r ~/Pictures/Firefox-POTD
```

> **WARNING:** read every `rm` command you run - character by character if needed.
> Tab-completing a path into the void is how extensions (and home directories) die.

## Settings

| Key | Default | Meaning |
| --- | --- | --- |
| `picture-mode` | `zoom` | How the image is rendered on the desktop |
| `interval-seconds` | `3600` | Refresh interval, clamped to 60-86400 s |
| `overlay-corner` | `bottom-left` | Which corner hosts the attribution pill |
| `show-attribution` | `true` | Show/hide the overlay entirely (really tempted to disable this because credit is important kids) |
| `attribution-voffset` | `28` | Distance from the "nearest" (don't ask) horizontal border, in px |
| `keep-pictures` | `0` | Number of pictures kept when new ones arrive; 0 = keep all |

## Translations

The `.pot` lives in `po/`. After changing user-facing strings:

```sh
xgettext --from-code=UTF-8 -k_ -kN_ extension.js prefs.js overlay.js -o po/firefox-potd.pot
msgmerge -U po/es.po po/firefox-potd.pot   # then re-check the translations
glib-compile-schemas --strict --targetdir=schemas schemas  # only if the schema changed
```

## AI disclosure

This extension was built with assistance from a locally running AI coding assistant. That
is a deliberate workflow choice, not "vibe coding": GNOME Shell development is unusually
byzantine for personal-tooling work - I'm talking hard-to-find St/Clutter/CSS quirks (silently-dropped
CSS properties anyone??). The AI handled research against primary sources (GNOME shell source code, mailing lists, docs) and a good part of the internal wiring; every change in this repo was verified by running it - parse checks, standalone `gjs` probes against the live feed and
storage layer, and manual testing in a nested devkit session.

What that means concretely:

- **The code is human-reviewed line by line.** I don't claim to be an expert in this, but I have read everything;
  nothing here is accepted on trust alone. Several "AI suggestions" were rejected or
  corrected after empirical verification. This is not a "make no mistakes" kinda project. There are
  problems likely lurking in the code, and we can find them together.
- The author takes full responsibility for correctness and license compliance. You take responsibility for running
  a stranger's code on your computer without auditing. I did my best to make sure it works as intended, exercise good judgment, friends.

## License

SPDX-License-Identifier: LGPL-2.1-or-later. Picture-of-the-day images are sourced from Wikimedia
Commons under their respective free licenses - see each photo's file page (left-click the
pill) for exact terms and attribution.

## Issue tracker

Report bugs at <https://github.com/famellad/gnome-shell-extension-firefox-potd/issues>.