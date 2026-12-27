# Project Status

| Field | Value |
|---|---|
| Current release | Release 0: technical prototype → Release 1 groundwork |
| Current phase | Ambient life (stage 4) and solid people and dogs (stage 4.1), awaiting owner review |
| Current week | 27 Dec 2026 |
| Completed milestones | Sprint 1 foundation (`55cb361`); Phase 1 OSM + LiDAR pipeline and real-geometry Newcastle preview; stages 1 to 3.1 (walkable city, reconstruction, world quality) |
| In progress | Owner review of stage 4 (`docs/reviews/stage-4-ambient-life.md`) and stage 4.1 (`docs/reviews/stage-4-1-ambient-collision.md`). Both are committed on the feature branch, not pushed |
| Blockers | None. Overpass was slow and intermittently unreachable (handled by endpoint rotation and caching). The EA WCS rate-limits bursts (handled by pacing). |
| Known critical bugs | None critical. The Phase 1 label bug and Civic Centre massing are fixed. The Millennium Bridge pit is fixed. Open defects are in the stage 3.1 audit |
| Latest stable commit | `feature/phase-1-newcastle-map-data` holds stages 1 to 3.1, merged to `main` in PRs 1 and 2 (27 Dec 2026) |
| Latest playable demo URL | Local only: http://localhost:5173 |
| Total hours invested | Not measured |
| Next milestone | Owner review; then defect fixes and the next phase |

## Approved initial map decision (18 November 2026)

- **Area:** central Newcastle around Monument/Grey Street, Haymarket, Central Station, the Quayside and the
  Tyne Bridge crossing/approach. Wider Gateshead is deferred.
- **Scale:** real-world 1.0.
- **CRS:** EPSG:27700 for processing; GeoJSON exports are EPSG:4326.
- **Local origin:** Grey's Monument (configured lat/lon → E 424 878.4, N 564 410.2 in EPSG:27700).
- **Axes:** X east, Y metres above ODN, Z south.

See `docs/decisions/0002-initial-map-area.md` and `docs/decisions/0003-runtime-map-format-and-heights.md`.

## Phase 1 verified outcomes (18 Nov 2026)

- **OSM extraction:** ran successfully (5 Overpass queries, 27 min wall time, almost entirely service wait).
  - 4,191 buildings and 41 building parts.
  - 5,863 highway lines and 313 railway features.
  - 14 water polygons, 528 green-space polygons and 289 landmark candidates.
  - Drive graph: 12,248 edges. Walk graph: 36,608 edges.
  - 0 invalid geometries.
- **LiDAR:** EA 1 m DTM and DSM fetched for the full area (4 OS tiles, NZ26NW/NE/SW/SE). Download was
  134 MB via WCS subsets, with 100% valid cells.
- **Building heights** across 4,232 rendered volumes:
  - 84.3% LiDAR estimate;
  - 11.7% OSM levels estimate;
  - 3.7% fallback estimate;
  - 0.3% OSM height.
- **LiDAR check against OSM data:**
  - against levels estimates: median absolute difference 1.3 m (n = 494);
  - against OSM heights: median absolute difference 1.5 m (n = 10).
- **Browser preview:** builds the city in about 1.4 s.
  - About 0.70M triangles and 25–45 draw calls.
  - 24–31 ms per frame at 1280×960 on Intel Iris Xe with shadows, measured with forced renders in the
    in-app browser.
  - This is below the 60 fps target.

## Phase 1 quality audit (18 Nov 2026)

Full report: `docs/reviews/phase-1-quality-audit.md`. Screenshots: `docs/assets/phase-1-review/`.
Re-run with `scripts/map-pipeline/audit_runtime_map.py`.

- **Accepted:** scale (BNG grid metres, 0.036% short of ground distance), orientation, Tyne Bridge crossing,
  river continuity, boundary, reproducibility (byte-identical rebuild) and Git state. Some carry
  limitations.
- **Needs improvement:**
  - nested outlines and complex massing (26 nested pairs);
  - conflicts between floor counts and LiDAR (25 buildings over 10 m apart);
  - roofs (96% flat).
- **Performance:** 12–17 ms per frame of render cost at 1280×960. Shadows cost about a third; fragment
  shading comes next.
- **Blocked:** none.

## Stage 1 procedural building prototype (18 Nov 2026, uncommitted)

- **Generator:** a reusable procedural façade generator (`src/city/buildings/`) now builds the 13 OSM
  buildings around Grey's Monument and upper Grey Street. It uses:
  - real window and door openings;
  - shopfronts, cornices, parapets and chimney stacks;
  - four Newcastle profiles;
  - deterministic variation.
- **Preserved:** footprints, heights and their provenance, the terrain and the origin.
- **Tests:** `npm run build` passes and `npm test` gives 36/36.
- **Performance, shadows on, Iris Xe:** 14.5–19.8 ms per frame, with about 25 more draw calls and
  about 255k more triangles than Phase 1.
- **Details:** see `docs/reviews/stage-1-procedural-buildings.md` and decision 0004.

## Blender asset pipeline proof of concept (19 Nov 2026, uncommitted)

- **Install:** Blender 4.5.10 LTS was installed with winget (owner approved).
- **Pipeline:** headless `bpy` pipeline in `tools/blender/` (`npm run assets:blender`) covering:
  - deterministic numpy PBR textures;
  - scripted geometry;
  - automated lighting, cameras and renders;
  - GLB export with round-trip validation and a JSON report.
- **First asset:** a 5-bay Grainger Town terrace unit after the Grey Street listings.
  - 13,634 triangles, 9 materials/draw calls, 1.23 MB GLB.
  - Rebuilds are byte-identical.
- **Loading:** through `GLTFLoader` (`src/city/assets/GltfAsset.ts`).
- **Viewing:** `?scene=assets` (side-by-side comparison) and `?asset=grainger` (test staging in the city).
- **Tests:** 40/40, including GLB budget, orientation and material checks. The build passes.
- **Guide:** `docs/BLENDER_PIPELINE.md`, with decision 0005.

## Stage 2: walkable city (27 Dec 2026, uncommitted)

- **City:** the full approved area streams continuously at 60 fps on Iris Xe (medium quality, visible Chrome, 60 Hz cap).
- **Player:** third-person walking, running and jumping with collision, camera collision and HUD.
- **Assets:** eight landmarks, street furniture and a character made in Blender.
- **Data:** overlapping outlines corrected; height conflicts resolved with recorded reasons; origin unchanged.
- **Reports:** `docs/reviews/stage-2-walkable-city.md`, `docs/reports/map-coverage.md`,
  `docs/reports/building-geometry-audit.md`, decision 0006.

## Stage 4: ambient life (27 Dec 2026, uncommitted)

- **People and animals:** 10 adult models in 100 outfits, 3 dogs with owners, pigeons and gulls, all original.
- **Walking network:** made from the existing map; 0 validation errors; all three river footways joined to both banks.
- **Speed:** 60 fps kept in the six fixed views at medium quality.
- **Control:** `N` changes how busy the city is.
- **Reports:** `docs/reviews/stage-4-ambient-life.md`, `docs/reviews/pedestrian-validation.json`, decision 0009.

## Owner checks

- [ ] Walk the Quayside, Northumberland Street and Monument and review the stage 4 report.
- [ ] Decide whether to commit stage 4.

- [ ] Walk the city and review the stage 2 report.
- [ ] Decide whether to commit stage 2 and whether to delete the superseded files it lists.

- [x] Confirm proposed map boundary and defer wider Gateshead; include full Tyne Bridge crossing.
- [x] Confirm real-world scale (1.0).
- [ ] Run the app and personally test orbit controls.
- [x] Run `python scripts/map-pipeline/extract_osm.py --check-config`. (Claude ran it on 18 Nov.)
- [x] Run extraction with `--confirm-boundary`. (Claude ran it on 18 Nov.)
- [ ] Open the Newcastle preview locally. Review presets 1–6 and the `H` height-source view.
- [ ] Decide whether generated `public/maps/` assets should stay uncommitted (current) or be published
      with ODbL/OGL attribution.
- [ ] Review the Phase 1 quality audit and its three pre-merge corrections (`docs/reviews/phase-1-quality-audit.md`).
- [x] Local origin: kept unchanged as instructed on 27 Dec 2026; the 22.4 m offset is documented in decision 0006.
- [x] Check the frame rate in a visible Chrome window (measured by Claude on 27 Dec 2026).
- [ ] Review the Stage 1 prototype (keys `7`–`9`) and screenshots in `docs/assets/stage-1-buildings/`.
- [ ] Review the Blender asset (`?scene=assets`, `docs/assets/blender/grainger_town_building/`) and decide whether Blender should author landmarks and kit parts.
- [ ] Approve merge of `feature/phase-1-newcastle-map-data` into `main` and push.
