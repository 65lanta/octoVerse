# Obi's first day

## Goal

Establish a trustworthy baseline before changing design or architecture.

## 1. Create the private repository

Follow the top-level `GITHUB-UPLOAD-INSTRUCTIONS.md`. Do not add private data or recovered release ZIPs to Git history.

## 2. Verify the source

```bash
./scripts/build-browser-bundle.sh --check
./tests/run-tests.sh
./scripts/verify-repo.sh
```

Expected result: all tests pass and the committed browser bundle matches generated source.

## 3. Read these files in order

1. `docs/HANDOFF-NOTES.md`
2. `docs/STATUS-HISTORY.md`
3. `docs/ARCHITECTURE.md`
4. `app/lifecycle.sh`
5. `tests/test-server.py`
6. `app/server.pl`
7. `app/public/session-domain.mjs`
8. `app/public/people-domain.mjs`
9. `app/public/app.js`
10. `app/public/contour-ui.js`

The lifecycle and test files explain the safety contract better than the visual code.

## 4. Launch the recovered candidate on the Mac Studio

Use the exact recovered 2.1.0 ZIP only from the private handoff. Before installing:

- quit octoVerse;
- leave Octobill installed/running as normal;
- confirm pCloud Drive is mounted;
- connect the `65scammed` SSD if testing session discovery;
- do not install Xcode, Node, npm, or Homebrew on the Studio.

Install, launch, and capture:

- installation terminal output;
- `~/Library/Logs/net.octolabs.octoverse65lanta/`;
- screenshot/video of MUSIC, BEATS, GVNG, People, session start, session end review;
- active port and `/api/health` identity;
- whether Chrome, Edge, installed PWA, or Safari was used.

If it fails, use `macos/Collect octoVerse Logs.command`.

## 5. Validate safety first

- Octobill still works.
- Nothing binds to or kills port 8080.
- Unknown listeners on candidate ports remain untouched.
- App binds to 127.0.0.1 only.
- Settings paths are correct for this Mac.
- No MacBook-specific path enters pCloud portable state.

## 6. Validate one real workflow

Use expendable/test media first:

1. place a beat in Downloads;
2. select it and preserve it;
3. map a test artist/session folder and exact PTX;
4. start session;
5. create/copy a bounce and wait for stable detection;
6. select only one bounce;
7. deliver and end;
8. confirm unselected drafts remain local;
9. confirm delivered file and song/version metadata in pCloud;
10. confirm organization defers while Pro Tools is active and succeeds only when safe.

## 7. Only then begin product work

Recommended first branch sequence:

- `chore/version-consistency-and-ci`
- `refactor/api-contract-tests`
- `feature/api-backed-library`
- `design/octolabs-system-integration`
- `spike/native-shell-options` (if still needed)

Do not combine the API-backed catalog rewrite, native shell, and visual redesign in one branch.

## 8. Questions to settle with the owner

- Is the repository private under Obi's organization or Octo Labs' organization?
- Who owns release signing/notarization credentials?
- Is browser app mode acceptable long-term, or is true native contour behavior required?
- Which live pCloud folder is the authoritative production root?
- What is the first real catalog source replacing demo tracks?
- Which GVNG communication backend should power chat/boop?
- Is the current BEATS/GVNG/MUSIC order final?
- Which exact fonts/assets from the Octo Labs codebase may be reused?

Until answered, preserve current invariants and avoid destructive migrations.
