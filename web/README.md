# octoVerse web — beats

Shared beat library for the GVNG, with tracked links for sending beats.

**Audio never lives here.** Every beat stays in its owner's Dropbox or pCloud.
octoVerse stores only the share link plus metadata (producer, BPM, key, tags,
notes), and records who opened, played and downloaded each link it sends.

## How it works

- **Add a beat:** paste the share link of one audio file (Dropbox "Copy link",
  or pCloud "Share → Get link"). The server checks that the link answers with
  audio, then saves it.
- **Send a beat:** pick a recipient and get a link like
  `https://verse.octogvng.com/b/<token>`, one per recipient. The recipient
  needs no account.
- **Tracking:** the public player streams the audio *through* the Worker, so
  the recipient never sees the cloud link, and every open, play, listen
  position, completion and download is recorded against that link.
- **Tags:** admins (emails in `ADMIN_EMAILS`) create, rename and delete tags
  from the **TAGS** panel, and can tick several beats to add or remove a tag on
  all of them at once. Everyone else can only put existing tags on beats.
- **Revoke:** a revoked link, or a removed beat, stops working immediately.
  Removing a beat never touches the file in the cloud.

Plays that happen directly in Dropbox/pCloud, outside an octoVerse link, are
not visible.

## Stack (Cloudflare free tier)

| Piece | Use |
|---|---|
| Workers | API, stream proxy, static files (`src/`, `public/`) |
| D1 | beats, links, listen events (`migrations/`) |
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
printf 'DEV_USER_EMAIL=you@example.com\nADMIN_EMAILS=you@example.com\n' > .dev.vars
npm run dev
```

`DEV_USER_EMAIL` logs you in automatically, but only on `localhost` and only
while `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` are empty.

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
5. Set `ADMIN_EMAILS` in `wrangler.jsonc` to the admins' emails.
6. Copy the team domain (`https://<team>.cloudflareaccess.com`) and the app's
   **Application Audience (AUD) tag** into `ACCESS_TEAM_DOMAIN` and
   `ACCESS_AUD` in `wrangler.jsonc`, then `npm run deploy` again.
