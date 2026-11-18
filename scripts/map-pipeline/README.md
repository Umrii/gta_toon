# TYNE CITY map pipeline

Turns OpenStreetMap and Environment Agency LiDAR data for the approved Newcastle
area into runtime assets for the browser preview.

```text
extract_osm.py ──► data/processed/osm/        (GeoJSON EPSG:4326, GeoPackage EPSG:27700, QA, manifest)
fetch_lidar.py ──► data/processed/lidar/      (1 m DTM + DSM mosaics, LiDAR manifest)
build_runtime_map.py ──► public/maps/newcastle-core/  (terrain, ground texture, buildings, roads, water, landmarks)
                     └─► data/processed/runtime_qa.{json,md}, building_heights.csv
```

All outputs are generated and gitignored (`data/raw/`, `data/processed/`, `public/maps/`).

## Approved area

`data/configs/newcastle-core.json` was approved by the project owner on 18 Nov 2026. It covers central
Newcastle (Monument, Grey Street, Haymarket, Central Station), the Quayside and the full Tyne Bridge
crossing, at real-world 1:1 scale. Wider Gateshead is deferred. Network scripts still need an explicit
`--confirm-boundary`.

## Setup (Windows)

Python 3.11–3.13 works. This machine's `py` launcher has 3.13 only, so the venv was built with it.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r scripts/map-pipeline/requirements.txt
```

Verified versions (18 Nov 2026): Python 3.13.7, OSMnx 2.1.2, GeoPandas 1.2.0, Shapely 2.2.0,
PyProj 3.8.0, rasterio 1.5.2, Pillow 13.0.0, NetworkX 3.7.

## Run

From the repository root, with the venv active:

```powershell
python scripts/map-pipeline/extract_osm.py --check-config     # no network
python scripts/map-pipeline/extract_osm.py --confirm-boundary  # Overpass, cached in data/raw/osm/cache
python scripts/map-pipeline/fetch_lidar.py --confirm-boundary  # EA WCS, cached in data/raw/lidar
python scripts/map-pipeline/build_runtime_map.py              # offline
python -m unittest discover -s scripts/map-pipeline/tests      # height-logic tests
```

Then `npm run dev` and open http://localhost:5173 (the Sprint 1 scene is at `?scene=test`).

## OSM extraction (`extract_osm.py`)

- **Queries (5 in total, cached):**
  - drive graph and walk graph (unsimplified, so each edge is one OSM way segment);
  - buildings plus `building:part`;
  - highways, railways and bridges;
  - parks, water, waterways and landmarks.
- **Endpoints:** each retry rotates through the Overpass endpoints listed in the config, because
  `overpass-api.de` round-robin has had an unreachable backend.
- **Layers:**
  - `buildings` and `building_parts` (kept separate);
  - `highways` and `highway_areas`;
  - `railways`, `bridges` and `tunnels`;
  - `parks`, `water` (polygons) and `waterways` (lines);
  - `landmarks`;
  - `drive_edges`/`drive_nodes` and `walk_edges`/`walk_nodes`.
- **Identifiers:** every feature keeps `osm_element_type`, `osm_id` and `osm_key` (e.g. `way/123`), plus
  all OSM tags (list values are stored as JSON strings).
- **Clipping:** buildings and parts are kept whole when their representative point is inside the bbox.
  Other layers are clipped.
- **Geometry repair:** invalid geometries go through `make_valid`. Repairs and drops are counted in
  `qa_report.json`/`.md`, together with tag coverage (height, levels, roof, material and colour),
  building-part association, highway attribute coverage and file sizes.

## LiDAR (`fetch_lidar.py`)

- **Datasets:** Environment Agency LIDAR Composite **DTM** 1 m and **DSM** 1 m (last return), from the
  Defra Data Services Platform WCS 2.0.1 (`GetCoverage` in EPSG:27700).
- **Request size:** 1 km × 1 km subsets are requested instead of whole 5 km tiles. The area falls in OS
  tiles NZ26NW, NZ26NE, NZ26SW and NZ26SE.
- **Download size:** 16 requests per dataset, about 67 MB each (uncompressed float32). The clipped
  outputs are about 21 MB (DTM) and 24 MB (DSM).
- **Rate limiting:** the service returns HTTP 429 to bursts. The script pauses between requests and
  backs off on failure.
- **Vertical reference:** metres above Ordnance Datum Newlyn. CRS: EPSG:27700. Surveys span
  2000–2022.
- **Licence:** Open Government Licence v3.0. Attribution: *© Environment Agency copyright and/or database
  right 2022. All rights reserved.*

## Runtime build (`build_runtime_map.py`)

Tuning lives in `data/configs/city-build.json`.

- **Local frame:**
  - origin at Grey's Monument (configured lat/lon projected to EPSG:27700);
  - X = east, Z = south, Y = metres above ODN, scale 1.0.
- **Terrain:** the DTM is cell-averaged onto a 6 m grid (`terrain.bin`, Float32, row 0 = north) and
  lowered 3 m under water polygons.
- **Ground texture (`ground.png`, 1.5 m/px):** rasterised from OSM parks, green space, pitches,
  railway land, pedestrian areas, platforms and water.
- **Buildings:**
  - Parts follow the Simple 3D Buildings rules. An outline whose parts cover at least 80% of it is not
    rendered; otherwise the outline minus its parts is rendered.
  - Near-identical footprints with overlapping vertical ranges are de-duplicated.
- **Height priority** (each building records `src` and `conf`):
  1. OSM `height` → `osm_height`, high (mapped value; not independently verified).
  2. `building:levels` × configurable storey height (+ roof height or levels) → `osm_levels_estimate`,
     medium.
  3. LiDAR: 90th percentile of DSM within the footprint (shrunk inward by 1 m) minus the footprint's
     5th-percentile DTM. Recorded as `lidar_estimate`, medium or low. It is rejected when fewer than
     half the pixels are more than 2.5 m above ground (vegetation, a building newer than the survey, or
     misalignment), when there are too few pixels, or when the height is implausible.
  4. Building-type fallback → `fallback_estimate`, low.
- **Roofs:** taken from `roof:shape`/`roof:height`/`roof:levels`/`roof:angle`/`roof:orientation`/
  `roof:direction`.
  - Gabled, hipped and skillion roofs are rendered on near-rectangular footprints; pyramidal and dome
    roofs on convex ones.
  - Everything else is flat. The reason is recorded in `building_heights.csv`.
- **Façade material:** comes from `building:material` when tagged. Otherwise a heuristic (`ms`
  starts with `heuristic_`) based on building type, height and an approximate Grainger Town zone.
  `building:colour` and `roof:colour` are used when tagged.
- **Roads and rail:**
  - Width comes from `width`, then `lanes` × 3.25 m, then a class estimate. The source is recorded in
    `ws`.
  - Tunnels and negative layers are skipped.
  - Bridge ways are chained; deck elevations are taken from the DTM where each chain meets the ground
    and interpolated along the chain.
- **Hero placeholders:** the Tyne Bridge arch and Grey's Monument use published dimensions (see config
  `heroes`), placed from OSM geometry. They are silhouette stand-ins, not measured models.

## Attribution and licensing

- Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
- Contains LiDAR data © Environment Agency copyright and/or database right 2022. Open Government Licence v3.0.

The preview shows both attributions on screen. Review ODbL share-alike obligations before publishing
derived databases or generated map assets.
