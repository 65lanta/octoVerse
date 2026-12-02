# octoVerse 2.1.0 — player balance test build

## Visual changes
- Rebalanced and enlarged BEATS / GVNG / MUSIC in their three canonical legs.
- Bundled an offline collegiate slab font for the leg labels; its license ships beside the font.
- Replaced circular transport buttons with clickable previous, play/pause, and next silhouettes.
- Added functional Download, Like, and Add Note silhouettes to the same player strip.
- Changed the library surface to neutral gray and increased title/metadata contrast and type size.

## Preserved
- Canonical `octogvng-mark-white.png`, arched OCTOGVNG, and ATLANTA assets are byte-for-byte unchanged.
- MUSIC / BEATS / GVNG switching and the session toggle/workflow.
- pCloud, Downloads, 65scammed session discovery, playback, delivery, People, and ProducerVerse behavior.
- octoVerse prefers port 8081 with isolated safe fallbacks; port 8080 and Octobill are never inspected or changed.
- Universal Intel/Apple-silicon packaging and Mac Studio compatibility.

## Validation
- Full source/API/domain/People/ProducerVerse suite passes.
- MUSIC, BEATS, GVNG, playback, Like, Add Note, and Download were exercised in a 1200 × 960 headless Edge run.
- No page exceptions or document overflow occurred. Expected 409 responses for unmounted pCloud metadata were excluded from the visual harness.
- The extracted final ZIP is retested before release.

The remaining hardware gate is the native Applications launch on the Mac Studio.
