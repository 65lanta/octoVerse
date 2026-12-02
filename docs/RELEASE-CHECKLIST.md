# Release checklist

## Version consistency

Update and verify every release literal:

- `macos/Info.plist` — short version and bundle version;
- `macos/octoverse-launcher` — `VERSION` and health checks/messages;
- `macos/Install octoVerse.command` — display, pre-seed backup suffix, health check, success text;
- `app/public/app.js` — ready handshake version;
- regenerated `app/public/app.bundle.js`;
- `app/public/service-worker.js` — cache/version label;
- `tests/test-server.py` — `VERSION`;
- release notes and README;
- CSS header comments if used for provenance.

Run `scripts/check-version-consistency.py`.

## Build

```bash
./scripts/build-browser-bundle.sh
./tests/run-tests.sh
./scripts/verify-repo.sh
./scripts/build-macos-release.sh
```

Build on macOS for a release that will be distributed. Linux CI may verify source/tests and stage files, but cannot complete the native Applications gate.

## Data/privacy

- Release uses empty/example seed unless the target is an explicitly authorized private machine.
- No live App Support files, logs, tokens, browser profiles, private contacts, or pCloud runtime state in the release.
- Search the staged tree for emails, tokens, `/Users/`, `/Volumes/`, and private keys.
- Confirm font and other third-party notices ship.

## Automated gates

- browser bundle matches source;
- Perl syntax;
- shell syntax;
- JavaScript syntax;
- session-domain tests;
- People/ProducerVerse tests;
- server/API/CSP/path/port/lifecycle tests;
- canonical logo hashes;
- package file hashes;
- ZIP integrity.

## macOS gates

- install from a fully extracted folder;
- app lands in `/Applications/octoVerse.app`;
- local ad-hoc or Developer ID signature verifies;
- backend health identifies exact version and isolation;
- dedicated window opens;
- pCloud/settings permissions behave;
- no Xcode/Node/Homebrew required on the receiving Mac;
- quit/relaunch reuses or replaces only the owned backend;
- occupied fallback port is skipped without killing its owner;
- Octobill/8080 is untouched;
- uninstall removes only octoVerse app/runtime items and preserves user/canonical data unless explicitly requested.

## Workflow gates

- beat intake and supported formats;
- canonical preservation and duplicate reuse;
- MUSIC/BEATS/GVNG leg switching;
- player previous/play/next/download/like/note;
- People/ProducerVerse read/write/backup/restore;
- start session with exact folder/PTX mapping;
- stable bounce detection;
- review + deliver selected only;
- end without delivery;
- safe organization defer/conflict/rollback paths;
- portable publish/pull excludes machine-local paths.

## Release outputs

- source commit/tag;
- sanitized release ZIP;
- SHA-256 file;
- release notes;
- validation record naming exact Mac model, macOS version, browser host, paths tested, and known limitations.

Do not call a build “final” until the exact archive passes the macOS launch and workflow gates.
