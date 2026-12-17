# octoVerse web

The GVNG's shared octoVerse in the browser:

- **BEATS:** the shared beat library. A beat's own link is its Original;
  alternate bounces (Alt 1, Alt 2…) are added as extra links, each with its
  own sends and plays.
- **MUSIC:** songs and their versions (demo, rough, mixes, master…), each
  version linked to the beat it was made on, with likes and comments
  (optionally pinned to a version and a time in the track).
- **STUDIO:** what the studio Mac reports through the bridge (`BRIDGE.md`):
  sessions, beats auditioned / used, deliveries (which land in MUSIC as
  versions), Octo's studio questions, and delivery notices to send by hand.
- **PEOPLE:** the shared directory (OctoGVNG, A&Rs, artists, ProducerVerse,
  labels, engineers, sync, music supervisors), used as the recipient picker
  when sending.

Beats, their alternates and song versions can all be sent as tracked links.

**Audio never lives here.** Every file stays in its owner's Dropbox or pCloud.
octoVerse stores only the share link plus metadata, and records who opened,
played and downloaded each link it sends.

## How it works

- **Add a beat:** paste the share link of one audio file (Dropbox "Copy link",
  or pCloud "Share → Get link"). The server checks that the link answers with
  audio, then saves it.
- **Import many beats (BEATS → IMPORT):** paste Dropbox / pCloud links, one
  per line — single files or whole folders — and/or drop audio files and
  folders from the computer (Finder, iCloud Drive, Dropbox folder…). pCloud
  folder links are read with pCloud's public API; a Dropbox folder is copied
  and unpacked into pCloud by pCloud itself; files from the computer are
  streamed through the Worker straight into pCloud (≤ 100 MB each). Both land
  in `OCTOVERSE/BEAT-LIBRARY/<producer>/` and need pCloud connected (STUDIO →
  PCLOUD). BPM and key are read from file names and can be edited before
  importing; every beat is then added like a normal ADD BEAT.
- **Send a beat:** pick a recipient and get a link like
  `https://verse.octogvng.com/b/<token>`, one per recipient. The recipient
  needs no account.
- **Tracking:** the public player streams the audio *through* the Worker, so
  the recipient never sees the cloud link, and every open, play, listen
  position, completion and download is recorded against that link.
- **Tags:** admins (emails in `ADMIN_EMAILS`) create, rename and delete tags
  from the **TAGS** panel, and can tick several beats to add or remove a tag on
  all of them at once. Everyone else can only put existing tags on beats.
- **Revoke:** a revoked link, or a removed beat, song or version, stops
  working immediately. Removing never touches the file in the cloud.
- **Songs:** add a song with or without a first version, then **+ VERSION**
  for every new mix. Each version has its own SEND box and link stats.
- **People:** members add and edit people (with a primary contact) and link
  them (signed to, managed by, published by…); admins remove them and can
  **IMPORT** the ProducerVerse sheet (.xlsx / .csv, read in the browser), the
  `OCTOVERSE_PEOPLE_V2` / `OCTOVERSE_PRODUCERVERSE_V2` JSON exported by the
  local app (re-importing updates by id), or an Octobill client/artist backup
  (one-way seed: only names, address and contact are read, existing entries
  are never overwritten). **BACKUPS** keeps the last 30 full copies of PEOPLE
  (one is taken before every import and restore), with download, restore and
  JSON export. Members see names,
  roles, emails and phones; the rest of an imported record (legal name, PRO,
  IPI, publisher…) is returned to admins only. Typing a PEOPLE name in a SEND
  box links the send to that person, and their page lists everything sent to
  them and whether they listened.

- **GVNG:** live chat, who's online (and what they're playing), **boop**
  (hold to talk: voice relayed live to whoever is online, never stored) and
  the **Octo** terminal ("what's new", "not opened", "who played X", "play me
  melodic beats"). Messages go to *OctoGVNG only* or *everyone online*. Emails
  in `GVNG_EMAILS` (plus admins) are OctoGVNG; anyone else Access lets in is a
  guest who only sees and posts to *everyone online*. With `GVNG_EMAILS`
  empty, every signed-in member is OctoGVNG. Click your name (top right) to
  change how the GVNG sees you.

Plays that happen directly in Dropbox/pCloud, outside an octoVerse link, are
not visible.

## Stack (Cloudflare free tier)

| Piece | Use |
|---|---|
| Workers | API, stream proxy, static files (`src/`, `public/`) |
| D1 | beats, beat versions, songs, versions, people, links, listen events, likes, comments, GVNG messages (`migrations/`) |
| Durable Objects | one `GvngRoom` (SQLite class, free plan): GVNG WebSockets, presence, boop relay (`src/gvng-room.js`) |
| Access | GVNG login with an emailed one-time code |

Security notes:

- The Worker fetches only Dropbox and pCloud hosts (`src/sources.js`), so the
  stream proxy cannot be used to reach arbitrary URLs.
- Member routes verify the Cloudflare Access JWT in the Worker itself
  (`src/auth.js`). If Access is not configured, member routes answer 401:
  they fail closed.
- Public routes are only `/b/<token>`, `/p/*` (player files) and
  `/api/public/*`.
- No cloud credentials are stored anywhere: only share links.

## Local development

```bash
cd web
npm install
npm run db:migrate:local
printf 'DEV_USER_EMAIL=you@example.com\nADMIN_EMAILS=you@example.com\nACCESS_TEAM_DOMAIN=\nACCESS_AUD=\n' > .dev.vars
npm run dev
```

`DEV_USER_EMAIL` logs you in automatically, but only on `localhost` and only
while `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` are empty (the empty values in
`.dev.vars` override the production ones in `wrangler.jsonc`).

Tests (Node 22+, uses the built-in `node:sqlite`):

```bash
npm test
```

## Deploy

1. `npx wrangler d1 create octoverse` and put the returned `database_id` in
   `wrangler.jsonc`.
2. `npm run db:migrate:remote`
3. `npm run deploy`
4. In Cloudflare Zero Trust → Access → Applications, add a self-hosted app for
   the hostname with an **Allow** policy listing the GVNG emails (login method:
   one-time PIN), and a **Bypass** policy (or separate app) for the paths
   `/b/*`, `/p/*` and `/api/public/*`.
5. Set the admins' emails as a secret (kept out of the public repo): `npx wrangler secret put ADMIN_EMAILS` (comma-separated).
6. Set the device-session key (random, never shared): `openssl rand -hex 32 | npx wrangler secret put SESSION_KEY`. Without it every member page fails closed. For "My computer" to really last 30 days, the Access application session duration and the global session duration must both be 1 month (keep the app's ≥ the global one, so Access never silently re-issues a login on a shared computer).
7. pCloud (optional, for share links made by the site): in pCloud → My Apps set the Redirect URI to `https://verse.octogvng.com/api/pcloud/callback`, implicit grant off, access to all files. Then STUDIO → PCLOUD: paste client id + secret, CONNECT PCLOUD. Secret and token are encrypted with a key derived from `SESSION_KEY` (changing that key means connecting pCloud again).
6. Copy the team domain (`https://<team>.cloudflareaccess.com`) and the app's
   **Application Audience (AUD) tag** into `ACCESS_TEAM_DOMAIN` and
   `ACCESS_AUD` in `wrangler.jsonc`, then `npm run deploy` again.
