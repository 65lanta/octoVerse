#!/bin/sh
# octoVerse private-backend lifecycle helpers. No broad process matching or unrelated kills.

OCTO_BUNDLE_ID="net.octolabs.octoverse65lanta"
OCTO_PORT="${OCTOVERSE_PORT:-8081}"
OCTO_DATA_ROOT="${OCTO_DATA_ROOT:-$HOME/Library/Application Support/$OCTO_BUNDLE_ID}"
OCTO_LOCK_FILE="${OCTO_LOCK_FILE:-$OCTO_DATA_ROOT/backend-owner.lock}"
OCTO_HEALTH_URL="http://127.0.0.1:$OCTO_PORT/api/health"

octo_set_port() {
  case "${1:-}" in ''|*[!0-9]*) return 1;; esac
  [ "$1" -ge 1024 ] 2>/dev/null && [ "$1" -le 65535 ] 2>/dev/null || return 1
  [ "$1" -ne 8080 ] || return 1
  OCTO_PORT="$1"
  OCTO_HEALTH_URL="http://127.0.0.1:$OCTO_PORT/api/health"
  export OCTOVERSE_PORT="$OCTO_PORT"
}

_oct_cmd() {
  /bin/ps -ww -p "$1" -o command= 2>/dev/null || return 1
}
_oct_uid() {
  /bin/ps -p "$1" -o uid= 2>/dev/null | /usr/bin/tr -d ' ' || return 1
}
_oct_process_alive() {
  /bin/kill -0 "$1" 2>/dev/null || return 1
  state="$(/bin/ps -p "$1" -o state= 2>/dev/null | /usr/bin/tr -d ' ')"
  case "$state" in ''|Z*) return 1;; esac
  return 0
}
_oct_listener_pids() {
  lsof_bin="${OCTOVERSE_LSOF_OVERRIDE:-}"
  if [ -z "$lsof_bin" ]; then
    [ -x /usr/sbin/lsof ] && lsof_bin=/usr/sbin/lsof
    [ -z "$lsof_bin" ] && [ -x /usr/bin/lsof ] && lsof_bin=/usr/bin/lsof
  fi
  [ -n "$lsof_bin" ] && [ -x "$lsof_bin" ] || return 1
  "$lsof_bin" -nP -iTCP:"$OCTO_PORT" -sTCP:LISTEN -t 2>/dev/null | /usr/bin/awk '!seen[$1]++ {print $1}'
}
octo_port_is_listening() {
  [ -n "$(_oct_listener_pids 2>/dev/null || true)" ]
}
_oct_health() {
  /usr/bin/curl -fsS --max-time 2 "$OCTO_HEALTH_URL" 2>/dev/null
}
_oct_json_string() {
  # Bounded parser for our own flat health JSON string fields.
  printf '%s' "$1" | /usr/bin/sed -n 's/.*"'"$2"'":"\([^"]*\)".*/\1/p'
}
_oct_json_true() {
  printf '%s' "$1" | /usr/bin/grep -Fq '"'"$2"'":true'
}
_oct_lock_value() {
  [ -f "$OCTO_LOCK_FILE" ] || return 1
  /usr/bin/awk -F '\t' -v key="$1" '$1==key {print substr($0,index($0,"\t")+1); exit}' "$OCTO_LOCK_FILE"
}
_oct_is_exact_owned_process() {
  pid="$1"
  case "$pid" in ''|*[!0-9]*) return 1;; esac
  _oct_process_alive "$pid" || return 1
  [ "$(_oct_uid "$pid")" = "$(/usr/bin/id -u)" ] || return 1
  cmd="$(_oct_cmd "$pid")" || return 1
  case "$cmd" in
    *perl*server.pl*--data*net.octolabs.octoverse65lanta*) ;;
    *) return 1;;
  esac
  return 0
}
_oct_health_is_octoverse() {
  health="$1"
  [ "$(_oct_json_string "$health" app)" = "octoVerse" ] || return 1
  _oct_json_true "$health" isolatedFromOctobill || return 1
  printf '%s' "$health" | /usr/bin/grep -Fq "\"port\":$OCTO_PORT" || return 1
}
octo_owned_listener_pid() {
  health="$(_oct_health)" || return 1
  _oct_health_is_octoverse "$health" || return 1
  lock_pid="$(_oct_lock_value pid 2>/dev/null || true)"
  lock_token="$(_oct_lock_value token 2>/dev/null || true)"
  lock_bundle="$(_oct_lock_value bundle 2>/dev/null || true)"
  health_token="$(_oct_json_string "$health" instanceToken)"
  for pid in $(_oct_listener_pids); do
    _oct_is_exact_owned_process "$pid" || continue
    if [ -n "$lock_pid" ] && [ "$pid" = "$lock_pid" ] && [ -n "$lock_token" ] && [ "$lock_token" = "$health_token" ] && [ "$lock_bundle" = "$OCTO_BUNDLE_ID" ]; then
      printf '%s\n' "$pid"; return 0
    fi
    # Legacy 0.5–0.9 process: API identity plus strict process/data-root signature.
    printf '%s\n' "$pid"; return 0
  done
  return 1
}
octo_write_lock() {
  pid="$1" token="$2" version="$3" server_root="$4"
  mkdir -p "$OCTO_DATA_ROOT" || return 1
  tmp="$OCTO_LOCK_FILE.tmp.$$"
  umask 077
  {
    printf 'format\tOCTOVERSE_BACKEND_LOCK_V1\n'
    printf 'pid\t%s\n' "$pid"
    printf 'token\t%s\n' "$token"
    printf 'version\t%s\n' "$version"
    printf 'port\t%s\n' "$OCTO_PORT"
    printf 'bundle\t%s\n' "$OCTO_BUNDLE_ID"
    printf 'data_root\t%s\n' "$OCTO_DATA_ROOT"
    printf 'server_root\t%s\n' "$server_root"
    printf 'created_at\t%s\n' "$(/bin/date -u '+%Y-%m-%dT%H:%M:%SZ')"
  } >"$tmp" || return 1
  /bin/chmod 600 "$tmp" || return 1
  /bin/mv -f "$tmp" "$OCTO_LOCK_FILE"
}
octo_remove_lock_if_pid() {
  pid="$1"
  [ -f "$OCTO_LOCK_FILE" ] || return 0
  lock_pid="$(_oct_lock_value pid 2>/dev/null || true)"
  [ "$lock_pid" = "$pid" ] && /bin/rm -f "$OCTO_LOCK_FILE"
  return 0
}
octo_stop_verified_pid() {
  pid="$1"
  _oct_is_exact_owned_process "$pid" || return 1
  /bin/kill -TERM "$pid" 2>/dev/null || return 1
  i=0
  while [ "$i" -lt 50 ]; do
    _oct_process_alive "$pid" || { octo_remove_lock_if_pid "$pid"; return 0; }
    /bin/sleep 0.1
    i=$((i+1))
  done
  # Re-verify exact ownership immediately before force termination.
  _oct_is_exact_owned_process "$pid" || return 1
  /bin/kill -KILL "$pid" 2>/dev/null || return 1
  octo_remove_lock_if_pid "$pid"
  return 0
}
octo_health_version() {
  health="$(_oct_health)" || return 1
  _oct_health_is_octoverse "$health" || return 1
  _oct_json_string "$health" appVersion
}
octo_health_token() {
  health="$(_oct_health)" || return 1
  _oct_health_is_octoverse "$health" || return 1
  _oct_json_string "$health" instanceToken
}
