#!/bin/zsh
set -euo pipefail
APP_ID="net.octolabs.octoverse65lanta"
APP_SUPPORT="$HOME/Library/Application Support/$APP_ID"
LOG_ROOT="$HOME/Library/Logs/$APP_ID"
STAMP="$(/bin/date -u '+%Y%m%dT%H%M%SZ')"
WORK="${TMPDIR:-/tmp}/octoverse-handoff-$STAMP"
OUT="$HOME/Desktop/octoVerse-private-data-$STAMP.zip"
rm -rf "$WORK" "$OUT" "$OUT.sha256.txt"
mkdir -p "$WORK/app-support" "$WORK/logs" "$WORK/pcloud-octoverse-sync"

print "octoVerse private data export"
print "Close octoVerse before continuing. This export can contain contacts and studio metadata."
printf "Press Return to continue or Control-C to cancel: "
read -r _

copy_if_present() {
  local source="$1" destination="$2"
  [[ -e "$source" ]] && /usr/bin/ditto "$source" "$destination"
}

for name in settings.json song-objects.json notification-outbox.json tracked-sessions.json artists.json beat-metadata.json session-path-mappings.json pro-tools-bridge-status.json; do
  copy_if_present "$APP_SUPPORT/$name" "$WORK/app-support/$name"
done
copy_if_present "$APP_SUPPORT/artist-profiles" "$WORK/app-support/artist-profiles"

if [[ -d "$LOG_ROOT" ]]; then
  for log in "$LOG_ROOT"/*.log "$LOG_ROOT"/*.txt; do
    [[ -e "$log" ]] && /usr/bin/ditto "$log" "$WORK/logs/${log:t}"
  done
fi

PCLOUD_ROOT="$HOME/pCloud Drive/OCTOVERSE"
if [[ -s "$APP_SUPPORT/settings.json" ]]; then
  CONFIGURED="$(/usr/bin/perl -MJSON::PP -0777 -e 'my $d=eval{decode_json(<>)}||{}; print $d->{pcloudRootPath}//q{}' "$APP_SUPPORT/settings.json" 2>/dev/null || true)"
  [[ -n "$CONFIGURED" ]] && PCLOUD_ROOT="$CONFIGURED"
fi
copy_if_present "$PCLOUD_ROOT/octoverse-sync" "$WORK/pcloud-octoverse-sync/octoverse-sync"

{
  print "exported_at_utc=$(/bin/date -u '+%Y-%m-%dT%H:%M:%SZ')"
  print "machine=$(/usr/sbin/scutil --get ComputerName 2>/dev/null || /bin/hostname)"
  print "macos=$(/usr/bin/sw_vers -productVersion 2>/dev/null || print unknown)"
  print "app_support=$APP_SUPPORT"
  print "pcloud_root=$PCLOUD_ROOT"
  print "excluded=browser profiles, locks, PID/active-port markers, full audio/session files, credentials, Octobill data"
} > "$WORK/EXPORT-MANIFEST.txt"
(
  cd "$WORK"
  find . -type f -print0 | sort -z | xargs -0 shasum -a 256 > CONTENTS-SHA256.txt
)
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$WORK" "$OUT"
shasum -a 256 "$OUT" > "$OUT.sha256.txt"
rm -rf "$WORK"
print "READY: $OUT"
print "CHECKSUM: $OUT.sha256.txt"
print "Send through restricted storage, never a public repository."
/usr/bin/open -R "$OUT"
