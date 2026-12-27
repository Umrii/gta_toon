# 0003: Runtime map format, LiDAR acquisition and building-height policy

**Date:** 18 November 2026
**Status:** Implemented in Phase 1 (pending owner review of the preview)

## Context

Phase 1 must turn OSM and LiDAR data into a browser preview of real Newcastle geometry. Three
constraints shape it: provenance must be kept, estimates must not be presented as facts, and the
result must stay small enough for a desktop browser.

## Decisions

1. **LiDAR acquisition through WCS subsets.** Use the Defra Data Services Platform WCS 2.0.1 for the
   EA Composite DTM and DSM, requesting 1 km subsets of the approved envelope. Downloading the four
   5 km tiles (NZ26NW/NE/SW/SE) would pull far more data than needed.
2. **Local game frame.**
   - Origin at Grey's Monument in EPSG:27700.
   - X = east, Z = south (Z = northing₀ − northing), Y = metres above ODN, scale 1.0.
   - Y stays absolute ODN rather than being shifted, so all elevation sources line up without
     conversion.
3. **Runtime format.** A folder of plain files:
   - `manifest.json`;
   - `terrain.bin` (Float32 grid);
   - `ground.png`;
   - JSON for buildings, roads, water and landmarks, with coordinates in local metres to 0.1 m.
   This is simple, debuggable and fast enough for one area. Chunking (Phase 5) will split the same
   records by tile.
4. **Height priority and provenance.** OSM `height`, then `building:levels` estimate, then LiDAR
   estimate, then type fallback. Every building record carries `src` and `conf`.
   - LiDAR is used only when its evidence passes the plausibility checks: pixel count, at least 50%
     of pixels above 2.5 m, and a plausible height range.
   - LiDAR evidence is also logged for buildings that use another source, so the methods can be
     cross-checked.
5. **Building parts.** Follow the Simple 3D Buildings rules:
   - parts replace an outline when they cover at least 80% of it;
   - otherwise the outline minus its parts is rendered;
   - near-identical footprints with overlapping vertical ranges are dropped as duplicates.
6. **Rendering.**
   - Building geometry is merged per material, giving roughly 10 draw calls for all buildings.
   - Façades use procedural canvas textures (one bay × one storey), with window rows aligned to
     levels.
   - Vertex colours carry per-building tint and a second colour set for the height-source debug view.
7. **Generated assets are not committed.** `public/maps/` is gitignored and rebuilt from the pipeline,
   so ODbL/OGL-derived data is not published by accident.

## Alternatives considered

- **Full 5 km LiDAR tiles:** simpler URLs, but about 4× the data and a portal-dependent download flow.
- **GLB per chunk:** better for streaming, but premature before profiling (spec 15.3).
- **LiDAR-first heights:** LiDAR may be closer to reality than levels × storey estimates, but the
  approved priority puts OSM levels first. The QA report compares the two methods so the order can
  be revisited with evidence.

## Consequences

- A fresh clone must run the pipeline before the preview shows Newcastle. The app shows an
  explanatory error if the data is missing.
- Survey age (2000–2022) means newer buildings fall back to estimates. This is visible in the
  height-source debug view (`H`).
