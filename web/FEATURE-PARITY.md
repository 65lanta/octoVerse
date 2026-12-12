# octoVerse web — parity with the local 2.1.0 app

Every feature of 65's local app (`app/`), and where it stands on the web.
Audio stays in each member's pCloud/Dropbox: the web keeps links and metadata.

Legend: ✅ done · 🔨 phase to build · 🖥 needs the studio Mac (bridge)

Phase 4 web side is ready: `/api/bridge/*` (see `BRIDGE.md`), the STUDIO
page, Octo's studio questions and delivery notices. The 🖥 rows go live
when 65's local app sends to it.

## MUSIC (records / songs)

| Local feature | Web |
|---|---|
| Song library with artist, project, versions | ✅ |
| BPM, key, genre on songs | ✅ |
| Versions grouped by type (Main/Master, Mix, Rough…) with revisions | ✅ |
| Producer credits: main + additional, "use linked beat credits" | ✅ |
| Categories: classification (Melodic/Turnt), genre, mood, vibe; Octo auto-analysis + manual override | ✅ |
| Sidebar shortcuts: by project, artist, producer, classification show/exclude, mood, genre, vibe | ✅ |
| Sort by title, artist, project, producer, BPM, key, genre, version, updated | ✅ |
| Manual drag-to-reorder (shared order) | ✅ |
| Ranked search + "play me melodic records" discovery intent | ✅ |
| Add to project / tape (project browser grouped by artist) | ✅ |
| Share (title · artist · project · BPM · key) | ✅ |
| Start session from a song | 🖥 4 |

## BEATS

| Local feature | Web |
|---|---|
| Beat library: producer, BPM, key | ✅ |
| Target artist, mood, format, source, modified | ✅ |
| Beat credits (main + additional producers) | ✅ |
| Categories + auto-analysis, filters, sort, manual order, search | ✅ |
| Beat versions (Original / Alternate) | ✅ beat link = Original, + VERSION adds alternates with their own links and plays |
| Add to artist / project | ✅ |
| Downloads intake (newest 80 audio files) | 🖥 4 |
| Preserve beat into pCloud BEAT-LIBRARY + canonical index | 🖥 4 |

## Player

| Local feature | Web |
|---|---|
| Play / pause, seek | ✅ |
| Previous / next over the current list (queue) | ✅ |
| Download current track | ✅ |
| Like current track (local only before) | ✅ |
| Add note to current track (local only before) | ✅ |
| Configurable keyboard shortcuts (play, next, previous) | ✅ |

## Artists

| Local feature | Web |
|---|---|
| Artist list, "who's here?" picker | ✅ artists = PEOPLE with role artist, "for artist" shortcuts |
| Create artist with Apple Music search (confirmed, never auto-picked), Instagram, profile image | ✅ Apple Music search + confirm, Instagram · profile image needs a MusicKit key (later) |
| Artist projects / tapes | ✅ |

## PEOPLE / ProducerVerse

| Local feature | Web |
|---|---|
| Directory, 8 groups in fixed order, alphabetical, archived hidden | ✅ |
| Add / edit entry, producer group, parent company, contacts, notes | ✅ |
| Import People / ProducerVerse JSON | ✅ |
| Import ProducerVerse from XLSX / CSV (extra columns kept) | ✅ read in the browser, preview first, same stable ids as the local app; extra columns admin-only |
| One-way Octobill snapshot import (clients → labels, artists) | ✅ seed mode: adds new entries only, never overwrites; billing data never leaves the browser |
| Primary contact, typed relationships | ✅ signed to, managed by, published by, works at/with, produces for, member of, related to — shown both ways |
| Group visibility toggles with counts | ✅ |
| Versioned backups + restore | ✅ automatic before every import/restore + by hand, last 30 kept, download, restore (undoable), JSON export; plus D1 Time Travel |

## GVNG

| Local feature | Web |
|---|---|
| Chat (was not networked) | ✅ real, shared, live (WebSocket), history in D1, post a beat/song into chat |
| Audience: OctoGVNG only / everyone online | ✅ enforced on the server; guests (not in `GVNG_EMAILS`) only see “everyone” |
| Online roster (was static) | ✅ real presence, with what each person is playing |
| Boop / talkback (was UI only) | ✅ hold-to-talk voice, relayed live; music ducks while a boop plays. Every boop also leaves a voice note in the chat (kept 30 days); the sender picks how many times each person can play it (once / twice / forever, a live play counts). **IN SESSION** mutes incoming boops: they wait as voice notes (65, 2026-12-09) |
| Octo assistant commands (storage, session status, wav…) | ✅ what’s new, who’s online, not opened, who played X, most liked, play me melodic/turnt · storage/session/wav/bounces 🖥 4 |

## Studio sessions (local by nature)

| Local feature | Web |
|---|---|
| Start session: artist, song, beat, producer, engineer, BPM/key/scale provenance, session folder + .ptx | 🖥 4 (web keeps the session record) |
| Source readiness (32-bit float / 48 kHz…) | 🖥 4 |
| Bounce watching, end review, deliver to pCloud MASTERS/MIXES/ROUGHS | 🖥 4 → delivered bounces appear as MUSIC versions |
| Safe session folder/.ptx organization (lsof checks) | 🖥 4 |
| Key confirmation (producer / Octo / Mixed In Key / engineer) | 🖥 4 |
| Pro Tools bridge status, tempo write (disabled) | 🖥 4 |
| Session history with beats auditioned / used | ✅ STUDIO page (fed by the bridge) |
| Notification outbox on delivery | ✅ two steps (65, 2026-12-09): STUDIO → session → REVIEW & SEND prepares files + people (artist, producer, engineer from PEOPLE) + message; uncheck what shouldn't go, then CONFIRM makes each person's tracked links and opens each message in Mail / WhatsApp. Deliveries without a session stay in DELIVERY NOTICES |

## Settings / storage (local by nature)

| Local feature | Web |
|---|---|
| Path setup (intake, sessions root, pCloud root) | 🖥 stays local |
| pCloud capacity drawer | 🖥 stays local |
| Portable state publish / pull | ✅ replaced: the web database is the shared state |
| Installer, launcher, logs, lifecycle | 🖥 stays local |

## Login (65, 2026-12-09)

| Ask | Web |
|---|---|
| Safe in public studios if I forget to log out | ✅ after the email code octoVerse asks **Shared / studio** or **My computer**. Shared: signed out after 1 h idle (open page included), 12 h at most, and when the browser closes; the sign-out ends the Access login, so a new code is needed |
| Stay signed in on my own computer | ✅ My computer: 30 days (Access itself must allow that long, see README) |
| LOG OUT button | ✅ top right, on every screen |
| Device management (2026-12-12) | ✅ DEVICES (top right): where you're signed in (browser, OS, city, shared / my computer, last active). SIGN OUT a device remotely — it's refused on its next request and kicked off live GVNG at once — or SIGN OUT EVERYWHERE ELSE. Admins see and sign out everyone's devices |

## pCloud (2026-12-12)

| Ask | Web |
|---|---|
| Share links without a pCloud token on the Mac or studio computers | ✅ STUDIO → PCLOUD (admins): save the pCloud app's client id + secret (encrypted, never shown again), CONNECT PCLOUD (pCloud's own OAuth login, code flow, one-time state). The site makes share links from a file's pCloud path; the studio Mac's default link mode sends only that path. TEST LINK checks a path |
