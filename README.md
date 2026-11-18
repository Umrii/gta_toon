# TYNE CITY

A browser-based, single-player open-world 3D game set in a recreation of Newcastle upon Tyne.
Original IP, built with Three.js and TypeScript. The full specification is in
[TYNE_CITY_SPEC.md](TYNE_CITY_SPEC.md).

**Current state:** Phase 1. The browser preview shows central Newcastle built from real OpenStreetMap
footprints and roads, Environment Agency LiDAR terrain and building heights, the River Tyne and
placeholder hero landmarks. There is no player or vehicle yet.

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

Python tests: `.venv\Scripts\python -m unittest discover -s scripts/map-pipeline/tests`.

## Newcastle preview controls

| Input | Action |
| --- | --- |
| Left-drag / right-drag / wheel | Orbit / pan / zoom |
| `1`–`6` | Grey's Monument, Grey Street, Northumberland Street, Central Station, Quayside & Tyne Bridge, overview |
| `H` | Colour buildings by height source (green OSM height, blue levels estimate, amber LiDAR, red fallback) |
| `L` / `B` / `T` | Toggle labels / toggle buildings / top-down view |

`?scene=test` opens the Sprint 1 placeholder scene.

## Project layout

```text
src/
  app/config.ts          Central tuning values (loop, rendering, map)
  core/                  Game loop, logging
  rendering/Renderer.ts  WebGL renderer, camera and resize handling
  city/                  Map loader, terrain, buildings, roads, landmarks, façade textures, scene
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

Both are credited on screen in the preview.
