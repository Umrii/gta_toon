# Week 02 Progress Report

## Dates
Start: 18 November 2026
End:

## Weekly objective
Phase 1: a reproducible OSM + LiDAR pipeline for the approved Newcastle core, and a first real-geometry 3D
preview.

## Planned tasks
- [x] Owner approved the central Newcastle + Quayside + full Tyne Bridge area at real-world scale (18 Nov 2026).
- [x] Add a configurable map boundary, Python dependencies, an approval gate and provenance manifest.
- [x] Create the Python virtual environment and install dependencies.
- [x] Run `--check-config`.
- [x] Run the approved extraction against Overpass.
- [x] Validate outputs, feature counts and geometry quality (`data/processed/osm/qa_report.md`).
- [x] Investigate and integrate EA LiDAR DTM/DSM.
- [x] Resolve building heights with source and confidence.
- [x] Build the runtime map assets and the browser preview.
- [x] Capture screenshots.
- [x] Quality audit of the preview (`docs/reviews/phase-1-quality-audit.md`).
- [ ] Owner inspection of the preview for coverage gaps and misalignment.

## Completed tasks

### Pipeline fixes (`extract_osm.py`)
- **Fixed:**
  - simplified-graph list columns broke GeoJSON/GPKG writes;
  - OSM element type/ID was lost in the reset index;
  - `building:part` was never queried;
  - deprecated `waterway=riverbank` was the only river tag.
- **Added:**
  - an unsimplified walk graph;
  - highway ways, railways, bridges and tunnels;
  - a separate `building_parts` layer;
  - whole-building retention at the boundary;
  - `make_valid` repair counting;
  - a tag-coverage QA report;
  - an origin check;
  - Overpass response caching and endpoint rotation.

### `fetch_lidar.py`
- **Source:** EA Composite DTM and DSM, 1 m, via WCS 2.0.1 `GetCoverage` subsets.
- **Coverage:** NZ26NW, NZ26NE, NZ26SW and NZ26SE.
- **Size:** 2 × 16 requests of 1 km², 134 MB downloaded in total; clipped GeoTIFFs of 21 MB and 24 MB.
- **Vertical reference and licence:** ODN metres, OGL v3.0.

### `heights.py` and `build_runtime_map.py`
- **Heights:** priority OSM height → levels → LiDAR → fallback, each with source and confidence.
- **Building parts:** handled per Simple 3D Buildings, with de-duplication.
- **Roofs:** from tags.
- **Façades:** heuristic material classes.
- **Terrain:** 8 m grid from the DTM.
- **Ground cover:** texture from OSM landuse.
- **Roads and rail:** widths with provenance.
- **Bridge decks:** interpolated along chains, using the DSM where a chain ends on a structure.
- **River level:** surface from LiDAR.
- **Hero placeholders:** Tyne Bridge arch and Grey's Monument.

### Browser preview (`src/city/*`)
- **Rendering:** real footprints, real-scale massing, merged per-material meshes and procedural canvas
  façades with window rows aligned to floors.
- **Shopfronts:** in the central retail zone.
- **Scene:** sky and environment lighting, shadows following the view and draped roads.
- **Controls:** six camera presets, curated landmark labels, a height-source debug view (`H`), and a
  buildings toggle and top-down view.
- **Attribution:** OSM and EA attribution on screen.
- The Sprint 1 scene is preserved at `?scene=test`.

## Incomplete tasks
- **Inferred roofs:** LiDAR roof-shape inference is not implemented. 96% of volumes render flat roofs,
  because only 4.7% of buildings carry `roof:shape`.
- **Hero landmarks:** no Blender models yet. The Tyne Bridge granite towers are omitted because their
  dimensions are not verified. Central Station's train shed renders as a flat slab.
- **Façades:** modules for the Grey Street and Quayside streetscapes are not built. Façade material is
  heuristic for 95% of buildings.
- **Performance:** below 60 fps on integrated graphics (see below). No LODs or chunking yet.
- **Owner review:** not yet done.

## Tests and validation
- **Python config check:** `extract_osm.py --check-config` passes (no network).
- **OSM extraction:** completed in 1,625 s.
  - First two attempts failed: `ConnectTimeout` to `overpass-api.de` after the graphs downloaded.
  - Fixed by rotating endpoints.
- **LiDAR fetch:** completed in 316 s with intermittent HTTP 429s, retried successfully. Pacing has
  since been added.
- **Runtime build:** completed in about 55 s.
- **Python unit tests:** 10/10 pass (`python -m unittest discover -s scripts/map-pipeline/tests`).
- **Build:** `npm run build` passes (strict `tsc` + Vite).
- **TypeScript unit tests:** 21/21 pass (`npm test`). They cover the game loop, heightfield sampling,
  ribbons, mitres, bridge interpolation, polygon normals and triangulation, wall extrusion, gabled
  roofs and raised parts.
- **Browser test:** done in the Claude desktop in-app browser (Chromium/ANGLE, Intel Iris Xe).
  - The preview loads with no console errors.
  - All six presets work.
  - The height-source view works.
  - `?scene=test` still renders the Sprint 1 scene.
- **Manual playtest by owner:** pending.

## Data quality findings

### OSM
- **Counts:**
  - 4,191 buildings and 41 parts (17 outlines with parts; 7 hidden by parts, 10 rendered minus parts);
  - 3 duplicate volumes removed;
  - 0 invalid geometries.
- **Building tag coverage:**
  - `height` 0.2%;
  - `building:levels` 11.8%;
  - `roof:shape` 4.7%;
  - `building:material` 4.7%;
  - `building:colour` < 0.1%.
- **Roads:**
  - `lanes` 13.3%;
  - `width` 1.2%;
  - `maxspeed` 26.2%.
  - 82% of road widths are class estimates.
- **Origin check:** the OSM Grey's Monument feature (`way/694651296`) is 22.4 m from the configured
  origin coordinates. The origin stays as approved; the monument placeholder uses the OSM position.

### LiDAR
- **Value ranges:** DTM −1.4 to 110.5 m ODN; DSM up to 150.1 m.
- **Validation:** the estimate (p90 DSM − p5 DTM in the footprint) was compared against independent
  values.

  | Compared with | n | Median abs diff | Within 3 m |
  |---|---:|---:|---:|
  | OSM levels estimates | 494 | 1.28 m | 69% |
  | OSM `height` | 10 | 1.51 m | 70% |

- **Rejections:** LiDAR was rejected for 156 buildings (mostly new builds after the survey, or
  vegetation-like samples). These use the type fallback.
- **Survey age:** Hadrian's Tower has 78 m from OSM levels but 17 m from LiDAR, consistent with a
  building completed after the 2000–2022 survey composite.
- **Tyne Bridge deck:** DTM-only interpolation gave 21 m ODN. The DSM shows the deck surface at
  28.5–31 m, so chain ends on structures now use the DSM. The deck is now 29.2 m ODN, about 26 m above
  a high water of about 3 m ODN, which matches the published clearance. The water surface from LiDAR
  is 0.3 m ODN (tide state at survey time).
- **River holes:** the River Tyne multipolygon has 5 inner rings (probably bridge piers). They render
  as pale mounds.

## Performance baseline
Forced renders in the in-app browser, 1280×960 canvas, Intel Iris Xe:

| Preset | ms/frame | Draw calls | Triangles |
|---|---:|---:|---:|
| Grey's Monument | 25.9 | 35 | 0.70M |
| Grey Street | 25.5 | 35 | 0.70M |
| Northumberland Street | 23.9 | 30 | 0.70M |
| Central Station | 24.3 | 25 | 0.70M |
| Quayside & Tyne Bridge | 23.7 | 35 | 0.72M |
| Overview | 31.0 | 45 | 0.72M |

- **Before the terrain change:** with a 6 m terrain grid, frames took 31–41 ms at 0.97M triangles.
  The 8 m grid was the single profiled change.
- **Shadows:** cost about 8 ms per frame.
- **Load:** city build is 1.4 s; JS heap about 206 MB.
- **Asset sizes:**

  | File | Size |
  |---|---:|
  | terrain | 0.68 MB |
  | buildings | 1.36 MB |
  | roads | 1.11 MB |
  | ground | 0.10 MB |

- The in-app pane was hidden during measurement, so treat the numbers as indicative.

## Demonstration
Screenshots:
- `docs/assets/phase1-greys-monument.jpg`
- `docs/assets/phase1-central-station.jpg`
- `docs/assets/phase1-quayside-tyne-bridge.jpg`
- `docs/assets/phase1-overview.jpg`
- `docs/assets/phase1-height-sources.jpg`

Commit: see `feature/phase-1-newcastle-map-data`.

## Phase 1 quality audit (18 Nov 2026)
See `docs/reviews/phase-1-quality-audit.md`.

- **Coverage:** no source outlines lost (8 replaced by parts or duplicates).
- **Massing:** 26 nested outline pairs give wrong massing.
- **Heights:** 25 buildings have a floor-count estimate more than 10 m from LiDAR. The floor-count value
  is used.
- **Origin:** the OSM Grey's Monument is 22.4 m from it.
- **Rebuild:** byte-identical.
- **Performance:** a new controlled measurement gave 12–17 ms per frame of render cost, with shadows the
  largest single cost. This does not match the 24–31 ms baseline below; the owner should confirm in a
  visible window.
- **New bug:** the `L` label toggle freezes labels on screen.

## Stage 1 procedural building prototype (18 Nov 2026)
See `docs/reviews/stage-1-procedural-buildings.md` and `docs/decisions/0004-procedural-building-generator.md`.

- **Scope:** 13 real OSM buildings (Grey's Monument, upper Grey Street, Blackett Street).
  - Profiles: 8 Grainger Classical, 4 Retail Shopfront and 1 Modern Infill.
  - Detail: 1,514 instanced windows, 33 doors, 89 shopfronts and 87 chimney stacks.
- **Inputs:** original footprints, heights, provenance and terrain are used unchanged.
- **Frame time (shadows on, 1280×960):**
  - walking view 15.8 ms (p95 19.8);
  - driving view 14.5 ms (p95 17.3);
  - oblique view 17.3 ms (p95 19.5).
- **Tests:** 36/36 TypeScript tests (15 new) and the build pass.
- **Limitations:** profile assignment rests on the heuristic stone zone and building type; flat roofs
  are used where OSM has no roof tag; curved corners have no windows.

## Blender pipeline proof of concept (19 Nov 2026)
See `docs/reviews/blender-poc-grainger-town.md` and `docs/BLENDER_PIPELINE.md`.

- **Install:** Blender 4.5.10 LTS (winget, owner approved).
- **Pipeline:** `tools/blender/`, run with `npm run assets:blender`, headless and deterministic.
- **Grainger Town building GLB:**
  - 16 × 14 m footprint, 13.6k triangles, 9 draw calls, 1.23 MB;
  - giant Corinthian pilasters, aedicules, dentil and modillion cornice, balustrades, two c.1900
    shopfronts, slate roof and ridge stacks.
- **Validation:**
  - Blender round-trip re-import;
  - Workbench render with backface culling;
  - Vitest GLB checks;
  - in-game rendering through `GLTFLoader`.
- **Cost:** about 2.6–3.8 ms per frame at walking distance on Iris Xe, versus about 2.2 ms for the
  generator's version.
- **Recommended use:** Blender for landmarks and generator kit parts. The generator stays the default.

## Bugs and blockers
- Overpass connection timeouts on one backend are mitigated by endpoint rotation.
- The EA WCS returns HTTP 429 to bursts; mitigated by pacing.
- Water piers render as pale mounds.
- Flat roofs dominate the look.
- The `L` label toggle leaves frozen labels on screen (found in the audit; not fixed).
- Large multi-height complexes (Civic Centre, Eldon Square) render as single blocks at the 90th-percentile height.

## Technical decisions
- See `docs/decisions/0003-runtime-map-format-and-heights.md`.
- The venv uses Python 3.13: the `py` launcher has no 3.11, and the `python` on PATH belongs to another
  tool's virtualenv.

## Time spent
Planned: 15–30 h (Phase 1)
Actual: not measured

## Lessons learned
- In this area OSM has almost no explicit heights (0.2%). LiDAR is what makes the massing believable.
- The DTM cannot set bridge deck heights where OSM bridge ways end on viaducts; the DSM is needed there.

## Next week's objectives
1. Owner review of the preview; fix any reported misalignment or gaps.
2. Infer pitched roofs from the LiDAR DSM (ridge orientation and height), labelled as inferred.
3. Hero landmarks: verified dimensions for the Tyne Bridge towers, the Central Station train shed and
   Grey's Monument, then begin Blender models.
4. Performance: road vertex reduction, building LOD and evaluating shadow cascades.

## Overall project status
In progress
