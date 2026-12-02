#!/bin/zsh
set -euo pipefail
APP_ID="net.octolabs.octoverse65lanta"
DATA_ROOT="$HOME/Library/Application Support/$APP_ID"
LOCK_FILE="$DATA_ROOT/backend-owner.lock"
INSTALLED="/Applications/octoVerse.app"
LIFECYCLE="$INSTALLED/Contents/Resources/app/lifecycle.sh"
[[ -r "$LIFECYCLE" ]] || LIFECYCLE="${0:A:h}/octoVerse.app/Contents/Resources/app/lifecycle.sh"
if [[ -r "$LIFECYCLE" ]]; then
  export OCTOVERSE_PORT=8081 OCTO_DATA_ROOT="$DATA_ROOT" OCTO_LOCK_FILE="$LOCK_FILE"
  source "$LIFECYCLE"
  LOCK_PORT="$(/usr/bin/awk -F '\t' '$1=="port"{print $2;exit}' "$LOCK_FILE" 2>/dev/null || true)"
  typeset -a ports
  ports=(8081 18081 28081 38081)
  if [[ "$LOCK_PORT" =~ ^[0-9]+$ ]] && (( LOCK_PORT >= 1024 && LOCK_PORT <= 65535 && LOCK_PORT != 8080 )); then
    seen=0
    for existing in "${ports[@]}"; do [[ "$existing" == "$LOCK_PORT" ]] && seen=1; done
    (( seen )) || ports=("$LOCK_PORT" "${ports[@]}")
  fi
  for port in "${ports[@]}"; do
    octo_set_port "$port" || continue
    PID="$(octo_owned_listener_pid 2>/dev/null || true)"
    [[ -z "$PID" ]] || octo_stop_verified_pid "$PID" || true
  done
fi
/bin/rm -rf "/Applications/octoVerse.app" "/Applications/octoverse 65lanta.app" "/Applications/octoverse 65lanta alpha.app" 2>/dev/null || \
  /usr/bin/osascript -e 'do shell script "/bin/rm -rf '\''/Applications/octoVerse.app'\'' '\''/Applications/octoverse 65lanta.app'\'' '\''/Applications/octoverse 65lanta alpha.app'\''" with administrator privileges'
/bin/rm -rf "$HOME/Applications/octoVerse.app" "$HOME/Applications/octoverse 65lanta.app" "$HOME/Applications/octoverse 65lanta alpha.app"
/bin/rm -f "$LOCK_FILE" "$DATA_ROOT/server.pid" "$DATA_ROOT/active-port" "$DATA_ROOT"/window-ready* 2>/dev/null || true
print "octoVerse app and stale launch copies were removed. Sessions, pCloud files, Octobill, preferences and logs were left untouched."
read "?press Return to close…"
