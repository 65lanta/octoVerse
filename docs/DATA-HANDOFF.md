# Private data handoff

## Important distinction

The GitHub repository contains code, tests, examples, and design references. Real operational data is separate and confidential.

The supplied private seed contains:

- `people-v2.json`: 21 entities, format `OCTOVERSE_PEOPLE_V2`, schema version 2;
- `producerverse-v2.json`: 100 entities, format `OCTOVERSE_PRODUCERVERSE_V2`, schema version 2.

ProducerVerse can contain emails, phone numbers, addresses, PRO/IPI/publisher information, and extra source columns. People can contain contacts and relationship/source references.

## Never put these in a public repository

- real `people-v2.json`;
- real `producerverse-v2.json`;
- `library-state.json` from pCloud;
- Mac App Support exports;
- diagnostic logs from real machines;
- the recovered 2.1.0 release ZIP, because it contains the private seed;
- pCloud tokens, API tokens, Apple Music developer tokens, credentials, or signing identities.

## Recommended transfer

1. Create a **private** GitHub repository for code only.
2. Run `scripts/Export octoVerse Handoff Data.command` on the Mac Studio after quitting octoVerse.
3. Verify the export ZIP and its SHA-256 file on the Desktop.
4. Upload the private-data ZIP to a restricted OneDrive/pCloud folder shared only with Obi.
5. Send the checksum over a different channel if possible.
6. Obi verifies the checksum before opening the data.
7. Do not commit the export. The repo `.gitignore` blocks common private/runtime paths, but human review is still required.

## What the export script captures

From machine-local App Support, when present:

- settings;
- song objects and local notification outbox;
- tracked sessions;
- artist records/profile files;
- beat metadata;
- session path mappings;
- Pro Tools bridge status snapshot.

From pCloud metadata, when mounted:

- `octoverse-sync/*.json`;
- metadata backups.

From logs:

- install/bootstrap/server/native diagnostics.

It deliberately excludes:

- browser profiles and caches;
- locks, PIDs, active-port markers;
- full audio catalogs and session folders;
- pCloud credentials/tokens;
- Octobill's OneDrive data.

## Live data not present in this package

This handoff recovered the 2.1.0 metadata seed and historical 1.2.0 failure logs. It did **not** retrieve the current Mac Studio's live App Support directory or current pCloud sync state. The Mac export step is therefore required for a complete operational handoff.

## Restore principles

- Back up the target first.
- Never overwrite newer live JSON blindly.
- Compare `format`, `schemaVersion`, `updatedAt`, entity counts, and IDs.
- Use the app's backup/restore APIs or stage files with the app closed.
- Preserve local `session-path-mappings.json` per machine; do not copy MacBook paths onto the Studio or vice versa.
- Do not merge Octobill billing fields into People.
- If shared metadata is unreadable, restore a known backup instead of creating blank data.

## pCloud canonical files

The normal path is:

```text
~/pCloud Drive/OCTOVERSE/octoverse-sync/
```

Expected files:

- `people-v2.json`
- `producerverse-v2.json`
- `canonical-beats.json`
- `library-state.json`
- `Backups/*.json`

The code also stores delivered audio under `CLIENTS/.../ARTIST-CATALOG/...` and canonical beats under `BEAT-LIBRARY/...`. Those large files should stay in pCloud rather than Git.
