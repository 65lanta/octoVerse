# Architecture and data contract

## Runtime topology

```text
/Applications/octoVerse.app
  Contents/MacOS/octoverse-launcher
          |
          +-- verifies/reuses an owned backend only
          +-- starts /usr/bin/perl app/server.pl on 127.0.0.1
          +-- prefers 8081; fallbacks 18081/28081/38081
          +-- opens Chrome/Edge app mode; Safari fallback

Browser UI
  index.html + layered CSS + app.bundle.js + contour-ui.js
          |
          +-- same-origin JSON API
          +-- local audio streaming from approved roots
```

No Node runtime, database server, launch daemon, or login item is installed.

## Main components

| Path | Responsibility |
|---|---|
| `app/server.pl` | Static files, JSON API, path policy, pCloud/local storage, metadata, delivery, safe session organization. |
| `app/lifecycle.sh` | Exact process ownership, lock file, health identity, safe termination. |
| `app/public/index.html` | UI shell, forms, dialogs, leg controls, player. |
| `app/public/app.js` | Main UI/workflow controller and current demo catalog. |
| `app/public/session-domain.mjs` | Session creation, bounce metadata inference, source readiness, bounce stability. |
| `app/public/people-domain.mjs` | People/ProducerVerse schemas, stable IDs, imports, grouping. |
| `app/public/app.bundle.js` | Generated non-module bundle loaded by the page. |
| `app/public/contour-ui.js` | BEATS/GVNG/MUSIC leg switching and physical session-toggle adapter. |
| `macos/octoverse-launcher` | Mac process/bootstrap and browser-host selection. |
| `macos/Install octoVerse.command` | Installation, safe old-process cleanup, local ad-hoc signing, optional metadata seed. |
| `tests/` | Domain, schema/privacy, server/CSP/path/port/lifecycle tests. |

## Storage map

### Machine-local app support

Default root:

```text
~/Library/Application Support/net.octolabs.octoverse65lanta/
```

Current files can include:

- `settings.json`
- `song-objects.json`
- `notification-outbox.json`
- `tracked-sessions.json`
- `artists.json`
- `beat-metadata.json`
- `pro-tools-bridge-status.json` (external bridge heartbeat/status)
- `session-path-mappings.json`
- `backend-owner.lock`
- `active-port`
- browser app-mode profiles

The lock, active port, browser profiles, and active browser/localStorage state are runtime state, not shared data.

### Logs

```text
~/Library/Logs/net.octolabs.octoverse65lanta/
```

Includes `bootstrap.log`, `server.log`, `install.log`, and collected diagnostics.

### Canonical pCloud root

Default:

```text
~/pCloud Drive/OCTOVERSE/
```

Important layout:

```text
OCTOVERSE/
  BEAT-LIBRARY/<producer>/...
  CLIENTS/<client>/<artist>/ARTIST-CATALOG/<song>/
    MASTERS/
    MIXES/
    ROUGHS/
  octoverse-sync/
    canonical-beats.json
    library-state.json
    people-v2.json
    producerverse-v2.json
    Backups/
```

### Machine-local recording root

Historical default:

```text
/Volumes/65scammed/Artist and Lables
```

This may differ by Mac and is configured locally.

## API summary

### Health/configuration

- `GET /api/health`
- `GET /api/ready`
- `GET|POST /api/settings`
- `GET /api/workflow/paths`
- `GET /api/storage/health`
- `GET /api/pcloud/upload-config`

### Beat and artist workflows

- `GET /api/beats/intake`
- `GET /api/beats/canonical`
- `POST /api/beats/preserve`
- `GET /api/canonical/file?relative=...`
- `GET /api/artists`
- `POST /api/artists/create`
- `GET /api/artists/profile-image?id=...`
- `GET /api/apple-music/search?term=...`
- `POST /api/artists/open-profile`

### Session workflows

- `GET /api/sessions/discover?artist=...`
- `GET /api/session/workspace?artist=...`
- `GET /api/bounces?path=...`
- `POST /api/session/start`
- `POST /api/session/associate-beat`
- `POST /api/session/confirm-key`
- `POST /api/session/deliver`
- `POST /api/sessions/organize-today`
- `GET|POST /api/session/path-mappings`

### Shared metadata

- `GET /api/user-data/status`
- `GET|POST /api/user-data/people`
- `GET|POST /api/user-data/producerverse`
- `GET /api/user-data/backups?kind=...`
- `POST /api/user-data/restore`
- `GET|POST /api/sync/state`

### Pro Tools

- `GET /api/pro-tools/status`
- `POST /api/pro-tools/apply-tempo` — intentionally refuses writes today.

## HTTP/security properties

- Loopback server only.
- `Cache-Control: no-store`.
- `X-Content-Type-Options: nosniff`.
- CSP defaults to same-origin; no object embedding or framing.
- Static and audio paths reject traversal and are constrained to approved roots.
- No authentication exists because the server is loopback-only; do not expose it to LAN/Internet without a real auth/threat model.

## Browser bundle generation

`index.html` loads `app.bundle.js`, not ESM `app.js` directly. The exact recovered recipe is:

1. header comment;
2. `session-domain.mjs` with leading `export ` removed;
3. blank line;
4. `people-domain.mjs` with leading `export ` removed;
5. blank line;
6. `app.js` from line 3 onward (imports removed).

Use `scripts/build-browser-bundle.sh`; `--check` fails when the committed bundle is stale.

## Known architectural debt

- `server.pl` is minified/dense and mixes HTTP, domain logic, persistence, and OS integration.
- `app.js` combines demo data, view rendering, state, dialogs, workflow calls, and integration adapters.
- Version strings are repeated in several files.
- Browser `localStorage` holds meaningful user state without migration/version handling.
- Shared portable state has manual publish/pull and no conflict protocol.
- No typed API schema or generated client.

Refactor incrementally behind existing tests. The safety boundaries are more important than code style.
