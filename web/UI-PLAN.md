# octoVerse web — new UI (inspired by [untitled], branded OCTOGVNG)

Status: phase 1 built 2026-12-14 (local, not live yet — waiting for Antonio / 65 OK).

## What we take from [untitled]

From its site (the app itself needs an account; 65 has one):

- **Calm, dark, image-first.** Projects are big square covers in a grid, not
  rows of text. Few words, lots of space, rounded cards, pill buttons.
- **A player that is always there**, at the bottom: cover, title, waveform
  you can click to seek, prev / play / next.
- **Projects and folders** you arrange yourself.
- **Share a link and see who listens**, notified when someone plays it.
- **Versions**: replace a track's audio, keep the history.
- **Desktop drag and drop** of files and folders.
- **Pitch & speed**, **loop a section**, trim.
- **Password on links.**
- **Snippets to Instagram Stories** with visualizers.
- Offline mode, voice-idea recording (phone app features).

## What we do NOT copy

- Name, logo, the brackets `[ ]` style, the CD artwork, their copy/slogans,
  their exact screens. octoVerse stays octoVerse.
- **Upload of audio to the web.** Beats stay where they are (pCloud / the
  Mac). The web keeps links and metadata only. So "drag and drop" here means
  dropping a pCloud link or a file *name* to create the entry, and versions
  point at new pCloud files — no audio stored on our server.

## OCTOGVNG brand

- Colours: near-black background we already use, white text, one accent
  (to choose with Antonio — e.g. the GVNG green we use for "heard").
- Type: **OctoVarsity** for titles and section headers (big), Montserrat for
  everything else. No monospace in the main UI (keep it only for numbers like
  BPM / key).
- Logo: OCTOGVNG mark top-left; the arched wordmark on the sign-in and empty
  screens.
- Covers: if a project has no artwork, a generated OCTOGVNG cover (mark on a
  colour from the project name), so the grid never looks empty.

## Screen by screen

| Screen | Today | New |
|---|---|---|
| Top bar | text tabs + search + buttons | logo, 4 sections as quiet tabs (HOME, BEATS, GVNG, STUDIO; MUSIC and PEOPLE inside), round search, avatar menu (name, DEVICES, LOG OUT) |
| Home (new) | — | "Recently played", "New from the GVNG", "Sent & heard this week" as cover rows |
| BEATS | table with filter sidebar | grid of covers by project / producer / artist; open one → page with track list, versions, links, who listened. Table view stays as a toggle for power use |
| Beat page | side panel | big cover, title in OctoVarsity, BPM · key · producer, version history (tap to play any), share button, listens timeline |
| Player | thin bar | taller bar with cover, **waveform** seek, speed/pitch, loop A–B, queue |
| Share | send form | "Share" sheet: copy link, optional password, expiry, then "heard by…" with notifications |
| GVNG | chat + roster | same features, restyled as cards; boops look like voice bubbles with a waveform |
| STUDIO | cards | sessions as cards with the artist cover; REVIEW & SEND unchanged inside |
| Sign-in / empty states | plain | arched wordmark, one line, one button |

## New functions (in order of value)

1. Waveform player + seek (computed in the browser from the pCloud stream,
   cached as a small JSON per version — no audio stored).
2. Project covers (upload an image — images are fine to store) + generated
   covers.
3. Share links with password and expiry; "someone is listening" toast.
4. Speed / pitch and loop A–B in the player.
5. Home screen.
6. Story snippet: export a 15–30 s vertical video/image with the OCTOGVNG
   visualizer (later).

## Phases

1. **Look** — new top bar, colours, type, covers grid for BEATS, new player
   bar (no waveform yet). Everything works as today.
2. **Beat page + waveform + versions view.**
3. **Share sheet** (password, expiry, listening notifications) + Home.
4. **Player tools** (speed/pitch, loop) + GVNG/STUDIO restyle.
5. Story snippets.

Each phase: built, tested, previewed locally with screenshots for Antonio and
65 before it goes live.
