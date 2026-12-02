# octoVerse 2.1.0 — Universal Mac · canonical desktop surface

Git-ready source for the local-server/browser-app package used on MacBook and Mac Studio. The supplied transparent `octogvng-mark-white.png` is the complete visible app body—no SVG tracing or substitute contour is used. The arched OCTOGVNG and ATLANTA wordmarks are isolated from the supplied canonical reference and stay outside the body on the black desktop. BEATS, GVNG, MUSIC, the compact center display, player, and session toggle remain behaviorally connected.

## Storage boundaries

- **pCloud OCTOVERSE is canonical for OctoVerse**: music, preserved beats, delivered songs, portable library state, People, and ProducerVerse metadata.
- **Octobill remains independent on its existing OneDrive mapping.** This build does not move, reconnect, or write to Octobill data.
- Downloads and attached session SSDs remain machine-local intake/watch sources.
- Absolute local paths, ports, caches, active sessions, and playback shortcuts never enter portable data.

## Independent People database

`pCloud/OCTOVERSE/octoverse-sync/people-v2.json` uses `OCTOVERSE_PEOPLE_V2` and supports:

- stable UUID entity IDs;
- Artists, A&Rs, Engineers, Sync/Music Supervisors, and Labels;
- contact details and typed relationships;
- `createdAt`, `updatedAt`, `source`, `lastModifiedBy`, and active/archived status;
- `sourceReferences` retaining original Octobill collection/source IDs for future reconciliation.

The supplied Octobill backup is an initial one-way seed only. Billing-only fields, invoices, rates, banking data, services, receipts, and payment history are excluded. People added afterward in OctoVerse remain in OctoVerse. No live or two-way Octobill link is active.

## ProducerVerse

`pCloud/OCTOVERSE/octoverse-sync/producerverse-v2.json` remains separate from People but uses compatible UUID/entity conventions. XLSX, CSV, and JSON imports preserve incomplete rows and extra source columns. OctoGVNG and Producer Community remain distinct.

## Safety

People and ProducerVerse use temporary writes, atomic replacement, and versioned backups. Private JSON is not embedded in the app or demo build.

## Layout

- `app/server.pl` — private API, pCloud metadata/audio routing, machine-local path mappings
- `app/public/` — UI, People, ProducerVerse, global player, search, and domain modules
- `macos/` — launcher, bundle metadata, installer, and uninstaller
- `tests/` — storage, lifecycle, People/ProducerVerse schema, privacy, and JavaScript checks

## Test

```bash
./tests/run-tests.sh
```
