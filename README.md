# TYNE CITY

A browser-based, single-player open-world 3D game set in a recreation of Newcastle upon Tyne.
Original IP, built with Three.js and TypeScript. The full specification is in
[TYNE_CITY_SPEC.md](TYNE_CITY_SPEC.md).

**Current state:** you can walk around a streamed 3.2 x 3.4 km central Newcastle built from OpenStreetMap and
Environment Agency LiDAR, with twelve Blender-made landmarks, street surfaces and furniture. There are no vehicles,
missions or characters beyond the player. Building appearance is inferred, not a record of the real façades.

## Requirements

- Node.js 20.19+ or 22.12+ (developed on Node 24.18, npm 12.0)
- Python 3.11–3.13 for the map pipeline
- A current Chrome or Edge browser

## Setup

```bash
npm install
```

Generate the map data once. It is not committed. Full details are in
[scripts/map-pipeline/README.md](scripts/map-pipeline/README.md).

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python -m pip install -r scripts/map-pipeline/requirements.txt
.\.venv\Scripts\python scripts/map-pipeline/extract_osm.py --confirm-boundary
.\.venv\Scripts\python scripts/map-pipeline/fetch_lidar.py --confirm-boundary
.\.venv\Scripts\python scripts/map-pipeline/fetch_extras.py --confirm-boundary
.\.venv\Scripts\python scripts/map-pipeline/build_runtime_map.py
```

## Commands

| Command             | What it does                                             |
| ------------------- | -------------------------------------------------------- |
| `npm run dev`       | Start the Vite dev server at http://localhost:5173       |
| `npm run build`     | Type-check with strict TypeScript, then build to `dist/` |
| `npm run preview`   | Serve the production build locally                       |
| `npm run test`      | Run unit tests once (Vitest)                             |
| `npm run typecheck` | Type-check only                                          |
| `npm run assets:blender` | Rebuild Blender assets headless (needs Blender 4.5 LTS; see `docs/BLENDER_PIPELINE.md`) |

Python tests: `.venv\Scripts\python -m unittest discover -s scripts/map-pipeline/tests`.

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D`, `Shift`, `Space` | Walk, run, jump |
| Click, then mouse; wheel | Look; camera distance |
| `M` | City map with your position (drag, wheel, `C` to find yourself; `M` or `Esc` closes) |
| `P` / `R` | Pause / reset the player |
| `1`-`9` | City views (free camera); `F` returns to walking |
| `H` / `L` / `B` / `T` | In city views: height sources / labels / buildings / top-down |
| `Q` / `I` | Quality (low, medium, high) / debug readout |

Address options: `?quality=low|medium|high`, `?scene=assets` (Blender asset gallery), `?scene=test` (Sprint 1 scene).

## Project layout

```text
src/
  app/config.ts          Central tuning values (loop, rendering, map)
  core/                  Game loop, logging
  rendering/Renderer.ts  WebGL renderer, camera and resize handling
  city/                  Map loader, terrain, props, landmarks, scene
  city/buildings/        Procedural façade generator and profiles
  city/stream/           Chunks, levels of detail, streets, bridges, quays (web workers)
  city/render/           Shared city material and texture layers
  game/                  Player, camera, physics, HUD
  world/TestScene.ts     Sprint 1 placeholder scene
scripts/map-pipeline/    OSM extraction, LiDAR fetch, runtime map build, height logic + tests
data/configs/            Approved boundary and build tuning
tests/unit/              Vitest unit tests
docs/                    Status, weekly reports, decision records, screenshots
```

## Licensing and attribution

Code and procedural content are original. Map data:

- © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
- Contains LiDAR data © Environment Agency copyright and/or database right 2022. All rights reserved.
  Open Government Licence v3.0.
- Listed building data © Historic England. Contains Ordnance Survey data © Crown copyright and database right.
  Open Government Licence v3.0.

All are credited on screen in the preview.
