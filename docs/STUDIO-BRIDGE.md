# Studio bridge — this Mac ⇄ verse.octogvng.com

octoVerse on the studio Mac stays the studio app. With the bridge on, it
also tells the GVNG's web octoVerse what happens in the studio:

| Here (studio Mac) | There (verse.octogvng.com) |
|---|---|
| Start a session, change the beat, confirm the key | STUDIO page: session, beat used / auditioned, key and who confirmed it, source readiness |
| Deliver bounces (MASTERS / MIXES / ROUGHS) | A new version of the song in MUSIC (song created if needed), a note in the GVNG chat, a draft notice for the artist that Antonio sends by hand |
| Preserve a beat into BEAT-LIBRARY | The beat in BEATS |
| — | Octo on the web can ask: storage, session, new wavs, bounces |

Audio never leaves pCloud: only **share links** and metadata travel. The
Mac only calls out over HTTPS; nothing on it is opened to the internet.
If the web is down, everything waits in a queue on this Mac and goes out
later, in order. The studio app never waits on the web.

## Set up (once)

1. Antonio sends you, privately, a **bridge client id** and **client
   secret** (a Cloudflare Access service token). Don't post them anywhere.
2. octoVerse → ⚙ path setup → **octoVerse web (GVNG)**:
   - tick *send this Mac's sessions, deliveries and preserved beats*,
   - give the studio a name (what the GVNG sees),
   - paste the client id and secret, **Save**, then **Test connection** →
     "connected ✓".
3. pCloud share links for deliveries and beats — pick one:
   - **octoVerse web makes them** (default, recommended): an admin connects
     pCloud once on verse.octogvng.com → STUDIO → PCLOUD (CONNECT PCLOUD,
     pCloud's own login page). This Mac then only sends the file's path
     inside pCloud Drive (e.g. `/MASTERS/Night Drive.wav`) and the site makes
     the share link. No pCloud token on this Mac or on any studio computer.
     If pCloud isn't connected on the site yet, items wait and retry; after
     a few tries they show under *Refused by the web* with **Retry**.
   - **this Mac makes them**: needs a pCloud token on this Mac, in the
     `PCLOUD_AUTH_TOKEN` environment variable the app already uses for
     pCloud API uploads (`PCLOUD_API_HOST=eapi.pcloud.com` for EU
     accounts). The token stays on this Mac; never send it to anyone.
   - **by hand**: after a delivery the card shows *Share link needed*. Make
     the share link in pCloud (right click → Share link), paste it, **Use link**.

The secret is saved in this Mac's octoVerse data folder
(`web-bridge.json`, readable only by you), is never shown again, and never
appears on a command line. **Forget key** removes it.

## What's in the card

- *connected · last contact …* — all good. *⚠ …* says what is wrong (wrong
  key, web unreachable…).
- **Share link needed** — deliveries / beats waiting for a link.
- **Refused by the web** — items the web said no to (e.g. a dead link):
  paste a new link or **Retry**.

## Details

- Code: `app/web-bridge.pl` (queue, worker, pCloud links, Octo answers),
  hooks in `app/server.pl`, card in `app/public/web-bridge.js`.
- The worker is a separate process (`octoverse-web-bridge`) that sends a
  heartbeat every 30 s and stops with the app.
- Web side contract: `web/BRIDGE.md` on the `feature/web-beats` branch.
- Environment overrides (tests, launch agents): `OCTOVERSE_WEB_URL`,
  `OCTOVERSE_BRIDGE_CLIENT_ID`, `OCTOVERSE_BRIDGE_CLIENT_SECRET`,
  `OCTOVERSE_BRIDGE_ENABLED`, `OCTOVERSE_BRIDGE_INTERVAL`,
  `OCTOVERSE_BRIDGE_DISABLE_WORKER`, `PCLOUD_DRIVE_ROOT`.
- From the settings card the web address can only be verse.octogvng.com
  (or localhost for testing): the key is sent there.
