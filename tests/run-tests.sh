#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT=$(dirname "$HERE")
/usr/bin/perl -c "$ROOT/app/server.pl"
/usr/bin/perl -c "$ROOT/app/web-bridge.pl"
/bin/sh -n "$ROOT/app/lifecycle.sh"
if command -v node >/dev/null 2>&1; then
  node --check "$ROOT/app/public/app.bundle.js"
  node --check "$ROOT/app/public/app.js"
  node --check "$ROOT/app/public/web-bridge.js"
  node --check "$ROOT/app/public/domain.mjs"
  node --check "$ROOT/app/public/session-domain.mjs"
  node "$HERE/test-domain.mjs"
  node "$HERE/test-people-domain.mjs"
fi
python3 "$HERE/test-server.py"
python3 "$HERE/test-web-bridge.py"
printf '%s\n' 'PASS all available tests'
