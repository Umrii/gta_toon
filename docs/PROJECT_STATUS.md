# Project Status

| Field | Value |
|---|---|
| Current release | Release 0: technical prototype → Release 1 groundwork |
| Current phase | Phase 1: geographic extraction (complete pending owner review); Phase 2 preview started |
| Current week | Week 02 (from 18 Nov 2026) |
| Completed milestones | Sprint 1 foundation (`55cb361`); Phase 1 OSM + LiDAR pipeline and real-geometry Newcastle preview (branch `feature/phase-1-newcastle-map-data`, not merged) |
| In progress | Owner review of the Newcastle preview |
| Blockers | None. Overpass was slow and intermittently unreachable (handled by endpoint rotation and caching). The EA WCS rate-limits bursts (handled by pacing). |
| Known critical bugs | None known |
| Latest stable commit | `main` @ `74b2cb3`; Phase 1 work is on the feature branch (see `git log`) |
| Latest playable demo URL | Local only: http://localhost:5173 (Newcastle preview), `?scene=test` for the Sprint 1 scene |
| Total hours invested | Not measured |
| Next milestone | Owner accepts the preview → Phase 2 realism pass (roof inference, hero landmarks, streetscape façades) |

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

## Owner checks

- [x] Confirm proposed map boundary and defer wider Gateshead; include full Tyne Bridge crossing.
- [x] Confirm real-world scale (1.0).
- [ ] Run the app and personally test orbit controls.
- [x] Run `python scripts/map-pipeline/extract_osm.py --check-config`. (Claude ran it on 18 Nov.)
- [x] Run extraction with `--confirm-boundary`. (Claude ran it on 18 Nov.)
- [ ] Open the Newcastle preview locally. Review presets 1–6 and the `H` height-source view.
- [ ] Decide whether generated `public/maps/` assets should stay uncommitted (current) or be published
      with ODbL/OGL attribution.
- [ ] Approve merge of `feature/phase-1-newcastle-map-data` into `main` and push.
