# Contributing

1. Work in a branch; keep `main` review-only.
2. Read `docs/HANDOFF-NOTES.md` and preserve its safety invariants.
3. Edit source modules, not `app.bundle.js` directly.
4. Regenerate the browser bundle with `./scripts/build-browser-bundle.sh`.
5. Run `./scripts/verify-repo.sh`.
6. Keep private data and release binaries out of Git.
7. Separate refactors, design changes, integrations, and data migrations into reviewable pull requests.
8. Include exact Mac validation details for packaging/runtime changes.
9. Do not call a release final until the exact archive passes the native Mac and workflow gates.
