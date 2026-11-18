"""Fetch Environment Agency 1 m LiDAR Composite DTM and DSM for the approved area.

Uses the Defra Data Services Platform WCS 2.0.1 endpoints, requesting 1 km x 1 km
subsets in EPSG:27700 so only the approved area is downloaded (rather than whole
5 km OS tiles). Responses are cached under data/raw/lidar/ (gitignored) and reused.

    python scripts/map-pipeline/fetch_lidar.py --confirm-boundary

Outputs:
    data/processed/lidar/dtm_1m.tif, dsm_1m.tif   mosaics clipped to the bbox envelope
    data/processed/lidar/lidar_manifest.json      provenance, tiles, sizes, stats

Licence: Open Government Licence v3.0.
Attribution: © Environment Agency copyright and/or database right 2022. All rights reserved.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
import requests
from pyproj import Transformer
from rasterio.merge import merge

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT / "data" / "configs" / "newcastle-core.json"
RAW_DIR = ROOT / "data" / "raw" / "lidar"
OUT_DIR = ROOT / "data" / "processed" / "lidar"
LOG = logging.getLogger("tyne_city.fetch_lidar")

DATASETS = {
    "dtm": {
        "title": "LIDAR Composite Digital Terrain Model (DTM) - 1m",
        "record": "https://environment.data.gov.uk/dataset/13787b9a-26a4-4775-8523-806d13af58fc",
        "wcs": "https://environment.data.gov.uk/geoservices/datasets/13787b9a-26a4-4775-8523-806d13af58fc/wcs",
        "coverage": "13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m",
    },
    "dsm": {
        "title": "LIDAR Composite Digital Surface Model (DSM) - 1m (last return)",
        "record": "https://environment.data.gov.uk/dataset/9ba4d5ac-d596-445a-9056-dae3ddec0178",
        "wcs": "https://environment.data.gov.uk/geoservices/datasets/9ba4d5ac-d596-445a-9056-dae3ddec0178/wcs",
        "coverage": "9ba4d5ac-d596-445a-9056-dae3ddec0178__Lidar_Composite_Elevation_LZ_DSM_1m",
    },
}
TILE = 1000  # metres per WCS request
REQUEST_PAUSE_S = 2.0
USER_AGENT = "tyne-city-map-pipeline/0.1 (open-source game map pipeline)"


def os_grid_tile_5km(easting: float, northing: float) -> str:
    """Name of the OS National Grid 5 km tile (e.g. NZ26SW) containing a point."""
    e100, n100 = int(easting // 100_000), int(northing // 100_000)
    # Standard OS letter scheme (500 km and 100 km squares, 'I' omitted).
    letters = "ABCDEFGHJKLMNOPQRSTUVWXYZ"
    l1 = (19 - n100) - (19 - n100) % 5 + (e100 + 10) // 5
    l2 = (19 - n100) * 5 % 25 + e100 % 5
    first, second = letters[l1], letters[l2]
    e10, n10 = int(easting % 100_000 // 10_000), int(northing % 100_000 // 10_000)
    quadrant = ("N" if northing % 10_000 >= 5_000 else "S") + ("E" if easting % 10_000 >= 5_000 else "W")
    return f"{first}{second}{e10}{n10}{quadrant}"


def projected_envelope(cfg: dict[str, Any]) -> tuple[int, int, int, int]:
    bbox = cfg["bbox"]
    t = Transformer.from_crs("EPSG:4326", "EPSG:27700", always_xy=True)
    xs, ys = [], []
    for lon in (bbox["west"], bbox["east"]):
        for lat in (bbox["south"], bbox["north"]):
            x, y = t.transform(lon, lat)
            xs.append(x)
            ys.append(y)
    return (math.floor(min(xs)), math.floor(min(ys)), math.ceil(max(xs)), math.ceil(max(ys)))


def fetch_tile(kind: str, e0: int, n0: int, session: requests.Session) -> Path:
    path = RAW_DIR / kind / f"{kind}_{e0}_{n0}.tif"
    if path.exists() and path.stat().st_size > 1000:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    ds = DATASETS[kind]
    params = [
        ("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"),
        ("CoverageId", ds["coverage"]), ("format", "image/tiff"),
        ("subset", f"E({e0},{e0 + TILE})"), ("subset", f"N({n0},{n0 + TILE})"),
    ]
    for attempt in range(1, 6):
        time.sleep(REQUEST_PAUSE_S)  # be polite: the service rate-limits bursts (HTTP 429)
        try:
            response = session.get(ds["wcs"], params=params, timeout=120)
            if response.status_code == 200 and response.headers.get("content-type", "").startswith("image/tiff"):
                path.write_bytes(response.content)
                return path
            LOG.warning("%s %s,%s: HTTP %s (attempt %s)", kind, e0, n0, response.status_code, attempt)
        except requests.RequestException as exc:
            LOG.warning("%s %s,%s failed: %s (attempt %s)", kind, e0, n0, type(exc).__name__, attempt)
        time.sleep(15 * attempt)
    raise RuntimeError(f"Could not fetch {kind} tile {e0},{n0}")


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--confirm-boundary", action="store_true")
    args = parser.parse_args()
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    if not args.confirm_boundary or not cfg.get("owner_approved_for_extraction"):
        raise SystemExit("Blocked: requires owner-approved config and --confirm-boundary.")

    west, south, east, north = projected_envelope(cfg)
    os_tiles = sorted({os_grid_tile_5km(e, n) for e in (west, east) for n in (south, north)}
                      | {os_grid_tile_5km((west + east) / 2, (south + north) / 2)})
    LOG.info("Envelope EPSG:27700: E %s-%s, N %s-%s; OS 5 km tiles: %s", west, east, south, north, os_tiles)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    started = time.perf_counter()
    report: dict[str, Any] = {"datasets": {}}
    for kind in DATASETS:
        paths = []
        for e0 in range(west - west % TILE, east, TILE):
            for n0 in range(south - south % TILE, north, TILE):
                paths.append(fetch_tile(kind, e0, n0, session))
        sources = [rasterio.open(p) for p in paths]
        try:
            mosaic, transform = merge(sources, bounds=(west, south, east, north), nodata=-9999.0)
            nodata_in = sources[0].nodata
            profile = sources[0].profile
        finally:
            for src in sources:
                src.close()
        band = mosaic[0].astype("float32")
        band[(band < -1000) | (band > 10_000)] = np.nan
        if nodata_in is not None:
            band[band == np.float32(nodata_in)] = np.nan
        out = OUT_DIR / f"{kind}_1m.tif"
        profile.update(driver="GTiff", height=band.shape[0], width=band.shape[1], transform=transform,
                       dtype="float32", nodata=np.nan, compress="deflate", predictor=3, tiled=True,
                       count=1, crs="EPSG:27700")
        with rasterio.open(out, "w", **profile) as dst:
            dst.write(band, 1)
        valid = np.isfinite(band)
        raw_bytes = sum(p.stat().st_size for p in paths)
        report["datasets"][kind] = {
            **{k: v for k, v in DATASETS[kind].items()},
            "requests": len(paths),
            "downloaded_bytes": raw_bytes,
            "output": str(out.relative_to(ROOT)),
            "output_bytes": out.stat().st_size,
            "shape": list(band.shape),
            "valid_percent": round(100 * float(valid.mean()), 2),
            "min_m": round(float(np.nanmin(band)), 2),
            "max_m": round(float(np.nanmax(band)), 2),
            "mean_m": round(float(np.nanmean(band)), 2),
        }
        LOG.info("%s: %s requests, %.1f MB downloaded, %.2f%% valid, %.1f..%.1f m",
                 kind, len(paths), raw_bytes / 1e6, report["datasets"][kind]["valid_percent"],
                 report["datasets"][kind]["min_m"], report["datasets"][kind]["max_m"])

    report.update({
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
        "seconds": round(time.perf_counter() - started, 1),
        "crs": "EPSG:27700",
        "vertical_reference": "Ordnance Datum Newlyn (ODN), metres; OSTN15/OSGM15 per dataset record",
        "resolution_m": 1.0,
        "envelope_27700": {"west": west, "south": south, "east": east, "north": north},
        "os_5km_tiles_covering_area": os_tiles,
        "survey_period": "Composite of surveys 6 June 2000 to 2 April 2022 (per dataset record)",
        "licence": "Open Government Licence v3.0",
        "attribution": "© Environment Agency copyright and/or database right 2022. All rights reserved.",
        "notes": [
            "DSM is the last-return composite: buildings, vegetation and vehicles are included.",
            "Composite surveys pre-date April 2022; newer buildings will not appear in the DSM.",
            "Downloaded via WCS 2.0.1 GetCoverage subsets instead of whole 5 km tiles.",
        ],
    })
    (OUT_DIR / "lidar_manifest.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    LOG.info("LiDAR complete in %.1fs", time.perf_counter() - started)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
