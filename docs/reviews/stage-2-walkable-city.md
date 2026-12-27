# Stage 2 review: walkable Newcastle (27 December 2026)

## 1. Git
Branch `feature/phase-1-newcastle-map-data` at `9131fb3`. All stage 2 work, and the earlier Stage 1 and Blender work,
is uncommitted. Nothing was staged, pushed, reset or deleted.

## 2. Completed work
- Geography corrections with recorded evidence; label bug fixed with a regression test.
- Streamed city with three levels of detail, streets, quays, bridges and furniture.
- Eight Blender landmarks, a prop library and an animated character.
- Third-person player with collision, camera collision, HUD, pause and reset.

## 3. Map coverage
The boundary is unchanged. Before: the whole area as plain extrusions, with 13 detailed buildings near Monument.
After: every building in the 3.2 x 3.4 km area uses the generator and can be walked up to. Per-area figures and gaps:
[map-coverage.md](../reports/map-coverage.md).

## 4. Buildings by level of detail (medium quality)
| View | Near | Mid | Far |
|---|---|---|---|
| 7 Grey Street walking | 32 | 258 | 4,444 |
| 9 Grainger Town oblique | 23 | 320 | 4,391 |
| 6 Overview | 0 | 0 | 4,734 |

## 5. Classification
11 profiles over 4,758 volumes; only 58 have high confidence. They are inferences for appearance, not verified
history. Table: [building-geometry-audit.md](../reports/building-geometry-audit.md).

## 6. Landmarks
Grey's Monument, Theatre Royal, Central Station, Civic Centre, BALTIC, Gateshead Millennium Bridge, The Glasshouse and
Tyne Bridge. Positions come from OSM; dimensions mix published values, LiDAR and interpretation.

## 7. Streets
1.34 km2 of road surface, 0.54 km2 of pavement, 21 zebra and 253 signal crossings. Parked cars, most lamps and most
trees are placed by rule, not mapped.

## 8. Blender sources and GLBs
Sources are in `tools/blender/assets/` and `tools/blender/tyne_bpy/kit.py`; models, versions and hashes in
`public/assets/blender/` and its `landmarks.json`.

## 9. Performance
Visible Chrome, 1280x960, DPR 1, Intel Iris Xe, 60 Hz display, medium quality.

| View | FPS before / after | Avg ms | p95 ms | Draw calls | Triangles |
|---|---|---|---|---|---|
| 7 | 60.0 / 59.8 | 16.7 / 16.7 | 16.8 / 16.8 | 60 / 39 | 1.09M / 0.56M |
| 8 | 58.5 / 60 | 17.1 / 16.7 | 17.1 / 16.9 | 58 / 41 | 1.09M / 0.48M |
| 9 | 54.7 / 60 | 18.3 / 16.7 | 33.2 / 16.9 | 60 / 41 | 1.09M / 0.53M |
| 1 | 54.5 / 60 | 18.3 / 16.7 | 33.2 / 16.9 | 60 / 34 | 1.09M / 0.36M |
| 2 | 58.3 / 60 | 17.2 / 16.7 | 19.3 / 16.9 | 60 / 35 | 1.09M / 0.56M |
| 6 | 49.8 / 60 | 20.1 / 16.7 | 33.6 / 16.9 | 70 / 14 | 1.11M / 0.33M |

- Running 115 m down Grey Street: average 16.7 ms, p95 18.7 ms, worst frame 23 ms. High quality gave the same average.
- JavaScript memory was 127-158 MB after, 79-237 MB before. Load time 3.9 s after, 3.5 s before.
- The display caps results at 60 fps, so spare capacity was not measured. Low quality was viewed but not benchmarked;
  high quality was measured only on Grey Street.

## 10. Checks
- `npm run build` passes; 51/51 TypeScript tests; 26/26 Python tests; map validator 0 errors, 1 warning.
- No console errors. One harmless deprecation warning comes from the Rapier package.
- The production build was opened in Chrome and runs.
- Tested in the browser: walking, running, jumping, pause, walls, kerbs, river railing, camera collision, mouse look, and
  crossing the Millennium Bridge end to end. The Swing Bridge was covered in two walks and part of the Tyne Bridge deck
  was walked.

## 11. Known defects
- Many large Grainger Town blocks have flat roofs because LiDAR shows no clean pitch across the whole outline.
- The Theatre Royal's rear and other landmark backs are plain.
- About 8 m of the river edge has an invisible floor. The railing stops the player reaching it from land.
- The overview (key 6) is hazier than the prototype.
- Street name signs and shrubs are modelled but not placed.
- Ordinary buildings do not use Blender-made parts; they use the TypeScript generator's own.
- Building parts `way/1414099370` and `way/1414099372` overlap by 5 m2 (the validator warning).
- 214 volumes have only a default height for their type.
- Shop names are invented.
- The main script is 3.0 MB (1.0 MB compressed).
- Mouse sensitivity has not been judged by a person.

Superseded files, still on disk and unused, for the owner to keep or delete: in `src/city/`, `BuildingBuilder.ts`,
`FacadeTextures.ts`, `RoadBuilder.ts`, `TerrainBuilder.ts`, `cityStyle.ts`, `geometry/MeshBuffer.ts`,
`buildings/windowKits.ts`, `buildings/SurfaceTextures.ts` and `assets/inspectionScene.ts`.

## 12. Screenshots
From the running game, in `docs/assets/stage-2/final/`:
[Grey Street walking](../assets/stage-2/final/grey-street-walking.jpg),
[towards Monument](../assets/stage-2/final/grey-street-to-monument.jpg),
[Grainger Town block](../assets/stage-2/final/grainger-town-block.jpg),
[overview](../assets/stage-2/final/final-view-6.jpg),
[Haymarket](../assets/stage-2/final/haymarket.jpg),
[Central Station](../assets/stage-2/final/central-station.jpg),
[Quayside and Tyne Bridge](../assets/stage-2/final/quayside-tyne-bridge.jpg),
[Theatre Royal](../assets/stage-2/final/theatre-royal.jpg),
[BALTIC](../assets/stage-2/final/baltic.jpg),
[player and HUD](../assets/stage-2/final/player-hud.jpg),
[before and after](../assets/stage-2/final/before-after.jpg).
