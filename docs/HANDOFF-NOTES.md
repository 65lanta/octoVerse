# octoVerse handoff notes for Obi

Prepared 30 November 2026 for a developer who has no prior project background.

## 1. Product in plain English

octoVerse is intended to be the operating surface around 65lanta's music workflow:

- find and organize beats;
- browse songs/records and their versions;
- start and end studio sessions;
- watch selected Pro Tools session folders for completed bounces;
- preserve selected beats and deliver selected bounce versions into pCloud;
- maintain a music-network directory (People + ProducerVerse);
- keep canonical music/metadata portable while keeping each Mac's physical paths local;
- eventually provide GVNG chat/talkback and deeper Pro Tools integration.

It is not a billing app. **Octobill remains a separate product and must not be modified.**

## 2. Current implementation

Version 2.1.0 is a local web application inside a macOS `.app` wrapper:

- `app/server.pl` serves the UI and JSON API on `127.0.0.1`.
- `macos/octoverse-launcher` starts or safely reuses the owned backend.
- The launcher opens an installed Chrome PWA if present, otherwise a dedicated Chrome or Edge `--app` window, otherwise Safari.
- The UI is HTML/CSS/JavaScript. No Node.js runtime is required on the user's Mac.
- Persistent machine-local data is under `~/Library/Application Support/net.octolabs.octoverse65lanta/`.
- Logs are under `~/Library/Logs/net.octolabs.octoverse65lanta/`.

This is **not yet a true native transparent/irregularly shaped window**. The design creates the contour effect within a browser window.

## 3. Non-negotiable product and safety rules

### Octobill isolation

- Port `8080` is reserved for Octobill.
- octoVerse refuses to bind to `8080`.
- octoVerse must not inspect, signal, stop, migrate, reconnect, or rewrite Octobill.
- Octobill keeps its existing OneDrive data mapping.
- Octobill data can be imported only as an explicit **one-way snapshot** for People; no live/two-way link exists.

### Network/process isolation

- Bind loopback only (`127.0.0.1`), never a LAN/public interface by default.
- Prefer port `8081`; safe fallbacks are `18081`, `28081`, and `38081`.
- If a candidate port belongs to an unknown process, leave it untouched and try the next port.
- Stop a backend only when health identity, bundle ID, instance token/lock, user ID, command signature, and listening PID prove exact octoVerse ownership.
- Do not add broad `pkill`, `killall`, process-name matching, or port-killing shortcuts.

### Storage boundary

- pCloud `OCTOVERSE` is canonical for OctoVerse music, preserved beats, delivered songs, portable library state, People, and ProducerVerse.
- `~/Downloads` is a machine-local beat intake source.
- `/Volumes/65scammed/Artist and Lables` is the historical default for machine-local recording sessions. Preserve the exact misspelling in defaults/migrations unless a user changes it through settings.
- Absolute local paths, active sessions, ports, locks, caches, and playback shortcuts stay local and must not be written into portable pCloud metadata.
- File serving and mutation are restricted to configured Downloads, session-root, and pCloud-root subtrees.
- Never accept traversal paths or an arbitrary filesystem path from the browser.

### Pro Tools and metadata safety

- Starting a session does not open, edit, or close Pro Tools.
- Recording status is red only when a fresh, connected official bridge reports recording. Do not infer recording from UI colors, process presence, or screen scraping.
- Tempo write currently returns a deliberate `409` and must stay disabled until an official Avid SDK bridge confirms capability and the exact installed version is supported.
- Producer-entered metadata, Octo analysis, Mixed In Key results, and the engineer's final confirmation are separate provenance records. One must never silently overwrite another.
- A key disagreement must be displayed and resolved deliberately.

### Privacy/data integrity

- Shared People/ProducerVerse JSON rejects machine-specific absolute paths.
- Saves use a temporary file + atomic rename, mode `0600`, and versioned backups (latest 20 retained).
- Unreadable metadata must prompt recovery from backup; do not replace it with blank data.
- No credentials or pCloud tokens are stored in this repository or the JSON seed.

## 4. Agreed visual and interaction direction

### Canonical shape and brand

- The supplied canonical `octogvng-mark-white.png` is the body. Do not trace, simplify, redraw, morph, or “improve” the logo.
- The arched **OCTOGVNG** wordmark sits above the body and **ATLANTA** below it, visually outside the contour and nearly embedded into the desktop.
- Everything functional should read as living inside the contour. No conventional outside dashboard surface or random boxes.
- Preserve the canonical asset hashes unless the owner supplies an explicit replacement.

### Product family

The primary family reference is `https://octo-labs.net/`, especially LOCKDIN and Master Connect:

- dark, restrained, technical;
- audio hardware/plugin feel, not neon gamer styling;
- terse language such as `PLAY`, `LOCK IN`, `RUN IT BACK`, `TAKES`;
- framed states, percentages, deliberate controls, minimal explanatory text in the working surface.

Borrow Obi's design system (tokens, type, spacing, controls, motion, reusable components) rather than copying unrelated product logic or connecting databases.

### Three areas

Current agreed leg order is:

1. **BEATS** — left — find/stack/intake.
2. **GVNG** — center — chat/boop.
3. **MUSIC** — right — play/build/catalog.

MUSIC is the default. Selecting a leg changes the shared middle working area:

- BEATS → beat intake/library;
- MUSIC → record/song library;
- GVNG → chat/activity surface.

The center should feel like a dense Winamp-style library, not a typical card dashboard.

### Session control and player

- Start/End is one physical up/down toggle inspired by a Hazelrigg compressor: up starts, down opens review/end.
- BEATS/GVNG/MUSIC labels should be large, balanced, and use a collegiate/slab face related to the OCTOGVNG wordmark.
- Previous, play/pause, and next are the silhouettes themselves — no circles or button containers.
- Download, Like, and Add Note live on the same player line.
- Library working surface is neutral/dark gray with clearly readable titles and metadata.

### Approval status

2.1.0 is a **test direction**, not final visual approval. The user rejected earlier rectangular, boxed, approximate-contour, and poorly balanced passes. The next visual work should start from the current canonical assets plus Obi's actual Octo Labs design system, then validate live on the Mac Studio rather than producing many blind screenshots.

## 5. Core workflow logic

### Beat intake and canonical preservation

- Scan the configured beat-intake folder for WAV/WAVE/MP3/M4A/AIF/AIFF/FLAC.
- Show up to 80 newest items.
- Local intake is temporary. A beat becomes canonical only after explicit selection into a project/session workflow.
- Canonical storage path: `pCloud/OCTOVERSE/BEAT-LIBRARY/<producer>/`.
- Canonical index: `pCloud/OCTOVERSE/octoverse-sync/canonical-beats.json` using `OCTOVERSE_CANONICAL_BEATS_V1`.
- Reuse an existing canonical record when original filename + size + producer match and the referenced file still exists.
- Preserve provenance and categories; do not convert or alter audio.

### Starting a session

Required: artist, engineer, producer. Song falls back to `Untitled — <beat/session>`.

The session captures:

- canonical record/session IDs;
- artist/project/song/producer/engineer;
- beat and exact beat path/relationship;
- producer and Octo BPM/key/scale provenance;
- optional exact session folder and exact `.ptx` file;
- local start timestamp and event trail.

If a folder/PTX relationship is supplied, both are required; the PTX must exist, end in `.ptx`, and be directly inside the selected session folder.

Local path mapping uses `OCTOVERSE_LOCAL_PATH_MAPPINGS_V1` keyed by canonical session ID. This is how different Macs can point at different physical folders for the same canonical session.

### Source readiness

- WAV 32-bit float / 48 kHz → session ready.
- Other WAV → usable, preferred source noted.
- MP3/M4A/AAC/unknown → okay for listening but request WAV when recording begins.
- Never block the creative session solely because the source is compressed.

### Bounce detection

- Watch the selected session's `Bounced Files` folder if present; otherwise the selected folder.
- Poll every 3 seconds.
- Emit a bounce only after unchanged size in two consecutive observations.
- Only files modified after the session start (with a 5-second tolerance) count automatically.
- Infer `Master`, `Mix N`, `Rough`, or `Bounce` from the filename; treat all as local drafts until explicitly selected.

### Ending and delivery

- The End toggle opens review; it does not instantly distribute files.
- Only checked bounces leave the Mac.
- Unchecked drafts remain local and undistributed.
- Delivery groups files under canonical song folders:
  - label containing `master` → `MASTERS`;
  - label containing `rough` or generic `bounce` → `ROUGHS`;
  - otherwise → `MIXES`.
- Duplicate delivery detection uses source path + source modified time.
- Record the version, current version, distribution recipients, and a queued notification-outbox record.
- Current notification behavior is data only; no real external notification transport exists yet.

### Safe session organization

After delivery, today's tracked session folders may be renamed only when:

- the exact tracked folder and exact PTX still exist;
- the PTX is directly inside that folder;
- `lsof` confirms Pro Tools does not have files open there;
- the PTX has not changed in the last 15 seconds;
- the target folder/PTX name does not conflict.

Target name: `<Artist> - <Song> - 65 - <Producer>` for both folder and `.ptx`.

Never guess a PTX filename. On folder rename failure, attempt to roll back the PTX rename. Conflicts or uncertain activity produce a deferred/failure result, never a destructive overwrite.

## 6. People and ProducerVerse rules

### People

- Format: `OCTOVERSE_PEOPLE_V2`, schema version 2.
- Stable UUID IDs; active/archived status; timestamps; source; last editor.
- Roles include Artists, A&Rs, Engineers, Sync, Music Supervisors, and Labels.
- Typed relationships connect people/organizations.
- `sourceReferences` retain original Octobill collection/source IDs.
- Octobill import is one-way and imports only clients/labels and artists. Billing fields, invoices, rates, banking, services, receipts, payment history, and unrelated business collections are excluded.

### ProducerVerse

- Format: `OCTOVERSE_PRODUCERVERSE_V2`, schema version 2.
- Separate file from People but compatible UUID/entity conventions.
- XLSX, CSV, and JSON import supported in the browser.
- Preserve extra source columns and incomplete records.
- OctoGVNG producers and the broader Community/ProducerVerse remain distinct groups.

### Directory order

1. OctoGVNG
2. A&Rs
3. Artists
4. ProducerVerse
5. Labels
6. Engineers
7. Sync
8. Music supervisors

Entries are alphabetical inside each group; archived entities are hidden from the active directory.

## 7. Portable vs machine-local state

Portable `OCTOVERSE_PORTABLE_STATE_V1` currently includes:

- producer-credit overrides;
- category overrides;
- project assignments;
- canonical sessions;
- manual library and beat order.

It deliberately excludes:

- absolute paths and local session mappings;
- active session state;
- ports/locks/PIDs/cache;
- browser profiles;
- playback shortcuts.

Portable state is manual pull/publish today. There is no multi-writer conflict resolution.

## 8. What is real vs still demo/stub

Implemented and tested:

- local API identity, CSP, path restrictions, port/process isolation;
- Downloads intake and canonical beat preservation;
- session creation, path mapping, metadata provenance, bounce detection/review;
- pCloud delivery and local data models;
- People/ProducerVerse imports, atomic saves, backups, restore;
- browser UI switching and global player controls;
- ad-hoc Mac packaging and diagnostics.

Still demo/partial:

- the main record/song library is seeded by hard-coded demo tracks in `app.js` rather than a complete canonical catalog query;
- the sidebar labels/artists/projects and project destinations are also mostly demo data;
- Like and Add Note are browser `localStorage`, not shared canonical objects;
- GVNG online roster is static; Boop only changes local UI state and records no voice transport;
- Octo “assistant” is a small local keyword router, not an AI service;
- notification records are queued locally, not actually sent;
- the Pro Tools bridge producer is not included; tempo write is intentionally disabled;
- Mixed In Key values depend on a fresh external bridge-status file;
- standalone/PWA install button is disabled;
- no user authentication, authorization server, remote collaboration, or conflict-safe multi-user sync;
- native transparent/irregular app window is not implemented;
- installer is ad-hoc signed, not Developer ID signed/notarized.

## 9. Source-of-truth rules

- Edit `session-domain.mjs`, `people-domain.mjs`, and `app.js`.
- `app.bundle.js` is generated by concatenating those sources after removing ESM exports/imports. Never edit it by hand.
- Run `scripts/build-browser-bundle.sh` after JS changes.
- CSS layers load in this order: `styles.css` → `visual-flat.css` → `octoverse-contour.css` → `octoverse-contour-surface.css`. Later files override earlier legacy styles.
- Canonical images are hash-pinned by `tests/test-server.py`.
- `server.pl` is currently a dense monolith. Refactor behind tests before adding major integrations.

## 10. First priorities for Obi

1. Run and understand the existing tests; do not redesign before confirming baseline behavior.
2. Launch 2.1.0 on the Mac Studio and collect logs/screens/video.
3. Replace demo catalog/sidebar data with API-backed canonical data without breaking the workflow.
4. Integrate the Octo Labs design tokens/components while preserving the exact logo and interaction rules.
5. Decide whether to keep browser app mode or build a real native shell; do not revive JXA/Cocoa/WebKit.
6. Add automated version consistency checks and a proper release/build pipeline.
7. Add auth/collaboration only after the local-first data contract is stable.
