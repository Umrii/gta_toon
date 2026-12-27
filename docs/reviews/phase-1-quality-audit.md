# Phase 1 quality audit: Newcastle preview

**Date:** 18 November 2026
**Branch:** `feature/phase-1-newcastle-map-data` @ `9131fb3`
**Scope:** audit only. Nothing in the pipeline or the game was changed, and no optimisation was attempted.

**Evidence:**
- **Script:** [`scripts/map-pipeline/audit_runtime_map.py`](../../scripts/map-pipeline/audit_runtime_map.py). It only reads data and needs no network.
  - Output: `data/processed/audit/phase1_audit.json` (not committed).
- **Screenshots:** [`docs/assets/phase-1-review/`](../assets/phase-1-review/).
- **Profiling:** done in the Claude desktop in-app browser (Chromium, ANGLE/D3D11, Intel Iris Xe) with a 1280×960 canvas at device pixel ratio 1.

## Summary

| Area | Classification |
|---|---|
| Visual evidence | Accepted |
| Real-world scale | Accepted with limitations |
| Coordinate origin | Accepted with limitations: owner decision needed |
| Orientation | Accepted |
| Road/building alignment | Accepted with limitations |
| Full Tyne Bridge crossing | Accepted with limitations |
| River Tyne continuity | Accepted with limitations |
| Map boundary and missing blocks | Accepted with limitations |
| Duplicate buildings and parts | Needs improvement |
| Building heights | Needs improvement |
| Roofs | Needs improvement (known; planned for Phase 2) |
| Performance | Accepted with limitations |
| Asset reproducibility | Accepted |
| Git state | Accepted |

Nothing is blocked.

## 1. Visual inspection evidence

There are 12 captures in `docs/assets/phase-1-review/`. The viewport was 1280×960, but the hidden browser pane saved each capture scaled to 800×600.

| File | View |
|---|---|
| `01-preset-1-greys-monument.jpg` … `06-preset-6-overview.jpg` | The six presets |
| `07-height-source-view.jpg` | `H` view: green OSM height, blue levels, amber LiDAR, red fallback |
| `08-tyne-bridge-aerial.jpg` | Whole Tyne Bridge crossing, with the Swing and High Level bridges |
| `09-street-level-grey-street.jpg` | Eye height (1.7 m) on Grey Street, looking north to the Monument |
| `10-street-level-blackett-street-monument.jpg` | Eye height on Blackett Street at Grey's Monument |
| `11-footprints-roads-top-down.jpg` | Near-vertical view of footprints against road ribbons (Grey Street / Monument) |
| `12-map-boundary-east-edge.jpg` | East map edge at the river |

**What the screenshots show:**
- **Grey Street:** the view looks north up a sloping street to the Monument, which confirms orientation and terrain slope.
- **Façades:** almost uniform. Every building uses the same procedural window grid, and 95% of façade materials are heuristic.
- **Grey Street road surface:** overlapping road and pedestrian ribbons show as two-tone slabs (09).
- **Central Station:** the train shed is a flat dark slab (04). The Glasshouse is a gabled box (08).
- **Bug: label toggle.** Pressing `L` stops label updates but leaves the labels on screen, frozen at their last positions. This was seen during capture and not fixed. The cause is `NewcastleScene.renderLabels`, which returns early without hiding the label layer.

## 2. Geographic quality

### Scale: Accepted with limitations
- **Transform:** runtime coordinates are British National Grid metres minus the origin. Footprint centroids match the projected GeoPackage to a median of 0.02 m and a maximum of 0.18 m (n = 4,170).
- **Scale factor:** BNG grid metres are not ground metres. At the origin the scale factor is 0.999609.
  - Two landmark pairs about 3.17 km apart measure 0.99964 × the WGS84 geodesic distance.
  - So the city is about 0.036% too small: 1.2 m over 3.2 km. That's invisible in play, but it should be recorded rather than described as "exact 1:1".
- **Heights:** these are true metres above ODN.

### Coordinate origin: Accepted with limitations
- **Configuration:** the configured latitude/longitude (54.97369, −1.61288) converts to the manifest origin exactly (0.0 m error).
- **OSM monument:** the OSM Grey's Monument feature (`way/694651296`, a 230 m² polygon) has its centroid at 54.973832, −1.613128.
  - That is **22.4 m** from the origin, at local x −16.0, z −15.8, so north-west.
  - A 230 m² polygon is larger than the monument's base, so it may map the surrounding steps or plaza.
- **Owner decision:** which point is the true monument centre has not been checked against an independent licensed source. Any change of origin should happen before gameplay coordinates are recorded against it.

### Orientation: Accepted
- **Axes:** x is east and z is south (z = N₀ − N), as checked by the transform.
- **Grid north:** it is 0.317° from true north at the origin. Only sun or compass work needs to account for this.
- **Visual check:** the Grey Street view looks north to the Monument (09), and the overview has the river to the south and east, as in reality.

### Road/building alignment: Accepted with limitations

| | Ways | Length | Centreline inside footprints | Ribbon area inside footprints |
|---|---:|---:|---:|---:|
| Drivable classes | 3,015 | 225 km | 1.76 km (0.78%) | 0.85% |
| Foot and cycle | 2,499 | 121 km | 1.82 km (1.51%) | 3.67% |

- **Through footprints:** 40 drivable ways pass more than 3 m through a footprint. All 12 worst cases are `service` ways, for example car-park ramps, service roads under Central Station, and ways tagged `covered=yes`, `level=*` or `layer=*`.
  - These are real OSM indoor or structure ways, not misalignment.
  - They are rendered at ground level because only tunnels and negative layers are skipped.
- **Overlapping ribbons:** these are not counted above. Visibly, pedestrian and road ribbons overlap on Grey Street (09), which risks z-fighting.

### Full Tyne Bridge crossing: Accepted with limitations
- **Carriageways:** 2 OSM bridge ways merge into 2 continuous chains of 402.6 m and 403.5 m. Both start and end on land, and each crosses about 115 m of river.
- **Deck height:**
  - 28.5–29.5 m ODN in total, and 29.0–29.2 m over the water.
  - That is 28.6 m above the LiDAR water surface, which is 0.26 m ODN at the survey's tide state.
  - Published clearance is about 26 m above high water.
- **Arch:** placed where OSM `way/28871632` crosses the river (`relation/2271056`), using the published 161.8 m span and 55 m rise.
- **Limitations:** no granite towers, no hangers detail and no approach viaduct (screenshot 08).

### River Tyne: Accepted with limitations
- **Continuity:** the 6 river-class polygons union into **one continuous component**, from the east map edge (x 1,789) to the south map edge (z 968, near x −133), passing every central bridge.
  - The bridges crossing it are the Tyne, Swing and High Level (road and rail), the Millennium Bridge, the Metro bridge and smaller bridges.
  - The King Edward VII and Redheugh bridges lie south of the approved boundary.
- **Holes:** 5 holes (2,694, 883, 81, 80 and 75 m²) render as pale mounds (05, 08). They are probably piers or islands. Not fixed.
- **Water levels:** surface heights from LiDAR differ by polygon (−0.68 to 0.41 m ODN) because of tide state at survey time.

### Map boundary and missing blocks: Accepted with limitations
- **Lost buildings:** none of the 4,191 source outlines is lost. 8 are not rendered as outlines:
  - 7 are replaced by their `building:part`s, including the BALTIC Centre, Baltic Place and ZeroLight;
  - 1 (Liberty Central) is a removed duplicate.
- **Terrain short of the boundary:** the terrain grid stops 2.8 m short of the boundary in x and 4.4 m short in z.
  - 50 buildings cross the boundary and are kept whole.
  - 25 extend beyond the terrain and overhang the void at the edge.
- **Possible unmapped structures in LiDAR:** 50 raised, flat-topped areas (more than 4 m above ground, at least 150 m²) lie outside all footprints, bridges and water, totalling 22,318 m².
  - The largest, about 7,600 m², is at local (739, 772), on the Gateshead side near service roads.
  - Most others sit on road structures: Central Motorway (−55, −1029) and the Swan House roundabout (288, 202).
  - These are **candidates to inspect**, not confirmed missing buildings.
- **Map edge:** a clean vertical cut with no skirt (12).

### Duplicates: Needs improvement
- **Removed at build:** 3 exact or near duplicates (IoU 0.9 or more).
- **Nested outlines:** 26 pairs remain where one outline overlaps another by more than 50% of the smaller one, at overlapping heights. All of them are outlines inside larger outlines, not building parts.
  - OSM maps a complex outline plus individual buildings without using `building:part`.
  - Containers include:
    - the Central Station train shed (`way/28872801`, 6 nested buildings);
    - the Civic Centre (`relation/2364042`, 3);
    - a university block (`relation/9742635`, 4);
    - Eldon Square, The Shield and a hospital.
- **No part/outline double-rendering:** none was found.

## 3. Building quality

### Height sources and confidence (4,232 rendered volumes)

| Source | Count | % volumes | % footprint area | Confidence |
|---|---:|---:|---:|---|
| OSM `height` (mapped) | 11 | 0.3 | 0.4 | high 11 |
| OSM levels × storey (estimate) | 497 | 11.7 | 18.4 | medium 497 |
| LiDAR p90 DSM − p5 DTM (estimate) | 3,567 | 84.3 | 78.9 | medium 3,123, low 444 |
| Type fallback (estimate) | 157 | 3.7 | 2.3 | low 157 |

- **Confidence overall:** high 11, medium 3,620, low 601.
- **Why LiDAR is rated low:** mostly partial coverage. A median of 74% of pixels are above the building threshold, and footprints are small (median 98 m²).
- **Fallbacks by type:** mostly `yes` (59), `house` (24) and `residential` (16).

### Unusual heights and outliers
- **Levels estimate vs LiDAR, more than 10 m apart:** 25 buildings.
  - The levels value wins under the current priority. Only Hadrian's Tower (78 m by levels, 17 m by LiDAR) is plausibly built after the survey.
  - The rest look like wrong or partial `building:levels` tags:

    | Building | Levels estimate | LiDAR |
    |---|---:|---:|
    | BALTIC part `way/483169075` | 29.7 m | 44.4 m |
    | 55 Degrees North | 33.0 m | 48.6 m |
    | Centralofts | 15.0 m | 33.1 m |
    | Primark | 9.9 m | 25.2 m |
    | Tesco Express (shop mapped as a building) | 4.2 m | 23.4 m |
- **One height for a whole complex:** each footprint gets a single height, and LiDAR uses the 90th percentile.
  - The Civic Centre (7,127 m²) is one 43.0 m block, which is the height of its tower.
  - Eldon Square (48,802 m²) is one 24.3 m block.
  - The station train shed (25,361 m²) is 14.8 m.
- **Shape checks:**
  - 2 thin volumes over 30 m on footprints under 120 m²;
  - 3 tiny footprints (under 6 m², 10 m fallbacks; two are `building=bridge`);
  - 1 storey height over 6.5 m.
- **Steep sites:** 210 buildings sit on ground that varies more than 5 m inside the footprint.
  - The base is the 5th-percentile DTM value, close to the lowest corner, so walls are buried on the uphill side rather than floating.
  - Small gaps can still appear where the 8 m terrain mesh differs from the 1 m DTM.

### Missing roof geometry
- **Rendered roofs:** 4,067 flat (96.1%), 158 gabled, 4 pyramidal and 3 hipped.
- **No roof tag:** 4,033 buildings have no `roof:shape` tag and render flat.
- **Tagged shapes not reproduced (16):**
  - 8 `gabled` rendered flat, because the footprint failed the rectangularity test;
  - The Glasshouse: `round` rendered gabled;
  - The Guildhall: `cone` rendered flat;
  - 2 `many` rendered flat;
  - 1 `domed` rendered flat;
  - Crawford House: `mansard` rendered hipped;
  - 1 `half-hipped` rendered hipped;
  - 1 `hipped` rendered flat.

### Buildings needing custom modelling
- **Hero landmarks:**
  - Tyne Bridge: towers, hangers and approach spans.
  - Grey's Monument: the plinth size is unverified.
  - Central Station: train shed roof and portico. The OSM outline is unnamed (`way/28872801`).
  - St Nicholas Cathedral (lantern tower).
  - Newcastle Castle Keep and the Black Gate.
  - The Glasshouse (curved roof).
  - BALTIC: currently split into two unnamed parts.
  - Grainger Market, Civic Centre (tower and wings), Laing Art Gallery, Guildhall (cone roof) and the Cathedral Church of St Mary.
  - Swing, High Level and Millennium bridges.
- **Data gap:** Theatre Royal exists in OSM only as a node (`node/59956454`), so no footprint carries its name.
- **Special building types present:** 19 churches, 2 cathedrals, 5 train stations, 2 chapels, 2 towers, 1 stadium and 17 `building=bridge`.

## 4. Performance (1280×960, DPR 1, Intel Iris Xe)

**Method:**
- **What is timed:** each frame calls `renderer.render()` plus a 1-pixel `readPixels`, which forces the GPU to finish. So each sample is the full CPU-submit plus GPU-completion time for the WebGL frame.
- **Samples:** 10 warm-up frames, then 60 measured frames for each preset. The baseline was repeated twice with 120 frames, giving consistent results (11.6–16.0 ms average).
- **Labels:** cost 0.1 ms per frame and are excluded.
- **What was not measured:** presented frame rate in a visible window. The pane was hidden, and the browser suspends its frame callbacks for a hidden page.

| Preset | Avg ms | Median ms | p95 ms | FPS (1000/avg) | Draw calls | Triangles |
|---|---:|---:|---:|---:|---:|---:|
| Grey's Monument | 14.2 | 13.7 | 18.3 | 70 | 35 | 0.70M |
| Grey Street | 13.2 | 13.1 | 14.8 | 76 | 35 | 0.70M |
| Northumberland Street | 13.4 | 13.1 | 16.2 | 75 | 30 | 0.70M |
| Central Station | 14.4 | 13.8 | 18.3 | 69 | 25 | 0.70M |
| Quayside & Tyne Bridge | 12.3 | 12.3 | 14.1 | 82 | 35 | 0.72M |
| Overview | 17.0 | 16.6 | 22.7 | 59 | 45 | 0.72M |

Draw-call and triangle counts include the shadow pass.

**These figures are lower than the 24–31 ms reported in the week 2 report.** That earlier measurement can't be reconciled exactly; it was taken with a different harness while the pane was hidden. The owner should confirm the real frame rate in a visible Chrome or Edge window (the on-screen counter).

### Bottleneck experiments (one change at a time; saving vs baseline)

| Change | Saving across presets | Overview |
|---|---:|---:|
| Shadows off (directional sun, 2048² PCF) | 4.0–6.1 ms (31–38%) | 17.0 → 10.9 |
| Unlit material (fragment shading) | 2.7–6.1 ms | 17.0 → 11.0 |
| Half resolution (fill rate) | 3.0–4.7 ms | 17.0 → 12.4 |
| Buildings hidden (geometry, including their shadows) | 1.8–5.1 ms | 17.0 → 12.7 |

**Conclusion:** no single bottleneck dominates.
- **Shadows** are the largest single cost (about a third of the frame). They also add draw calls (26 → 45 in the overview).
- **Pixel cost** comes next: PBR shading plus resolution. These overlap, because both are fragment-bound.
- **Geometry** is third. Of the 0.60M unique triangles:

  | Mesh | Triangles | Share |
  |---|---:|---:|
  | Terrain (full 8 m grid) | 337k | 56% |
  | Road and rail ribbons | 148k | |
  | Buildings | 87k | |
  | Bridge decks | 22k | |

**Memory:**

| Item | Size |
|---|---|
| JS heap (after collection, `performance.memory`) | 71 MB used |
| Geometry buffers | 50.4 MB, mirrored on the GPU |
| Textures (8 unique, including mipmaps, estimate) | about 25 MB |
| Shadow map (2048², depth) | about 16 MB |
| Renderer resources | 26 geometries, 12 textures, 26 shader programs |

GPU memory cannot be measured directly from WebGL.

**No optimisation is recommended until the owner's visible-window measurement is in.** If 60 fps is missed there, the evidence ranks the first candidates as:
1. shadow cost (casters and update frequency);
2. terrain triangle count.

## 5. Asset reproducibility

| File (`public/maps/newcastle-core/`) | Bytes | gzip | Needed to launch | Rebuilt from |
|---|---:|---:|---|---|
| `manifest.json` | 1,705 | 990 | yes (index, origin, attribution) | build script |
| `terrain.bin` | 677,040 | 555,156 | yes | LiDAR DTM + OSM water |
| `ground.png` | 103,351 | 99,040 | yes (terrain texture) | OSM landuse and water |
| `buildings.json` | 1,364,787 | 242,361 | yes | OSM buildings and parts + LiDAR |
| `roads.json` | 1,107,469 | 198,602 | yes | OSM highways and railways + DTM/DSM |
| `water.json` | 6,345 | 2,606 | yes | OSM water + DTM |
| `landmarks.json` | 21,273 | 6,225 | yes | OSM landmarks + config heroes |
| **Total** | **3,281,970** (3.1 MiB) | **1,104,980** | | |

- **Determinism check:** `build_runtime_map.py` was re-run from the cached processed inputs (10.4 s).
  - All 6 data files came out byte-identical (SHA-256).
  - `manifest.json` differs only in `generated_at`.
  - `building_heights.csv` is identical.
- **Source data size:**
  - `data/raw/` is 160 MB: LiDAR tiles 129 MB, OSM graphs and Overpass cache 31 MB.
  - `data/processed/` is 174 MB: OSM GeoJSON and GeoPackage about 130 MB, LiDAR GeoTIFFs 44.6 MB.
- **Limit of reproducibility:** a *fresh* extraction is not identical. OSM changes daily and the EA composite is updated. Exact reproduction depends on keeping the processed inputs.

**Recommendation:**

| What | Where |
|---|---|
| Pipeline code and configs (already in Git) | Commit |
| Small provenance and QA text files (no map geometry): `data/processed/osm/manifest.json`, `qa_report.md`, `lidar_manifest.json`, `runtime_qa.md` | Commit to `docs/data-provenance/`. Retrieval dates and licences are currently only on the local disk. |
| `public/maps/` (3.1 MiB) | Regenerate locally. Before it is ever published (Git or hosting), the owner must decide the ODbL route: attribution plus offering the derived database. |
| `data/raw/` and `data/processed/` (334 MB, including the LiDAR tiles) | Never in Git. Archive as a dated zip outside Git if exact rebuilds matter. |

## 6. Git status

| Item | Value |
|---|---|
| Current branch | `feature/phase-1-newcastle-map-data` |
| Current commit | `9131fb32bcf6decffa46d2b82591026d28fa4c54` |
| Pushed? | **No.** `origin` (github.com/Umrii/gta_toon) only has `main` @ `74b2cb3`. |
| Diff against `main` | 37 files, +4,030 / −289 |
| Uncommitted | `scripts/map-pipeline/audit_runtime_map.py`, `docs/assets/phase-1-review/` (12 JPEGs, 0.7 MB), this report, and the status and weekly-report updates |
| Phase 1 changes missing from the branch | None. All pipeline, `src/city`, tests, configs and docs are tracked. Generated data is deliberately ignored. |

The runtime map rebuild during this audit refreshed ignored files only. Nothing was pushed or merged.

## 7. Most important corrections before merging

1. **Fix the massing of large and nested complexes.**
   - 26 outlines sit inside other outlines, and large multi-height complexes get one p90 height.
   - The Civic Centre is a single 43 m block over 7,127 m², and Eldon Square is 24 m over 4.9 ha.
   - These are among the most visible errors at landmark sites. At minimum:
     - render nested outlines as distinct volumes;
     - stop the container from swallowing them;
     - flag large footprints with high LiDAR spread as low confidence.
2. **Resolve conflicts between OSM floor counts and LiDAR.**
   - 25 buildings differ by more than 10 m, and the floor-count estimate currently wins. Examples: BALTIC 29.7 vs 44.4 m, 55 Degrees North 33 vs 48.6 m, Primark 9.9 vs 25.2 m.
   - Proposed rule: prefer LiDAR when it is plausible and the difference is over 10 m, unless the building is newer than the survey, as Hadrian's Tower is.
   - Record each choice in the height source.
3. **Decide the origin, and commit the provenance.**
   - Confirm or move the origin before Phase 2 records any coordinates against it. The OSM monument is 22.4 m from it.
   - Commit the small OSM and LiDAR manifests and QA reports so retrieval dates and licences are version-controlled.

**Smaller fixes:**
- Fix the `L` label toggle bug.
- Stop drivable `covered`, `level` and `layer` service ways rendering through buildings.
- Remove the overlap between pedestrian and road ribbons on Grey Street.
- Extend the terrain grid to cover the full boundary.
- Fill or mark the five river holes.
