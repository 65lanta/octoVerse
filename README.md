# octoVerse

Local-first macOS music/session workflow application for OctoGVNG / 65lanta.

> **Handoff status:** recovered from the 2.1.0 player-balance package on 30 November 2026. Automated source/API/domain/People/ProducerVerse tests pass. Native Mac Studio launch and end-to-end studio validation are still required. This is not a final production release.

## Start here

- [`docs/HANDOFF-NOTES.md`](docs/HANDOFF-NOTES.md) — complete product rules and decisions.
- [`docs/OBI-FIRST-DAY.md`](docs/OBI-FIRST-DAY.md) — recommended first working session.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — components, storage, APIs, and source-of-truth rules.
- [`docs/STATUS-HISTORY.md`](docs/STATUS-HISTORY.md) — current state, known gaps, and failed approaches.
- [`docs/DATA-HANDOFF.md`](docs/DATA-HANDOFF.md) — confidential-data transfer procedure.
- [`docs/RELEASE-CHECKLIST.md`](docs/RELEASE-CHECKLIST.md) — build and validation gates.

## Quick verification

Requirements for the full local test suite:

- Perl with core modules used by `app/server.pl`
- Python 3
- Node.js (optional in the installed app; required only to run JavaScript tests and syntax checks)

```bash
./scripts/build-browser-bundle.sh --check
./tests/run-tests.sh
./scripts/verify-repo.sh
```

The **installed Mac app does not require Node.js, npm, Homebrew, or Xcode**. It uses macOS system Perl and a browser app-mode host.

## Development model

- Edit `app/public/session-domain.mjs`, `app/public/people-domain.mjs`, and `app/public/app.js`.
- Regenerate `app/public/app.bundle.js` with `./scripts/build-browser-bundle.sh`.
- Do not hand-edit `app.bundle.js`; it is generated.
- Run the complete test suite before every commit.
- Use `./scripts/build-macos-release.sh` on macOS to stage an unsigned/ad-hoc-signed release.

## Safety invariants

1. Octobill owns port **8080**; octoVerse must never bind to, inspect, signal, stop, migrate, or rewrite it.
2. octoVerse prefers **8081**, with safe private fallbacks **18081**, **28081**, and **38081**.
3. Only a process that proves octoVerse identity and ownership may be stopped.
4. pCloud `OCTOVERSE` is canonical for OctoVerse music and shared metadata. Octobill stays independent on OneDrive.
5. Machine-local paths and active runtime state never enter shared portable metadata.
6. Pro Tools is observed conservatively; no plugin/tempo write is enabled without a confirmed official SDK bridge capability.
7. Canonical logo assets are pinned by SHA-256 tests and must not be traced, redrawn, or casually replaced.

## License

No project-wide open-source license was recovered. Keep the repository private and treat the code and brand assets as proprietary until the owner and Obi add an explicit license. The bundled OctoVarsity font is DejaVu Serif Condensed Bold and retains its included license.
