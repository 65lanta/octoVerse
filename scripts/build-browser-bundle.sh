#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PUBLIC="$ROOT/app/public"
OUT="$PUBLIC/app.bundle.js"
TMP=$(mktemp "${TMPDIR:-/tmp}/octoverse-bundle.XXXXXX")
trap 'rm -f "$TMP"' EXIT HUP INT TERM
{
  printf '%s\n' '/* generated from session-domain.mjs + people-domain.mjs + app.js; do not edit */'
  sed 's/^export //' "$PUBLIC/session-domain.mjs"
  printf '\n'
  sed 's/^export //' "$PUBLIC/people-domain.mjs"
  printf '\n'
  tail -n +3 "$PUBLIC/app.js"
} > "$TMP"
if [ "${1:-}" = "--check" ]; then
  if cmp -s "$TMP" "$OUT"; then
    printf '%s\n' 'PASS browser bundle matches source'
    exit 0
  fi
  printf '%s\n' 'FAIL app.bundle.js is stale; run ./scripts/build-browser-bundle.sh' >&2
  diff -u "$OUT" "$TMP" | sed -n '1,160p' >&2 || true
  exit 1
fi
mv "$TMP" "$OUT"
trap - EXIT HUP INT TERM
printf '%s\n' "WROTE $OUT"
