#!/bin/zsh
set -e
APP_ID="net.octolabs.octoverse65lanta"
SOURCE="$HOME/Library/Logs/$APP_ID"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$HOME/Desktop/octoverse-logs-$STAMP.zip"
if [[ ! -d "$SOURCE" ]]; then osascript -e 'display alert "No octoVerse logs found yet"'; exit 0; fi
cd "$(dirname "$SOURCE")"
/usr/bin/zip -qry "$OUT" "$(basename "$SOURCE")"
/usr/bin/open -R "$OUT"
print "created $OUT"
