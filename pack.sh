#!/bin/sh -e
# Build the EGO submission zip. Run from the repo root.
UUID="firefox-potd@famellad.github.io"
OUT="${1:-../firefox-potd-51.zip}"
rm -rf /tmp/pack && mkdir -p "/tmp/pack/locale/es/LC_MESSAGES"

# Compile translations (msgfmt writes locale/<lang>/LC_MESSAGES/<uuid>.mo)
msgfmt -o "/tmp/pack/locale/es/LC_MESSAGES/$UUID.mo" po/es.po

# Copy exactly the allowlist: runtime JS + assets EGO expects, nothing else.
cp metadata.json extension.js prefs.js helper.js overlay.js \
   stylesheet.css README.md LICENSE icon.png /tmp/pack/
mkdir -p /tmp/pack/schemas
# XML only: EGO-P-006 — compiled schemas must NOT ship for shell 45+; the
# server compiles them at install time.
cp schemas/org.gnome.shell.extensions.firefox-potd.gschema.xml /tmp/pack/schemas/

(cd /tmp/pack && zip -qr "$OLDPWD/$OUT" .)
echo "built $OUT"

