# TYNE CITY map pipeline

Turns OpenStreetMap and Environment Agency LiDAR data for the approved Newcastle
area into runtime assets for the browser preview.

```text
extract_osm.py ──► data/processed/osm/        (GeoJSON EPSG:4326, GeoPackage EPSG:27700, QA, manifest)
fetch_lidar.py ──► data/processed/lidar/      (1 m DTM + DSM mosaics, LiDAR manifest)
fetch_extras.py ──► data/processed/extras/    (OSM street furniture, Historic England listings)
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
python scripts/map-pipeline/fetch_extras.py --confirm-boundary # street furniture and listings, cached
python scripts/map-pipeline/build_runtime_map.py              # offline, about 40-60 s
python scripts/map-pipeline/validate_map.py                   # offline checks; non-zero exit on errors
python scripts/map-pipeline/report.py                         # writes docs/reports/ and docs/data-provenance/
python scripts/map-pipeline/landmark_refs.py                  # landmark footprints for Blender
python scripts/map-pipeline/audit_runtime_map.py              # offline QA audit -> data/processed/audit/phase1_audit.json
python -m unittest discover -s scripts/map-pipeline/tests      # unit tests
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

Tuning lives in `data/configs/city-build.json`. `--reuse-buildings` and `--reuse-streets` keep those outputs and
rebuild the rest.

- **Local frame:** origin at the configured point (see decision 0006), X east, Z south, Y metres above ODN, scale 1.0.
- **Terrain:** DTM averaged onto a 4 m grid. Bank heights are carried across water, which the game cuts out along the exact
  shoreline (`shore.json`). Narrow piers are lowered (`settle_banks`), and ground is kept under the roofs of buildings cut
  into slopes (`clear_roofs`). Quays are never lowered to suit a bridge.
- **Ground texture:** 1 m/px, with alpha 0 marking water.
- **Buildings** (`buildings.py`, `massing.py`): overlapping outlines are resolved and logged in
  `data/processed/overlap_audit.json`. Large footprints are split where LiDAR shows different heights.
- **Height priority:** OSM `height`; LiDAR; OSM storeys; building-type default. Decision 0006 lists the exceptions.
- **Roofs:** LiDAR plane fit, then OSM tags, then context for houses, otherwise flat.
- **Style** (`classify.py`): one of 11 profiles with source, reason and confidence. These are inferences.
- **Overrides:** `data/configs/building-overrides.json`; each needs a reason and a source.
- **Streets** (`streets.py`): surfaces, kerbs, markings, crossings and props in 128 m chunks. Props record `osm` or
  `inferred`.
- **Bridges** (`approaches.py`, `decks.py`): deck ends meet measured ground, raised approaches are followed along the
  LiDAR surface, and joined decks share one surface (`decks.json`).
- **Tunnels and archways** (`portals.py`): from OSM `tunnel` tags; sizes are inferred.
- **Walking network** (`pedestrian.py`, `ambient_anchors.py`): lines people can walk, bench places, pigeon spots, gull routes and
  perches, tuned in `data/configs/ambient-life.json`. The build runs it last; run `pedestrian.py` alone to redo only this part.
  `validate_pedestrian.py --write docs/reviews/pedestrian-validation.json` checks it against the vector map.
- **Checks:** `road_topology.py --label NAME` audits roads and paths; `sweep.py` checks buildings and street furniture
  against ground, water and roads. Both take `--maps DIR`.
- **Provenance:** `data/processed/building_provenance.json` holds the evidence for every volume.

## Attribution and licensing

- Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
- Contains LiDAR data © Environment Agency copyright and/or database right 2022. Open Government Licence v3.0.
- Listed building data © Historic England. Contains Ordnance Survey data © Crown copyright and database right.
  Open Government Licence v3.0.

The game shows all attributions on screen. Review ODbL share-alike obligations before publishing
derived databases or generated map assets.
