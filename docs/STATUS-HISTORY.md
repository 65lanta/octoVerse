# Status, history, and known failures

## Current status: 2.1.0 handoff baseline

Verified in this handoff environment:

- exact recovered 2.1.0 ZIP SHA-256: `762ff6457dc0aa69c376caf9e9a09b03da407e92c6dd6cc4f001090d1f6283cb`;
- ZIP integrity passes;
- Perl syntax, shell syntax, JavaScript syntax, domain tests, People/ProducerVerse tests, server/API/CSP/path/port/lifecycle tests pass;
- test fixture identity was corrected from stale `2.0.0` to `2.1.0`, and the suite still passes;
- canonical logo/wordmark assets match their pinned hashes.

Still pending:

- native Applications launch on the Mac Studio;
- exact 2.1.0 installation, first-open, browser-host, and end-to-end studio workflow under real macOS permissions;
- owner approval of the 2.1 visual direction;
- replacement of demo catalog/static collaboration data with real sources.

## Build history

### 1.0 — failed AppleScript wrapper

- Produced `protocol does not exist (-2700)`.
- Do not reuse this wrapper.

### 1.1.x — native Swift/Cocoa/WebKit attempt

- First build used standalone Command Line Tools and failed with duplicate `SwiftBridging` modules and SDK/compiler mismatch.
- Full Xcode 15.4 was chosen because the MacBook was on macOS Sonoma 14.7.6 and must not be forced to upgrade.
- Xcode was a development-only requirement, never a desired end-user dependency.

### 1.2.0 — JXA/Cocoa/WebKit native host failure

- Installation and local signing completed.
- The host died before UI/API readiness with `startup failure: @[native code]` on repeated launches.
- Historical logs are retained in the private handoff.
- This host was removed. Do not revive the JXA bridge.

### 1.3.0 — browser app-mode host

- Replaced the crashing native host with dedicated Chrome app mode, Edge/Safari fallback.
- Removed Xcode/Node/Homebrew requirements from the receiving Mac.

### 1.7.4 — functional populated baseline

- Recovered as a reference archive with SHA-256 `77123afc0a0655d47f14ec498ef0b1b537da1cf92bf6590fd3c770234785ccc8`.
- This is the last pre-contour baseline referenced by later UI work.

### 1.8.0 — Winamp-style middle screen

- Added MUSIC/BEATS/GVNG switching and hardware-style session toggle.
- Provisional contour.

### 1.9.0 — contour-only surface

- Removed visible external rectangle and boxed modules.
- User rejected approximate/logo-damaging geometry.

### 2.0.0 — canonical logo surface

- Switched to the actual supplied logo/wordmark assets and pinned hashes.
- Leg order became BEATS / GVNG / MUSIC.
- User still disliked balance, font, and player controls.

### 2.1.0 — current player-balance test build

- Larger balanced leg labels using bundled collegiate/slab face.
- Pure silhouette previous/play/next controls.
- Download/Like/Add Note moved to the same player strip.
- Neutral gray library field and improved title/metadata contrast.
- Current handoff source.

## Known limitations and risks

### Functional gaps

- Hard-coded demo records, beats, labels, projects, destinations, online roster, and some recent-session UI.
- Like/note/order/category/credit state partly lives only in browser localStorage.
- GVNG chat/talkback is not networked.
- Octo assistant is not AI.
- Notification outbox is not delivered externally.
- No included Pro Tools SDK bridge; tempo writes disabled.
- No auth or remote multi-user sync.

### Packaging/release gaps

- Ad-hoc signing only; no Developer ID signing/notarization.
- No CI pipeline or Git history was recovered.
- No project-wide license was recovered.
- Installed app needs Chrome/Edge for dedicated app mode; Safari fallback is a browser tab/window.
- No true irregular/transparent native contour window.

### Data risks

- Private seed has real contacts/rights metadata; never publish it.
- The recovered release ZIP contains that seed.
- Current live Mac data was not available in this handoff session. Use the export script on the Mac Studio to capture it separately.
- pCloud portable state is last-writer-wins manual publish/pull; concurrent edits can overwrite.

### Code debt

- Repeated version literals.
- Dense monolithic Perl server.
- Large front-end controller with generated bundle workflow.
- Legacy CSS remains beneath later overrides.

## “Do not repeat” list

- Do not force a macOS upgrade on a production music machine.
- Do not install Xcode/Node/Homebrew on the Mac Studio just to run octoVerse.
- Do not kill a process merely because it owns a candidate port.
- Do not touch Octobill/8080.
- Do not auto-select an Apple Music identity; require user confirmation.
- Do not guess a PTX relationship or rename an active session.
- Do not overwrite one metadata source with another.
- Do not upload private seed/runtime data to a public repo.
- Do not redraw the canonical logo.
- Do not return to the broken AppleScript, Swift-toolchain bootstrap, or JXA native-host approaches without a new, tested architectural reason.
