#!/bin/zsh
set -euo pipefail
HERE="${0:A:h}"
SOURCE="$HERE/octoVerse.app"
SEED_ROOT="$HERE/Metadata Seed"
TARGET="/Applications/octoVerse.app"
APP_ID="net.octolabs.octoverse65lanta"
DATA_ROOT="$HOME/Library/Application Support/$APP_ID"
LOG_ROOT="$HOME/Library/Logs/$APP_ID"
LOCK_FILE="$DATA_ROOT/backend-owner.lock"
mkdir -p "$DATA_ROOT" "$LOG_ROOT"
exec > >(tee -a "$LOG_ROOT/install.log") 2>&1

fail() {
  print "\nINSTALL STOPPED: $1"
  printf "\nPress Return to close…"; read -r _ || true; exit 1
}
[[ "$(uname -s)" == "Darwin" ]] || fail "This installer runs only on macOS."
case "$(uname -m)" in arm64|x86_64) ;; *) fail "Unsupported Mac architecture: $(uname -m).";; esac
[[ -x "$SOURCE/Contents/MacOS/octoverse-launcher" ]] || fail "octoVerse.app is missing or incomplete. Keep it next to this installer."
[[ -s "$SOURCE/Contents/Resources/app/server.pl" ]] || fail "The bundled workflow backend is missing."

print "octoVerse 2.1.0 — Universal Mac build"
print "destination: $TARGET"
print "no Xcode, Node.js, npm, Homebrew, launch daemon or login item will be installed"
print "Octobill and port 8080 are not inspected or changed"
print

# Stop only backends that prove OctoVerse identity and process ownership.
export OCTOVERSE_PORT=8081 OCTO_DATA_ROOT="$DATA_ROOT" OCTO_LOCK_FILE="$LOCK_FILE"
source "$SOURCE/Contents/Resources/app/lifecycle.sh"
typeset -a cleanup_ports
cleanup_ports=(8081 18081 28081 38081)
LOCK_PORT="$(/usr/bin/awk -F '\t' '$1=="port"{print $2;exit}' "$LOCK_FILE" 2>/dev/null || true)"
if [[ "$LOCK_PORT" =~ ^[0-9]+$ ]] && (( LOCK_PORT >= 1024 && LOCK_PORT <= 65535 && LOCK_PORT != 8080 )); then
  seen=0
  for existing in "${cleanup_ports[@]}"; do [[ "$existing" == "$LOCK_PORT" ]] && seen=1; done
  (( seen )) || cleanup_ports=("$LOCK_PORT" "${cleanup_ports[@]}")
fi
for port in "${cleanup_ports[@]}"; do
  octo_set_port "$port" || continue
  OLD_PID="$(octo_owned_listener_pid 2>/dev/null || true)"
  if [[ -n "$OLD_PID" ]]; then
    print "stopping verified older octoVerse backend pid $OLD_PID on port $port"
    octo_stop_verified_pid "$OLD_PID" || fail "A verified older octoVerse backend could not be stopped safely."
  fi
done
/bin/rm -f "$DATA_ROOT/server.pid" "$DATA_ROOT/active-port" "$DATA_ROOT"/window-ready* 2>/dev/null || true
/bin/rm -rf "$DATA_ROOT/native-host" 2>/dev/null || true

# Remove known legacy app copies so Launch Services cannot reopen an old bundle.
USER_LEGACY=(
  "$HOME/Applications/octoVerse.app"
  "$HOME/Applications/octoverse 65lanta.app"
  "$HOME/Applications/octoverse 65lanta alpha.app"
)
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
for old in "${USER_LEGACY[@]}"; do
  [[ -e "$old" ]] || continue
  [[ -x "$LSREGISTER" ]] && "$LSREGISTER" -u "$old" >/dev/null 2>&1 || true
  /bin/rm -rf "$old"
done

install_direct() {
  for old in "/Applications/octoverse 65lanta.app" "/Applications/octoverse 65lanta alpha.app"; do
    [[ -e "$old" ]] || continue
    [[ -x "$LSREGISTER" ]] && "$LSREGISTER" -u "$old" >/dev/null 2>&1 || true
    /bin/rm -rf "$old"
  done
  /bin/rm -rf "$TARGET.new"
  /usr/bin/ditto --noextattr --noqtn "$SOURCE" "$TARGET.new"
  /bin/rm -rf "$TARGET"
  /bin/mv "$TARGET.new" "$TARGET"
  /bin/chmod 755 "$TARGET/Contents/MacOS/octoverse-launcher" "$TARGET/Contents/Resources/app/server.pl" "$TARGET/Contents/Resources/app/lifecycle.sh"
  /usr/bin/xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true
  /usr/bin/codesign --force --deep --sign - "$TARGET"
}
if [[ -w /Applications ]]; then
  install_direct || fail "Could not copy octoVerse into Applications."
else
  export OCTOVERSE_INSTALL_SOURCE="$SOURCE" OCTOVERSE_INSTALL_TARGET="$TARGET"
  /usr/bin/osascript <<'APPLESCRIPT' || fail "Administrator installation was cancelled or failed."
on run
  set sourcePath to system attribute "OCTOVERSE_INSTALL_SOURCE"
  set targetPath to system attribute "OCTOVERSE_INSTALL_TARGET"
  set tempPath to targetPath & ".new"
  set legacyOne to "/Applications/octoverse 65lanta.app"
  set legacyTwo to "/Applications/octoverse 65lanta alpha.app"
  set commandText to "/bin/rm -rf " & quoted form of tempPath & " " & quoted form of legacyOne & " " & quoted form of legacyTwo & " && /usr/bin/ditto --noextattr --noqtn " & quoted form of sourcePath & " " & quoted form of tempPath & " && /bin/rm -rf " & quoted form of targetPath & " && /bin/mv " & quoted form of tempPath & " " & quoted form of targetPath & " && /bin/chmod 755 " & quoted form of (targetPath & "/Contents/MacOS/octoverse-launcher") & " " & quoted form of (targetPath & "/Contents/Resources/app/server.pl") & " " & quoted form of (targetPath & "/Contents/Resources/app/lifecycle.sh") & " && /usr/bin/xattr -dr com.apple.quarantine " & quoted form of targetPath & " && /usr/bin/codesign --force --deep --sign - " & quoted form of targetPath
  do shell script commandText with administrator privileges
end run
APPLESCRIPT
fi

[[ -x "$TARGET/Contents/MacOS/octoverse-launcher" ]] || fail "The installed app failed its launcher check."
[[ -s "$TARGET/Contents/Resources/app/public/index.html" ]] || fail "The installed app failed its interface check."
[[ -s "$TARGET/Contents/Resources/app/server.pl" ]] || fail "The installed app failed its backend check."
/usr/bin/codesign --verify --deep --strict "$TARGET" || fail "The installed app failed its local signature check."
[[ -x "$LSREGISTER" ]] && "$LSREGISTER" -f "$TARGET" >/dev/null 2>&1 || true

# Use the visible octoverse-sync folder selected for offline metadata. Merge
# any older hidden folder, then add the supplied real seed only when a target
# database does not already exist.
PCLOUD_ROOT="$HOME/pCloud Drive/OCTOVERSE"
if [[ -s "$DATA_ROOT/settings.json" ]]; then
  CONFIGURED_ROOT="$(/usr/bin/perl -MJSON::PP -0777 -e 'my $d=eval{decode_json(<>)}||{}; print $d->{pcloudRootPath}//q{}' "$DATA_ROOT/settings.json" 2>/dev/null || true)"
  [[ -n "$CONFIGURED_ROOT" ]] && PCLOUD_ROOT="$CONFIGURED_ROOT"
fi
if [[ -d "$PCLOUD_ROOT" ]]; then
  SYNC_ROOT="$PCLOUD_ROOT/octoverse-sync"
  LEGACY_SYNC_ROOT="$PCLOUD_ROOT/.octoverse-sync"
  /bin/mkdir -p "$SYNC_ROOT"
  [[ -d "$LEGACY_SYNC_ROOT" ]] && /usr/bin/ditto "$LEGACY_SYNC_ROOT" "$SYNC_ROOT"
  for seed_name in people-v2.json producerverse-v2.json; do
    TARGET_ROWS=0
    if [[ -s "$SYNC_ROOT/$seed_name" ]]; then
      TARGET_ROWS="$(/usr/bin/perl -MJSON::PP -0777 -e 'my $d=eval{decode_json(<>)}||{}; print ref($d->{entities}) eq q{ARRAY} ? scalar(@{$d->{entities}}) : 0' "$SYNC_ROOT/$seed_name" 2>/dev/null || print 0)"
    fi
    if [[ "${TARGET_ROWS:-0}" -eq 0 && -s "$SEED_ROOT/$seed_name" ]]; then
      if [[ -s "$SYNC_ROOT/$seed_name" ]]; then
        /bin/mkdir -p "$SYNC_ROOT/Backups"
        /usr/bin/ditto "$SYNC_ROOT/$seed_name" "$SYNC_ROOT/Backups/$seed_name.preseed-2.1.0.json"
      fi
      /usr/bin/ditto "$SEED_ROOT/$seed_name" "$SYNC_ROOT/$seed_name"
      /bin/chmod 600 "$SYNC_ROOT/$seed_name" 2>/dev/null || true
      print "seeded $seed_name into $SYNC_ROOT"
    fi
  done
else
  print "NOTE — pCloud OCTOVERSE root is not mounted; metadata seed remains next to the installer."
fi
print "PASS — installed and locally signed $TARGET"
print "opening octoVerse…"
/usr/bin/open "$TARGET" || fail "Installed, but macOS could not open the app. Control-click octoVerse in Applications and choose Open."

# Verify the exact installed version, regardless of which safe private port was selected.
READY=0
for _ in {1..150}; do
  ACTIVE_PORT="$(/bin/cat "$DATA_ROOT/active-port" 2>/dev/null || true)"
  if [[ "$ACTIVE_PORT" =~ ^[0-9]+$ ]]; then
    HEALTH="$(/usr/bin/curl -fsS --max-time 1 "http://127.0.0.1:$ACTIVE_PORT/api/health" 2>/dev/null || true)"
    if [[ "$HEALTH" == *'"app":"octoVerse"'* && "$HEALTH" == *'"appVersion":"2.1.0"'* && "$HEALTH" == *'"isolatedFromOctobill":true'* ]]; then READY=1; break; fi
  fi
  /bin/sleep 0.1
done
[[ "$READY" == 1 ]] || fail "The app was installed, but its private API did not pass the launch check. Open Collect octoVerse Logs.command."
print "PASS — octoVerse 2.1.0 is live on private port $ACTIVE_PORT"
print "done — the versioned browser profile prevents older UI caches from being reused."
/bin/sleep 2
