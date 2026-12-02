#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"
./scripts/build-browser-bundle.sh --check
./scripts/check-version-consistency.py
./tests/run-tests.sh

forbidden_files=$(find . -path './dist' -prune -o -type f \( -name '*.zip' -o -name '*.log' -o -name 'people-v2.json' -o -name 'producerverse-v2.json' \) -print)
if [ -n "$forbidden_files" ]; then
  printf '%s\n' 'FAIL repository contains private/runtime/release files:' >&2
  printf '%s\n' "$forbidden_files" >&2
  exit 1
fi

for f in app/server.pl app/lifecycle.sh tests/run-tests.sh macos/octoverse-launcher scripts/build-browser-bundle.sh scripts/build-macos-release.sh; do
  [ -x "$f" ] || { printf 'FAIL not executable: %s\n' "$f" >&2; exit 1; }
done

printf '%s\n' 'PASS repository handoff checks'
