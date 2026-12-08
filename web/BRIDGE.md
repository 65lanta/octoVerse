# Studio bridge — local app ⇄ verse.octogvng.com

The local octoVerse app on the studio Mac stays the studio app. It reports
to the web over HTTPS, **outbound only**: nothing on the Mac is opened to the
internet. Audio never leaves pCloud; only share links and metadata travel.

## Auth

The Mac uses a **Cloudflare Access service token** (client id + secret),
sent on every request:

```
CF-Access-Client-Id: <client id>
CF-Access-Client-Secret: <client secret>
```

- Access checks the token at the edge; the Worker checks the signed Access
  JWT again and only accepts client ids listed in the `BRIDGE_CLIENT_IDS`
  secret.
- The token only works on `/api/bridge/*`. It is never a member login, and a
  member login never works on `/api/bridge/*`.
- The secret lives only on the studio Mac (Keychain or the app's settings
  file, mode 0600). Never in the repo, chat, or mail.
- To cut the Mac off: revoke the token in Cloudflare Zero Trust, or remove
  its id from `BRIDGE_CLIENT_IDS`.

Setup (admin, once): Zero Trust → Access → Service Auth → create a service
token "octoVerse studio Mac"; add a **Service Auth** policy with that token
to the octoVerse application; `npx wrangler secret put BRIDGE_CLIENT_IDS`
with the token's client id.

Local development: `DEV_BRIDGE_KEY=…` in `.dev.vars`, sent as
`x-bridge-dev: …` to `http://localhost:8796` (localhost only).

## Endpoints

All bodies are JSON. Ids from the Mac (`externalId`) are 1–120 characters of
letters, digits and `. _ : -`; reusing one updates or is ignored, so every
call is safe to retry.

### `POST /api/bridge/heartbeat` — every 30 s

```json
{ "name": "65 studio", "appVersion": "2.2.0",
  "proTools": { "connected": true, "session": "Night Drive.ptx" },
  "storage": { "freeBytes": 812000000000, "totalBytes": 2000000000000 } }
```

Answer: `{ "ok": true, "serverTime": "…", "requests": [{ "id", "command", "askedAt" }] }`.
`requests` are Octo questions waiting for the Mac (`storage`, `session`,
`wav`, `bounces`). The site shows the Mac online for 2 minutes after a
heartbeat; questions expire after 10 minutes.

### `POST /api/bridge/requests/:id/answer`

```json
{ "answer": { "text": "pCloud: 812 GB free of 2 TB", "items": ["MASTERS 120 GB", "MIXES 64 GB"] } }
```

`text` up to 2000 characters, up to 30 `items` of 200. Only the member who
asked sees the answer. What to answer:

| command | answer with |
|---|---|
| `storage` | pCloud free / total, biggest folders |
| `session` | the open session: artist, song, beat, readiness, how long |
| `wav` | newest audio files in the intake folder (names, age) |
| `bounces` | bounces of the open session waiting for review / delivery |

### `PUT /api/bridge/sessions/:externalId` — on start, on change, on end

```json
{ "artist": "Raq Baby", "song": "Night Drive", "songId": "…optional web id…",
  "beat": "Hellcat", "beatId": "…optional…",
  "producer": "65lanta", "engineer": "Obi", "bpm": 142, "key": "F# min",
  "keySource": "producer | octo | mixed in key | engineer",
  "readiness": { "ready": false, "sampleRate": 44100, "bitDepth": 24, "issues": ["beat is 44.1 kHz"] },
  "beats": [{ "title": "Hellcat", "action": "used" }, { "title": "Ghost", "action": "auditioned" }],
  "status": "open | ended", "startedAt": "ISO", "endedAt": "ISO", "notes": "…" }
```

Send only what changed; `beats`, when sent, is the full list. The song and
beat are matched to the web library by id, else by title (+ artist).

### `POST /api/bridge/deliveries` — after delivering to MASTERS / MIXES / ROUGHS

```json
{ "externalId": "D-…", "sessionExternalId": "S-…", "kind": "master | mix | rough",
  "link": "https://u.pcloud.link/publink/show?code=…", "label": "Mix 3 (vox up)",
  "filename": "Night Drive MIX 3.wav", "notes": "…", "deliveredAt": "ISO" }
```

- `link`: a pCloud (or Dropbox) **share link** to the delivered file.
- The song comes from `songId`, else the session, else `song` + `artist`;
  if none exists it is created in MUSIC.
- Adds the file as a version of the song (kind master/mix/rough), marks the
  session delivered, posts "Delivered master: …" in the GVNG chat
  (OctoGVNG only), and puts a **draft** notice for the artist in STUDIO.
  Nothing is mailed: an admin reviews the text, makes the tracked link and
  sends it by hand.

### `POST /api/bridge/beats` — after preserving a beat into BEAT-LIBRARY

```json
{ "link": "https://u.pcloud.link/publink/show?code=…", "title": "Hellcat",
  "producer": "65lanta", "additionalProducers": [], "bpm": 150, "key": "A min",
  "targetArtist": "…", "notes": "…" }
```

Adds the beat to BEATS (added by "studio"); the same link twice is ignored.

## pCloud share links

Either:

1. **Automatic** — the app calls pCloud's `getfilepublink` with a pCloud
   token kept only on the studio Mac, or
2. **By hand** — 65 makes the share link in pCloud and pastes it when
   delivering.

## Errors

`400` bad input (message says what), `401` token missing / not allowed,
`404` unknown id, `409` conflict, `413` too large. Retry on network errors
and `5xx` with backoff; the same `externalId` never creates duplicates.
