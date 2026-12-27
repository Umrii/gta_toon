"""Fill two genuine data gaps for the approved boundary, and recover street points from the local cache.

- Street points (crossings, signals, lamps, bus stops): already downloaded by extract_osm.py but dropped
  because that layer keeps lines only. Read back from data/raw/osm/cache; no network.
- Trees, benches, bins, bollards: one small Overpass query (never requested before).
- Listed buildings: Historic England NHLE points (Open Government Licence v3.0), one paged query.

Raw responses are cached in data/raw/extras and never re-requested unless --refresh is given.
Usage: python scripts/map-pipeline/fetch_extras.py --confirm-boundary
"""
from __future__ import annotations

import argparse
import json
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import requests
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/extras"
OUT = ROOT / "data/processed/extras"
NHLE = ("https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/arcgis/rest/services/"
        "National_Heritage_List_for_England_NHLE_v02_VIEW/FeatureServer/0/query")
AGENT = {"User-Agent": "map-pipeline/1.0"}
STREET = {"highway": {"crossing", "traffic_signals", "street_lamp", "bus_stop", "stop", "give_way", "mini_roundabout"}}


def cached(name: str, refresh: bool, fetch) -> dict:
    path = RAW / name
    if path.exists() and not refresh:
        return json.loads(path.read_text(encoding="utf-8"))
    data = fetch()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")
    return data


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--confirm-boundary", action="store_true")
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()
    cfg = json.loads((ROOT / "data/configs/newcastle-core.json").read_text(encoding="utf-8"))
    if not (args.confirm_boundary and cfg["owner_approved_for_extraction"]):
        raise SystemExit("Pass --confirm-boundary (approved boundary only).")
    bb = cfg["bbox"]
    w, s, e, n = bb["west"], bb["south"], bb["east"], bb["north"]
    to_bng = Transformer.from_crs(4326, 27700, always_xy=True)
    points: dict[int, dict] = {}

    def add(el: dict, origin: str) -> None:
        if el.get("type") != "node" or not el.get("tags") or not (w <= el["lon"] <= e and s <= el["lat"] <= n):
            return
        t = el["tags"]
        kind = None
        if t.get("highway") in STREET["highway"]:
            kind = t["highway"]
        elif t.get("natural") == "tree":
            kind = "tree"
        elif t.get("amenity") in {"bench", "waste_basket"}:
            kind = t["amenity"]
        elif t.get("barrier") == "bollard":
            kind = "bollard"
        if kind:
            x, y = to_bng.transform(el["lon"], el["lat"])
            keep = {k: t[k] for k in ("crossing", "crossing:markings", "shelter", "name", "leaf_type", "height") if k in t}
            points[el["id"]] = {"id": f"node/{el['id']}", "k": kind, "e": round(x, 2), "n": round(y, 2), "src": origin, **keep}

    for f in sorted((ROOT / "data/raw/osm/cache").glob("*.json")):
        data = json.loads(f.read_text(encoding="utf-8"))
        for el in data.get("elements", []) if isinstance(data, dict) else []:
            add(el, "osm_cache")

    box = f"({s},{w},{n},{e})"
    query = (f"[out:json][timeout:60];(node[natural=tree]{box};node[amenity~'^(bench|waste_basket)$']{box};"
             f"node[barrier=bollard]{box};node[highway=street_lamp]{box};);out body;")

    def overpass() -> dict:
        last = None
        for ep in cfg["overpass"]["endpoints"]:
            try:
                r = requests.post(f"{ep}/interpreter", data={"data": query}, headers=AGENT, timeout=(10, 70))
                r.raise_for_status()
                return r.json()
            except requests.RequestException as exc:
                last = exc
                time.sleep(3)
        raise SystemExit(f"Overpass unavailable: {last}")

    for el in cached("overpass_street_points.json", args.refresh, overpass)["elements"]:
        add(el, "osm_extras")

    def nhle() -> dict:
        feats, offset = [], 0
        while True:
            r = requests.get(NHLE, headers=AGENT, timeout=(10, 40), params={
                "where": "1=1", "geometry": f"{w},{s},{e},{n}", "geometryType": "esriGeometryEnvelope", "inSR": 4326,
                "outFields": "ListEntry,Name,Grade,ListDate", "outSR": 27700, "f": "json", "resultOffset": offset, "resultRecordCount": 1000})
            r.raise_for_status()
            page = r.json()
            if "error" in page:
                raise SystemExit(f"NHLE query failed: {page['error']}")
            feats += page["features"]
            if not page.get("exceededTransferLimit"):
                return {"features": feats}
            offset += len(page["features"])

    listed = []
    for ft in cached("nhle_listed_buildings.json", args.refresh, nhle)["features"]:
        a, g = ft["attributes"], ft["geometry"]
        x, y = (g["x"], g["y"]) if "x" in g else g["points"][0][:2]
        listed.append({"entry": a["ListEntry"], "name": a["Name"], "grade": a["Grade"], "e": round(x, 1), "n": round(y, 1)})

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "street_points.json").write_text(json.dumps(sorted(points.values(), key=lambda p: p["id"])), encoding="utf-8")
    (OUT / "listed_buildings.json").write_text(json.dumps(sorted(listed, key=lambda p: p["entry"])), encoding="utf-8")
    manifest = {
        "retrieved_at": datetime.now(timezone.utc).isoformat(), "bbox": bb,
        "street_points": {"counts": dict(Counter(p["k"] for p in points.values())), "licence": "ODbL 1.0, © OpenStreetMap contributors"},
        "listed_buildings": {"count": len(listed), "grades": dict(Counter(p["grade"] for p in listed)), "source": NHLE,
                             "licence": "Open Government Licence v3.0. © Historic England. Contains Ordnance Survey data © Crown copyright and database right."},
    }
    (OUT / "extras_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
