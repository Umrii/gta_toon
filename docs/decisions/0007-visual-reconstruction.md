# 0007: Visual reconstruction choices

Date: 27 December 2026. Status: implemented, awaiting owner review.

- **Evidence order for landmarks:** LiDAR and OSM outlines, then published dimensions, then photographs by eye. Each choice and its confidence is in `docs/visual-research/landmark-reference-library.md`. Unknown details are left plain, not invented.
- **Photographs are reference only.** None are stored or used as textures.
- **Inferred roofs:** historic blocks without measured planes get slate slopes at about 32° behind the parapet. The recorded wall height does not change. The roof is a guess at type and is not written into the map data.
- **Inferred ground:** unmapped land is coloured by distance to streets, buildings and the river. OSM land cover always wins.
- **River reflection:** a second, smaller render of the city at 0.4 scale every other frame on medium quality. Chosen over screen-space effects because it needs no post-processing and keeps antialiasing. Off on low quality.
- **Draw-call counts** now include the reflection pass.
- **Leaf cards** replace solid foliage: similar cost, much better outline.
- **Height overrides per building part:** `way/ID@N` in `building-overrides.json` corrects one part of a split footprint.
- **No new dependencies.** Map origin, scale and boundary are unchanged.
