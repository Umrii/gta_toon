# Stage 1: procedural building visual prototype

**Date:** 18 November 2026
**Branch:** `feature/phase-1-newcastle-map-data`. Uncommitted, not pushed or merged.
**Decision record:** [0004](../decisions/0004-procedural-building-generator.md)

## What changed

The 13 OSM buildings around Grey's Monument and upper Grey Street are now generated with real façade
geometry instead of textured boxes:
- recessed windows with stone surrounds, sills, hoods and pediments;
- painted sashes with glazing bars;
- panelled doors with fanlights and steps;
- shopfronts with fascias, pilasters, stall risers, mullions and glazed doors;
- string courses, plinths, giant-order pilasters, main cornices, parapets with coping, balustrades and
  chimney stacks.

They use the original footprints, the existing LiDAR/OSM heights and their provenance, the existing
terrain, and the existing world origin.

**How to view it:** run `npm run dev` and press:
- `7` for walking height on Grey Street;
- `8` for driving height on Blackett Street;
- `9` for an oblique view.

**QA override:** in development, `?profile=victorian_brick`, `?profile=modern_infill`,
`?profile=retail_shopfront` or `?profile=grainger_classical` forces one profile on all 13 buildings.
This is for visual QA only.

## Evidence

Screenshots are in [`docs/assets/stage-1-buildings/`](../assets/stage-1-buildings/). Captures are
800×600, scaled down from the 1280×960 viewport.

| File | View |
|---|---|
| `01-street-level-walking-grey-street.jpg` | Eye height (1.7 m) on Grey Street, looking north to the Monument |
| `02-street-level-driving-blackett-street.jpg` | Driving height (2.6 m) on Blackett Street |
| `03-oblique-prototype-area.jpg` | Oblique view of all 13 buildings, with the Phase 1 extrusion around them |
| `04-several-buildings-central-exchange.jpg` | Several buildings together: Central Exchange and its neighbours |
| `05-facade-closeup-grey-street.jpg` | Close-up: sashes, surrounds, pilasters and shopfronts |
| `06-qa-override-victorian-brick.jpg` | **QA override:** every building forced to Victorian Brick. This is not the real classification. |
| `07-qa-override-modern-infill.jpg` | **QA override:** every building forced to Modern Infill. This is not the real classification. |

### Generated buildings

| OSM id | Name | Profile (reason) | Height (source, confidence) | Storeys | Windows | Doors | Shopfronts | Party edges |
|---|---|---|---|---:|---:|---:|---:|---:|
| way/30033443 | Central Exchange | Grainger Classical (stone, heuristic zone) | 20.2 m (LiDAR, medium) | 6 | 236 | 9 | 9 | 0 |
| way/142322457 | END. | Grainger Classical | 20.1 m (LiDAR, medium) | 6 | 84 | 0 | 4 | 1 |
| way/142322459 | – | Grainger Classical | 18.5 m (LiDAR, medium) | 4 | 78 | 0 | 5 | 1 |
| way/142322461 | – | Grainger Classical | 20.7 m (LiDAR, medium) | 6 | 237 | 2 | 9 | 2 |
| way/145923747 | Brunswick Methodist Church | Grainger Classical | 16.0 m (LiDAR, medium) | 3 | 37 | 5 | 0 | 2 |
| way/145923753 | Waterstones | Grainger Classical | 25.9 m (LiDAR, medium) | 8 | 151 | 1 | 4 | 0 |
| way/1319301579 | – | Grainger Classical | 22.0 m (LiDAR, medium) | 5 | 125 | 3 | 3 | 1 |
| way/1319690123 | – | Grainger Classical | 18.7 m (LiDAR, medium) | 4 | 23 | 3 | 2 | 2 |
| way/145923746 | Monument Mall | Retail Shopfront (`building=retail`) | 19.1 m (LiDAR, medium) | 5 | 276 | 6 | 25 | 0 |
| way/351503494 | – | Retail Shopfront (`building=commercial`) | 18.7 m (LiDAR, medium) | 5 | 92 | 0 | 8 | 5 |
| way/351503495 | – | Retail Shopfront (`building=commercial`) | 14.7 m (LiDAR, medium) | 4 | 45 | 0 | 7 | 3 |
| way/1319301580 | – | Retail Shopfront (`building=commercial`) | 22.8 m (LiDAR, medium) | 6 | 130 | 0 | 9 | 1 |
| way/132648851 | Pearl Assurance House | Modern Infill (OSM `building:material=concrete`) | 29.7 m (OSM levels, medium) | 9 | 32 ribbon bands | 4 | 4 glazed | 0 |

In total there are 1,514 instanced windows, 33 doors, 89 shopfronts or glazed ground floors, 32 ribbon
bands, 87 chimney stacks and 18 party walls.

### Triangles, draw calls and frame time (shadows on)

**Method:** same as the Phase 1 audit, in the Claude in-app browser (Chromium, ANGLE/D3D11, Intel Iris
Xe) at 1280×960 and DPR 1.
- **What is timed:** CPU submit plus GPU completion per frame (forced with a 1-pixel `readPixels`).
- **Samples:** 10 warm-up frames, then 120 measured frames per view.
- **Shadows:** on, using a 2048² PCF map.
- **Not measured:** the presented frame rate in a visible window, because the pane was hidden.

| View | Avg ms | Median | p95 | FPS (1000/avg) | Draw calls | Triangles | Without prototype meshes* | Shadows off |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 7 Walking (Grey St) | 15.8 | 15.4 | 19.8 | 63 | 60 | 1.09M | 12.0 ms | 10.8 ms |
| 8 Driving (Blackett St) | 14.5 | 14.1 | 17.3 | 69 | 58 | 1.09M | 10.9 ms | 9.8 ms |
| 9 Oblique | 17.3 | 17.1 | 19.5 | 58 | 60 | 1.09M | 14.0 ms | 11.4 ms |
| 1 Grey's Monument | 19.2 | 18.6 | 24.4 | 52 | 60 | 1.09M | 13.6 ms | 11.6 ms |
| 2 Grey Street | 15.2 | 15.1 | 16.8 | 66 | 60 | 1.09M | 12.6 ms | 10.0 ms |
| 6 Overview | 19.8 | 19.0 | 24.9 | 51 | 70 | 1.11M | 17.3 ms | 12.4 ms |

\* The prototype's meshes hidden, leaving a hole where the 13 buildings were. This bounds the
prototype's cost.

The Phase 1 audit measured 12.3–17.0 ms on the same views without the prototype.

**Prototype geometry:**

| Item | Amount |
|---|---|
| Merged geometry | 70k triangles in 7 meshes, 11.2 MB of vertex data |
| Instanced window kits | 185k triangles from 1,514 instances in 9 meshes; 63 KB of kit geometry and 337 KB of instance data |
| Added draw calls | 25 (16 main pass, 9 shadow pass) |
| City build time | 0.7–1.3 s, including the generator |
| JS heap | 88 MB |

**Findings:**
- Shadows remain the largest single cost (4–7 ms).
- Every view shows the same 1.09M triangles. The prototype's merged and instanced meshes span the whole
  area, so frustum culling never drops them.
- Distance LOD for kits and per-block chunking are needed before city-wide use. No optimisation was
  done in this task.

## Validation

- **Build:** `npm run build` passes (strict `tsc` + Vite).
- **TypeScript tests:** `npm test` gives 36/36 (21 existing + 15 new in `tests/unit/buildings.test.ts`).
  The new tests cover:
  - profile rules;
  - storey fitting;
  - aligned window rows with no overlaps;
  - party walls and determinism;
  - wall geometry on or inside the footprint;
  - outward façade normals;
  - clockwise footprints;
  - pitched roofs;
  - right-handed instance matrices;
  - chimneys for non-classical profiles.
- **Python tests:** 10/10 pass (unchanged).
- **Browser:** checked in the Claude in-app browser.
  - No console errors.
  - Presets 7–9 work.
  - The QA overrides for all four profiles work.
  - The `H` height-source view still colours the prototype by source; window kits are hidden in that
    mode.
- **Bug found and fixed:** chimneys were only generated for the classical profile. A regression test now
  covers it.
- **Not done:** manual walkthrough by the owner.

## Limitations

### Building metadata and façade classification
- **Profile assignment:**
  - Every building in the area except Pearl Assurance House has `stone` from the Phase 1
    historic-core *heuristic*, not from an OSM tag.
  - Profiles therefore come from building type and that heuristic. Nothing has been checked against
    listing records or photographs.
  - No building in the area classifies as Victorian Brick. That profile is only visible through the QA
    override.
- **Block outlines:** OSM maps most Grainger Town blocks as single outlines (300–3,500 m²). The
  frontage units that split them into separate buildings are a deterministic visual heuristic; real plot
  boundaries are not surveyed.
- **Shared floor lines:** units within one outline share a cornice line, and storeys within one unit
  share floor lines.
- **Retail profile:**
  - `building=commercial` puts Grainger Town blocks on Grainger Street and Blackett Street into the
    Retail Shopfront profile. In reality they have classical upper floors.
  - Monument Mall (`building=retail`) gets a traditional shopfront treatment and chimney stacks, which
    may not match the real building.
- **Levels:** all prototype heights except one are LiDAR estimates, and levels are estimated from
  height (`lvs=estimated_from_height`). Window rows are therefore inferred, not counted.
- **Church:** Brunswick Methodist Church gets the classical profile with ordinary windows. A church
  needs bespoke modelling.

### Geometry
- **Curves:** curved corners, such as Central Exchange's rounded end, are made of OSM segments of 1–2 m.
  They get dressed stone, cornice and string courses but no windows, because no segment fits one.
- **Roofs:** flat roofs are used where OSM has no `roof:shape`, which is every prototype building. Many
  Grainger Town roofs are really pitched slate behind the parapet. Inferring roofs from LiDAR is still
  a Phase 2 task.
- **Single-sided walls:** a camera placed inside a building sees through its walls.
- **Corners:** at non-right-angled corners, cornice and coping boxes overlap slightly. A tiny per-edge
  height offset prevents z-fighting, but small notches can appear at very acute corners.
- **Scope:** the Phase 1 extrusion still surrounds the prototype, so the contrast in style is visible
  at the area's edge (screenshot 03). The `L` label-toggle bug from the audit is not fixed here.

## Files

**New files:**
- `src/city/buildings/profiles.ts`: the four profiles, palettes and classification rules.
- `src/city/buildings/facadeLayout.ts`: pure layout of storeys, bays, frontage units and openings.
- `src/city/buildings/facadeGeometry.ts`: edge frame, boxes, pediments, walls with holes, reveals.
- `src/city/buildings/windowKits.ts`: instanced window kits and right-handed instance matrices.
- `src/city/buildings/ProceduralBuildingGenerator.ts`: the generator.
- `src/city/buildings/SurfaceTextures.ts`: procedural ashlar, brick, render and concrete textures.
- `tests/unit/buildings.test.ts`: the 15 new tests.
- `docs/decisions/0004-procedural-building-generator.md`, this report, and
  `docs/assets/stage-1-buildings/*.jpg`.

**Modified files:**
- `src/city/BuildingBuilder.ts`: the roof code is now exported as `roofSurface` and `emitPitchedRoof`,
  with unchanged behaviour.
- `src/city/NewcastleScene.ts`:
  - routes buildings in the prototype area to the generator;
  - adds the shared palette materials and instanced meshes;
  - handles the `H` and `B` toggles for the prototype;
  - adds presets 7–9.
- `src/app/config.ts`: `map.procedural` (enabled flag and area).
- `src/main.ts`: passes the area, adds the development-only `?profile=` override, and logs generator
  statistics.
- `README.md`, `docs/PROJECT_STATUS.md` and `docs/weekly-reports/week-02.md`.

## Recommended next step

1. Owner review of screenshots 01–05 in a visible browser, including the frame-rate counter.
2. If the look is accepted, the next task is to apply the generator along the rest of Grey Street. That
   needs:
   - window kits that switch off with distance;
   - per-block chunking, so frustum culling works;
   - per-building classification overrides, recorded with sources (for example Historic England listing
     entries), for landmark frontages.
