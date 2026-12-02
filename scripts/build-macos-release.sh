#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"
./scripts/build-browser-bundle.sh --check
./tests/run-tests.sh
./scripts/check-version-consistency.py
VERSION=$(python3 - <<'PY'
import re
from pathlib import Path
s=Path('macos/Info.plist').read_text()
print(re.search(r'CFBundleShortVersionString</key><string>([^<]+)',s).group(1))
PY
)
OUT_ROOT=${OUT_ROOT:-"$ROOT/dist"}
NAME="octoVerse-Universal-Mac-$VERSION"
STAGE="$OUT_ROOT/$NAME"
APP="$STAGE/octoVerse.app"
SEED_SOURCE=${PRIVATE_METADATA_SEED_DIR:-"$ROOT/examples/metadata-seed"}
rm -rf "$STAGE"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$STAGE/Metadata Seed" "$OUT_ROOT"
cp macos/Info.plist "$APP/Contents/Info.plist"
cp macos/octoverse-launcher "$APP/Contents/MacOS/octoverse-launcher"
cp macos/octoverse.icns "$APP/Contents/Resources/octoverse.icns"
cp -R app "$APP/Contents/Resources/app"
cp "macos/Install octoVerse.command" "$STAGE/Install octoVerse.command"
cp "macos/Uninstall octoVerse.command" "$STAGE/Uninstall octoVerse.command"
cp "macos/Collect octoVerse Logs.command" "$STAGE/Collect octoVerse Logs.command"
cp docs/RELEASE-NOTES-2.1.0.md "$STAGE/RELEASE-NOTES-$VERSION.md" 2>/dev/null || true
cp THIRD-PARTY-NOTICES.txt "$STAGE/THIRD-PARTY-NOTICES.txt"

if [ -f "$SEED_SOURCE/people-v2.json" ] && [ -f "$SEED_SOURCE/producerverse-v2.json" ]; then
  cp "$SEED_SOURCE/people-v2.json" "$STAGE/Metadata Seed/people-v2.json"
  cp "$SEED_SOURCE/producerverse-v2.json" "$STAGE/Metadata Seed/producerverse-v2.json"
else
  cp "$ROOT/examples/metadata-seed/people-v2.example.json" "$STAGE/Metadata Seed/people-v2.json"
  cp "$ROOT/examples/metadata-seed/producerverse-v2.example.json" "$STAGE/Metadata Seed/producerverse-v2.json"
fi
cat > "$STAGE/Metadata Seed/README.txt" <<EOF
octoVerse $VERSION metadata seed
This build contains empty example metadata unless PRIVATE_METADATA_SEED_DIR was explicitly supplied.
EOF
chmod 755 "$APP/Contents/MacOS/octoverse-launcher" "$APP/Contents/Resources/app/server.pl" "$APP/Contents/Resources/app/lifecycle.sh" "$STAGE/"*.command

if [ "$(uname -s)" = Darwin ] && command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP"
  codesign --verify --deep --strict "$APP"
else
  printf '%s\n' 'WARNING: non-macOS build; app was not code-signed and cannot satisfy the native release gate.'
fi

(
  cd "$STAGE"
  find . -type f -print0 | sort -z | xargs -0 shasum -a 256 > PACKAGE-CONTENTS-SHA256.txt
)
ARCHIVE="$OUT_ROOT/$NAME.zip"
rm -f "$ARCHIVE" "$ARCHIVE.sha256.txt"
if [ "$(uname -s)" = Darwin ] && command -v ditto >/dev/null 2>&1; then
  (cd "$OUT_ROOT" && ditto -c -k --sequesterRsrc --keepParent "$NAME" "$NAME.zip")
else
  (cd "$OUT_ROOT" && zip -qry "$NAME.zip" "$NAME")
fi
(cd "$OUT_ROOT" && shasum -a 256 "$NAME.zip" > "$NAME.zip.sha256.txt")
unzip -tq "$ARCHIVE"
printf 'READY %s\n' "$ARCHIVE"
