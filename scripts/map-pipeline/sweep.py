"""City-wide geometry sweep: buildings against ground, street furniture against walls, water, roads and decks.

    .venv/Scripts/python scripts/map-pipeline/sweep.py [--maps DIR]
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon

ROOT = Path(__file__).resolve().parents[2]


def sampler(maps: Path, t: dict):
    y = np.fromfile(maps / "terrain.bin", "<f4").reshape(t["nz"], t["nx"])

    def at(x: float, z: float) -> float:
        u, v = np.clip((x - t["x0"]) / t["spacing"], 0, t["nx"] - 1.001), np.clip((z - t["z0"]) / t["spacing"], 0, t["nz"] - 1.001)
        i, j = int(u), int(v)
        a, b, c, d = y[j, i], y[j, i + 1], y[j + 1, i], y[j + 1, i + 1]
        fx, fz = u - i, v - j
        return float(a + (d - c) * fx + (c - a) * fz if fz >= fx else a + (b - a) * fx + (d - b) * fz)
    return at


def main() -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--maps", default="public/maps/newcastle-core")
    maps = ROOT / ap.parse_args().maps
    load = lambda n: json.loads((maps / n).read_text(encoding="utf-8"))
    t = load("manifest.json")["terrain"]
    at, recs, props, roads = sampler(maps, t), load("buildings.json"), load("props.json"), load("roads.json")
    out: dict = {"buried": [], "floating": [], "partly_buried": []}
    shapes = []
    for r in recs:
        p = Polygon(np.reshape(r["p"][0], (-1, 2)), [np.reshape(h, (-1, 2)) for h in r["p"][1:] if len(h) >= 6])
        p = p if p.is_valid else p.buffer(0)
        shapes.append(p)
        if r["mh"] > 0.5 or p.is_empty or p.area < 12:
            continue
        ring = shapely.segmentize(p.exterior, 4)
        g = np.array([at(x, z) for x, z in ring.coords])
        top = r["b"] + r["h"]
        inside = p.representative_point()
        mid = at(inside.x, inside.y)
        share = float((g > top - 0.5).mean())
        row = {"id": r["id"], "x": round(inside.x), "z": round(inside.y), "h": r["h"], "area": round(p.area), "ground_over_roof_m": round(max(mid, float(np.median(g))) - top, 1)}
        if share > 0.5 or mid > top:
            out["buried"].append(row)
        elif share > 0.12:
            out["partly_buried"].append(row)
        elif r["b"] - float(g.min()) > 0.6:
            out["floating"].append({**row, "gap_m": round(r["b"] - float(g.min()), 1)})
    solid = [s for s, r in zip(shapes, recs) if r["mh"] < 2.2]
    tree = shapely.STRtree(solid)
    water = shapely.union_all([Polygon(np.reshape(w["p"][0], (-1, 2))).buffer(0).difference(shapely.union_all([Polygon(np.reshape(h, (-1, 2))).buffer(0) for h in w["p"][1:]] or [Polygon()])) for w in load("water.json")])
    drive = [(LineString(np.reshape(w["p"], (-1, 2))), w["w"] / 2) for w in roads if w["kind"] == "road" and not w.get("b") and len(w["p"]) >= 4 and w["c"] not in ("footway", "path", "cycleway", "steps", "pedestrian", "bridleway", "track")]
    dt = shapely.STRtree([l for l, _ in drive])
    bad: Counter = Counter()
    where = {}
    for q in props:
        pt = Point(q["x"], q["z"])
        issue = None
        if len(tree.query(pt, predicate="intersects")):
            issue = "in_building"
        elif water.intersects(pt):
            issue = "in_water"
        elif q["k"] != "car":
            i = dt.query_nearest(pt, max_distance=9, all_matches=False)
            if len(i) and any(drive[int(j)][0].distance(pt) < drive[int(j)][1] - 0.1 for j in dt.query(pt, predicate="dwithin", distance=9)):
                issue = "on_carriageway"
        if issue:
            bad[f"{q['k']}:{q['s']}:{issue}"] += 1
            where.setdefault(f"{q['k']}:{issue}", (q["x"], q["z"]))
    keys = Counter((q["k"], round(q["x"], 1), round(q["z"], 1)) for q in props)
    out["props_misplaced"], out["props_duplicated"], out["props"] = dict(bad.most_common()), sum(n - 1 for n in keys.values()), len(props)
    print({k: len(v) if isinstance(v, list) else v for k, v in out.items()})
    for k in ("buried", "partly_buried", "floating"):
        print(k, sorted(out[k], key=lambda q: -q["area"])[:12])
    print(where)
    return out


if __name__ == "__main__":
    main()
