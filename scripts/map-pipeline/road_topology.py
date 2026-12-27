"""Road and path audit: original OSM topology against the surfaces the game draws.

    .venv/Scripts/python scripts/map-pipeline/road_topology.py --label after [--maps DIR]

Reads the extracted OSM highways (data/processed/osm) and the runtime map. Three checks:

1. Every end of every drawn way is classified (junction, map edge, cul-de-sac, building, tunnel portal ...).
   Only ends that stop just short of another way on the same level are called suspicious. Nothing is snapped.
2. Every centreline is walked in half-metre steps; stretches without any drawn surface are reported.
3. Both sides of every chunk seam are compared.

Writes docs/assets/stage-3-1/diagnostics/roads-<label>.json and a map (roads-<label>.png).
"""
from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import shapely
from PIL import Image, ImageDraw
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import substring

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs/assets/stage-3-1/diagnostics"
FOOT = {"footway", "path", "cycleway", "steps", "bridleway", "track", "pedestrian"}
SOLID = "apskfilc"  # surfaces with an area; w, y and t are paint on top
GAP_M = 4.0  # an end this close to another way's surface looks like a mistake to a walker
STEP = 0.5


def clean(v: Any) -> str | None:
    return None if v is None or (isinstance(v, float) and np.isnan(v)) or str(v) in ("nan", "None", "") else str(v)


def rings(flat: list[list[int]], ox: float, oz: float) -> Polygon:
    r = [np.asarray(q, float).reshape(-1, 2) / 100 + (ox, oz) for q in flat]
    p = Polygon(r[0], [h for h in r[1:] if len(h) >= 3])
    return p if p.is_valid else shapely.make_valid(p)


def along(ps: list[Any], ox: float, oz: float, dx: int, size: float, off: float) -> np.ndarray:
    """Which 5 cm steps of a chunk's edge are covered, looking `off` metres to one side of it."""
    d = np.arange(0.025, size, 0.05)
    pts = shapely.points(np.full(len(d), ox + off), oz + d) if dx else shapely.points(ox + d, np.full(len(d), oz + off))
    hit = np.zeros(len(d), bool)
    if ps:
        hit[np.unique(shapely.STRtree(ps).query(pts, predicate="intersects")[0])] = True
    return hit


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--label", default="after")
    ap.add_argument("--maps", default="public/maps/newcastle-core")
    a = ap.parse_args()
    maps = ROOT / a.maps
    load = lambda n: json.loads((maps / n).read_text(encoding="utf-8"))
    manifest, runtime, streets = load("manifest.json"), load("roads.json"), load("streets.json")
    t = manifest["terrain"]
    x0, z0, w, h = t["x0"], t["z0"], (t["nx"] - 1) * t["spacing"], (t["nz"] - 1) * t["spacing"]
    extent = box(x0, z0, x0 + w, z0 + h)
    e0, n0 = manifest["origin"]["easting"], manifest["origin"]["northing"]

    # --- drawn surfaces ---
    size, chunks, solids = float(streets["size"]), {}, []
    for key, layers in streets["chunks"].items():
        cx, cz = map(int, key.split("_"))
        ox, oz = x0 + cx * size, z0 + cz * size
        parts = {c: [rings(q, ox, oz) for q in layers.get(c, []) if len(q[0]) >= 6] for c in SOLID}
        chunks[(cx, cz)] = parts
        solids += [p for ps in parts.values() for p in ps]
    deck_file = maps / "decks.json"
    deck_shapes: list[Any] = []
    for g in json.loads(deck_file.read_text(encoding="utf-8"))["groups"] if deck_file.exists() else []:
        for ps in g["surfaces"].values():
            for q in ps:
                p = Polygon(np.asarray(q[0], float).reshape(-1, 3)[:, :2], [np.asarray(i, float).reshape(-1, 3)[:, :2] for i in q[1:]])
                deck_shapes.append(p if p.is_valid else shapely.make_valid(p))
    if not deck_file.exists():  # maps from before stage 3.1 build each deck as a ribbon along its way
        deck_shapes = [LineString(np.reshape(r["p"], (-1, 2))).buffer(r["w"] / 2) for r in runtime if r.get("b") and len(r["p"]) >= 4]
    refs = json.loads((ROOT / "data/processed/landmark_refs.json").read_text(encoding="utf-8")) if (ROOT / "data/processed/landmark_refs.json").exists() else {}
    models = json.loads((ROOT / "public/assets/blender/landmarks.json").read_text(encoding="utf-8"))["models"]
    hidden = {i for m in models for i in m["replaces"]}
    deck_shapes += [LineString(np.reshape(r["p"], (-1, 2))).buffer(r["w"] / 2 + 2) for r in runtime if r["id"].split("~")[0] in hidden and len(r["p"]) >= 4]
    del refs
    deck_tree, ground_tree = shapely.STRtree(deck_shapes or [Polygon()]), shapely.STRtree(solids)
    buildings = [Polygon(np.reshape(r["p"][0], (-1, 2))) for r in load("buildings.json") if len(r["p"][0]) >= 6 and r["mh"] < 2.5]
    buildings = [p if p.is_valid else shapely.make_valid(p) for p in buildings]
    btree = shapely.STRtree(buildings)
    water = shapely.union_all([shapely.make_valid(Polygon(np.reshape(q, (-1, 2)))) for r in load("water.json") for q in r["p"][:1]])

    # --- original topology ---
    osm = gpd.read_file(ROOT / "data/processed/osm/newcastle-projected.gpkg", layer="highways")
    drawn_ids = {r["id"].split("~")[0] for r in runtime if r["kind"] == "road"}
    width = {r["id"].split("~")[0]: r["w"] for r in runtime if r["kind"] == "road"}
    ways, invalid = [], 0
    for row in osm.itertuples():
        for g in getattr(row.geometry, "geoms", [row.geometry]):
            xy = [(round(c[0] - e0, 2), round(n0 - c[1], 2)) for c in g.coords] if g.geom_type == "LineString" else [(round(c[0] - e0, 2), round(n0 - c[1], 2)) for c in g.exterior.coords] if g.geom_type == "Polygon" else []
            if len(xy) < 2:
                invalid += 1
                continue
            tag = lambda k: clean(getattr(row, k, None))
            layer = int(float(tag("layer") or 0)) if (tag("layer") or "0").lstrip("-").replace(".", "").isdigit() else 0
            ways.append({"id": tag("osm_key"), "c": tag("highway"), "xy": xy, "area": g.geom_type == "Polygon" or tag("area") == "yes", "layer": layer, "bridge": tag("bridge") not in (None, "no"),
                         "tun": tag("tunnel"), "tunnel": tag("tunnel") not in (None, "no"), "access": tag("access"), "noexit": tag("noexit"), "drawn": tag("osm_key") in drawn_ids and g.geom_type == "LineString"})
    at: dict[tuple[float, float], list[int]] = defaultdict(list)
    for i, q in enumerate(ways):
        for c in set(q["xy"]):
            at[c].append(i)
    lines = [LineString(q["xy"]) for q in ways]
    tree = shapely.STRtree(lines)
    parent = list(range(len(ways)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for ids in at.values():
        for j in ids[1:]:
            parent[find(j)] = find(ids[0])
    comp = Counter(find(i) for i in range(len(ways)))
    degree = Counter(min(6, sum(1 if c in (ways[i]["xy"][0], ways[i]["xy"][-1]) and ways[i]["xy"][0] != ways[i]["xy"][-1] else 2 for i in ids)) for c, ids in at.items() if len(ids) > 1 or c in (ways[ids[0]]["xy"][0], ways[ids[0]]["xy"][-1]))

    ends: Counter[str] = Counter()
    marks: list[tuple[str, float, float]] = []
    suspicious, portals, crossings = [], [], 0
    for i, q in enumerate(ways):
        if not q["drawn"] or q["xy"][0] == q["xy"][-1]:
            continue
        for c in (q["xy"][0], q["xy"][-1]):
            pt, others = Point(c), [ways[j] for j in at[c] if j != i]
            if not extent.buffer(-3).contains(pt):
                kind = "map_edge"
            elif any(o["drawn"] for o in others):
                kind = "junction"
            elif any(o["tunnel"] or o["layer"] < 0 for o in others):
                kind = "tunnel_portal"
                portals.append({"way": q["id"], "class": q["c"], "kind": next((o["tun"] or "below ground") for o in others if o["tunnel"] or o["layer"] < 0), "x": c[0], "z": c[1]})
            elif others:
                kind = "area_or_platform"
            elif len(btree.query(pt, predicate="dwithin", distance=2.5)):
                kind = "building"
            else:
                near = [(lines[j].distance(pt), j) for j in tree.query(pt, predicate="dwithin", distance=14) if j != i and ways[j]["drawn"] and ways[j]["layer"] == q["layer"] and ways[j]["bridge"] == q["bridge"]]
                gaps = sorted((d - width.get(ways[j]["id"], 2) / 2 - width.get(q["id"], 2) / 2, j) for d, j in near)
                if gaps and gaps[0][0] <= 0:
                    kind = "meets_surface"
                elif gaps and gaps[0][0] < GAP_M:
                    # Often paving already covers the space between; only bare ground in between is a visible fault.
                    to = lines[gaps[0][1]].interpolate(lines[gaps[0][1]].project(pt))
                    link = LineString([pt, to])
                    steps = shapely.line_interpolate_point(link, np.arange(0.05, link.length, 0.1))
                    bare_m = 0.1 * (len(steps) - len(np.unique(np.concatenate([ground_tree.query(steps, predicate="intersects")[0], deck_tree.query(steps, predicate="intersects")[0]]))))
                    kind = "stops_short" if bare_m > 0.35 else "meets_paving"
                    if kind == "stops_short":
                        suspicious.append({"way": q["id"], "class": q["c"], "to": ways[gaps[0][1]]["id"], "bare_m": round(bare_m, 1), "gap_m": round(gaps[0][0], 2), "x": c[0], "z": c[1],
                                           "wall_between": bool(len(btree.query(link, predicate="intersects")))})
                elif q["noexit"] == "yes" or q["c"] not in FOOT:
                    kind = "cul_de_sac"
                else:
                    kind = "path_end"
            ends[kind] += 1
            marks.append((kind, *c))
    # Ways that cross without a shared node: legitimate when their levels differ.
    false_cross = []
    for i, j in zip(*tree.query(lines, predicate="crosses")):
        if i >= j or not (ways[i]["drawn"] and ways[j]["drawn"]) or set(ways[i]["xy"]) & set(ways[j]["xy"]):
            continue
        p, q = ways[i], ways[j]
        if p["layer"] != q["layer"] or p["bridge"] != q["bridge"]:
            crossings += 1
        else:
            c = lines[i].intersection(lines[j]).centroid
            false_cross.append({"a": p["id"], "b": q["id"], "x": round(c.x, 1), "z": round(c.y, 1)})
    seen, duplicates = set(), 0
    for i, q in enumerate(ways):
        k = tuple(sorted((q["xy"][0], q["xy"][-1]))), len(q["xy"])
        duplicates += k in seen
        seen.add(k)

    # --- drawn surface under every centreline ---
    gap_runs, walked, bare = [], 0.0, 0.0
    for r in runtime:
        if r["kind"] != "road" or len(r["p"]) < 4 or r["id"].split("~")[0] in hidden:
            continue
        line = LineString(np.reshape(r["p"], (-1, 2)))
        if line.length < 1:
            continue
        d = np.arange(STEP / 2, line.length, STEP)
        pts = shapely.line_interpolate_point(line, d)
        ok = np.zeros(len(pts), bool)
        for tr in (deck_tree,) if r.get("b") else (ground_tree, deck_tree):
            hit = tr.query(pts, predicate="dwithin", distance=0.12)[0]
            ok[np.unique(hit)] = True
        skip = ~shapely.contains(extent.buffer(-1), pts)
        inb = btree.query(pts, predicate="intersects")[0]
        skip[np.unique(inb)] = True  # arcades and passages: the building is drawn there
        wet = shapely.intersects(water, pts)
        bad = ~ok & ~skip
        walked += float((~skip).sum()) * STEP
        k = 0
        while k < len(bad):
            if not bad[k]:
                k += 1
                continue
            m = k
            while m < len(bad) and bad[m]:
                m += 1
            length = (m - k) * STEP
            bare += length
            if length >= 1:
                c = pts[(k + m) // 2]
                gap_runs.append({"way": r["id"], "class": r["c"], "deck": bool(r.get("b")), "length_m": length, "x": round(c.x, 1), "z": round(c.y, 1), "over_water": bool(wet[k:m].any()),
                                 "cause": "cul_de_sac_tip" if m == len(bad) or k == 0 else "middle"})
            k = m
    # --- chunk seams ---
    seams = Counter()
    seam_bad = []
    for (cx, cz), parts in chunks.items():
        for dx, dz in ((1, 0), (0, 1)):
            other = chunks.get((cx + dx, cz + dz))
            if not other:
                continue
            ox, oz = x0 + (cx + dx) * size, z0 + (cz + dz) * size
            for code in SOLID:
                diff = float((along(parts[code], ox, oz, dx, size, -0.015) != along(other[code], ox, oz, dx, size, 0.015)).sum()) * 0.05
                seams["checked"] += 1
                if diff > 0.35:
                    seams["mismatched"] += 1
                    seam_bad.append({"chunk": f"{cx}_{cz}", "side": "east" if dx else "south", "surface": code, "metres": round(diff, 2)})
    seam_bad.sort(key=lambda q: -q["metres"])
    real = [g for g in gap_runs if not g["over_water"]]
    report = {
        "label": a.label, "osm_ways": len(ways), "drawn_ways": sum(q["drawn"] for q in ways), "invalid_geometry": invalid, "duplicate_ways": duplicates,
        "network_components": len(comp), "largest_component_ways": comp.most_common(1)[0][1], "node_degree": {str(k): v for k, v in sorted(degree.items())},
        "way_ends": dict(ends.most_common()), "crossings_on_different_levels": crossings, "crossings_without_node_same_level": len(false_cross),
        "centreline_walked_km": round(walked / 1000, 1), "bare_metres": round(bare, 1), "surface_gaps": len(gap_runs), "surface_gaps_middle": sum(g["cause"] == "middle" for g in gap_runs),
        "surface_gaps_on_decks": sum(g["deck"] for g in gap_runs), "surface_gaps_over_water": len(gap_runs) - len(real), "seams": dict(seams),
        "stops_short": sorted(suspicious, key=lambda q: q["gap_m"]), "tunnel_portals": portals, "same_level_crossings": false_cross[:60], "gaps": sorted(gap_runs, key=lambda g: -g["length_m"])[:200], "seam_mismatches": seam_bad[:60],
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"roads-{a.label}.json").write_text(json.dumps(report, indent=1), encoding="utf-8")

    # --- map ---
    s = 1.0
    img = Image.new("RGB", (int(w * s), int(h * s) + 70), "#f7f7f4")
    dr = ImageDraw.Draw(img)
    px = lambda c: [((x - x0) * s, (z - z0) * s + 70) for x, z in c]
    colours = {"a": "#9aa0a6", "p": "#d9d2c3", "s": "#e6cfa5", "k": "#5b6066", "f": "#b9d3a4", "i": "#cfe0c0", "l": "#c9b8d6", "c": "#7f8f8a"}

    def fill(p: Any, colour: str) -> None:
        for g in getattr(p, "geoms", [p]):
            if g.geom_type == "Polygon":
                dr.polygon(px(g.exterior.coords), fill=colour)
                for hole in g.interiors:
                    dr.polygon(px(hole.coords), fill="#f7f7f4")
    for parts in chunks.values():
        for code in "lifspakc":
            for p in parts[code]:
                fill(p, colours[code])
    for p in deck_shapes:
        fill(p, "#6fa8dc")
    dot = {"junction": ("#2f6ea5", 1), "map_edge": ("#8e44ad", 3), "stops_short": ("#d62728", 7), "tunnel_portal": ("#e08a00", 5), "path_end": ("#444444", 2), "cul_de_sac": ("#444444", 2)}
    for kind, x, z in marks:
        if kind in dot:
            c, rr = dot[kind]
            (u, v), = px([(x, z)])
            dr.ellipse((u - rr, v - rr, u + rr, v + rr), fill=c)
    for g in gap_runs:
        (u, v), = px([(g["x"], g["z"])])
        dr.rectangle((u - 5, v - 5, u + 5, v + 5), outline="#d62728", width=2)
    key = [("road", "#9aa0a6"), ("pavement", "#d9d2c3"), ("pedestrian", "#e6cfa5"), ("kerb", "#5b6066"), ("footpath", "#b9d3a4"), ("bridge deck", "#6fa8dc"), ("junction", "#2f6ea5"), ("map edge", "#8e44ad"), ("tunnel portal", "#e08a00"), ("stops short", "#d62728"), ("box = surface gap", "#d62728")]
    for i, (name, c) in enumerate(key):
        dr.rectangle((10 + i * 235, 20, 40 + i * 235, 50), fill=c)
        dr.text((48 + i * 235, 24), name, fill="#222222", font_size=22)
    img.save(OUT / f"roads-{a.label}.png", optimize=True)
    print(json.dumps({k: v for k, v in report.items() if not isinstance(v, list)}, indent=1))
    print("short", len(suspicious), report["stops_short"][:6])
    print("gaps", report["gaps"][:14])
    print("portals", Counter((p["class"], p["kind"]) for p in portals))
    print("seams", seam_bad[:8], "same-level crossings", false_cross[:4])


if __name__ == "__main__":
    main()
