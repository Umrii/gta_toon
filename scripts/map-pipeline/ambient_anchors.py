"""Places where ambient life settles: bench approaches, river viewpoints, pigeon spots, gull flight loops and perches.

Used by pedestrian.py. Benches are the mapped ones only. Everything else is inferred from the drawn map, and each anchor
is checked against walls, water and carriageways before it is written.
"""
from __future__ import annotations

import json
import math
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
import shapely
from shapely.geometry import LineString, Point, Polygon

ROOT = Path(__file__).resolve().parents[2]
SEAT_REACH, VIEW_STEP, PIGEON_GAP = 14.0, 9.0, 26.0
RAIL_TOP = 0.2 + 1.15 + 0.035  # coping lift + rail, src/city/stream/quays.ts
BRIDGES = ("tyne_bridge", "swing_bridge", "high_level_bridge", "millennium_bridge")


def anchors(cfg: dict[str, Any], grid: Any, room: np.ndarray, code: np.ndarray, data: dict[str, Any], props: list[dict[str, Any]], recs: list[dict[str, Any]], water: list[dict[str, Any]],
            ground: Any, qa: Counter, extent: tuple[float, float, float, float], origin: tuple[float, float]) -> dict[str, Any]:
    from pedestrian import KERB, LIFT_OF, NONE, PATH, PAVE, STREET, allow, sight
    edges = data["edges"]
    lines = [LineString(np.reshape(e["p"], (-1, 4))[:, :2]) for e in edges]
    tree = shapely.STRtree(lines)
    dry, hard = allow(NONE, PAVE, STREET, PATH, KERB), allow(PAVE, STREET, PATH, KERB)
    lift = lambda q: LIFT_OF.get(int(grid.at(q)), 0.05)

    def approach(q: np.ndarray, reach: float, ok: np.ndarray, kinds: str = "psfl") -> tuple[int, float] | None:
        """Nearest walking line in plain view of a point: edge and metres along it."""
        found = sorted((lines[int(i)].distance(Point(q)), int(i)) for i in tree.query(Point(q), predicate="dwithin", distance=reach))
        for _, i in found:
            if edges[i]["k"] not in kinds:
                continue
            s = lines[i].project(Point(q))
            s = min(max(s, 0.0), lines[i].length)
            if sight(grid, lines[i].interpolate(s).coords[0], q, ok):
                return i, round(s, 2)
        return None

    # --- benches: a place to stand in front of each one, and a clear way to it ---
    benches = []
    for i, p in enumerate(props):
        if p["k"] != "bench":
            continue
        qa["benches"] += 1
        q = np.array([p["x"], p["z"]])
        front = np.array([math.cos(p["r"]), math.sin(p["r"])])
        stand = q + front * 0.62
        clear = all(dry[grid.at(q + front * f + np.array([-front[1], front[0]]) * s)] for f in (0.3, 0.62, 0.9) for s in (-0.6, 0, 0.6))
        way = approach(stand, SEAT_REACH, dry) if clear else None
        # Every bench gets its true height, so it stands on the surface below it; only reachable ones seat people.
        benches.append([i, lift(q), *(way if way else (-1, 0)), round(float(stand[0]), 2), round(float(stand[1]), 2)])
        qa["benches_usable"] += way is not None

    # --- river railings: somewhere to lean and look across ---
    views, perches = [], []
    others = {r["id"]: Polygon(np.reshape(r["p"][0], (-1, 2))).buffer(0) for r in water}
    for r in water:
        if r.get("k") != "river":
            continue
        ring = LineString(np.reshape(r["p"][0], (-1, 2))).simplify(0.4)
        poly = others[r["id"]]
        for d in np.arange(VIEW_STEP / 2, ring.length, VIEW_STEP):
            a, b = (np.array(ring.interpolate(v).coords[0]) for v in (d - 0.5, d + 0.5))
            m, t = (a + b) / 2, (b - a) / max(1e-6, float(np.hypot(*(b - a))))
            n = np.array([-t[1], t[0]])
            if poly.contains(Point(m + n * 0.4)):
                n = -n
            if any(o.contains(Point(m + n * 0.4)) for k, o in others.items() if k != r["id"]):
                continue
            stand = m + n * 0.95
            if not (extent[0] + 5 < stand[0] < extent[0] + extent[2] - 5 and extent[1] + 5 < stand[1] < extent[1] + extent[3] - 5):
                continue
            if hard[grid.at(stand)]:
                way = approach(stand, 11, hard)
                if way:
                    views.append([round(float(stand[0]), 2), round(float(stand[1]), 2), lift(stand), round(float(-n[0]), 3), round(float(-n[1]), 3), *way])
            if dry[grid.at(m + n * 0.8)]:
                q = m + n * 0.25
                perches.append([*q, max(r["y"] + 0.1, ground(*q)) + RAIL_TOP, -n[0], -n[1], "rail"])

    # --- pigeons: open paving in busy places, spread out ---
    level_names = {n for lv in cfg["pigeon_zone_levels"] for n in cfg["streets"][lv]}
    spots: list[tuple[float, float, float]] = []
    order = sorted((i for i, e in enumerate(edges) if e["k"] in "sfp" and e["w"] > 0), key=lambda i: -max(np.reshape(edges[i]["p"], (-1, 4))[:, 3]))
    for i in order:
        e, p = edges[i], np.reshape(edges[i]["p"], (-1, 4))
        name = data["names"][e["n"]] if "n" in e else None
        for x, z, _, c in p:
            zone = any(math.hypot(x - q["x"], z - q["z"]) < q["r"] for q in cfg["zones"])
            if c < (2.2 if zone else 2.8) or not (zone or name in level_names or e["g"] == 3):
                continue
            if any(math.hypot(x - a, z - b) < PIGEON_GAP for a, b, _ in spots):
                continue
            spots.append((x, z, min(float(c), 4.2)))
    air = np.ones(9, bool)
    air[7] = False  # walls
    near = [[j for j, b in enumerate(spots) if j != i and 12 < math.hypot(a[0] - b[0], a[1] - b[1]) < 75 and all(sight(grid, np.array(a[:2]) + o, np.array(b[:2]) + o, air) for o in ((0, 0), (1.2, 0), (-1.2, 0), (0, 1.2), (0, -1.2)))][:6] for i, a in enumerate(spots)]
    qa["pigeon_spots"], qa["river_views"] = len(spots), len(views)

    # --- gulls: loops over the river, lifted clear of everything below ---
    dsm = rasterio.open(ROOT / "data/processed/lidar/dsm_1m.tif")
    band = np.nan_to_num(dsm.read(1), nan=0.0)
    band[band < -50] = 0
    index = json.loads((ROOT / "public/assets/blender/landmarks.json").read_text(encoding="utf-8"))
    boxes = {a["asset"]: a for a in index["library"]}
    blocks = []  # landmark models as boxes: LiDAR does not record thin steelwork well
    for m in index["models"]:
        b = boxes[m["name"]]
        lo, hi = b["bbox_min_m"], b["bbox_max_m"]
        blocks.append((m["name"], m["x"], m["z"], math.cos(m["heading"]), math.sin(m["heading"]), lo, hi, m["y"] + hi[2]))
    volumes = [(Polygon(np.reshape(r["p"][0], (-1, 2))).buffer(0), r["b"] + r["h"]) for r in recs]
    vtree = shapely.STRtree([v for v, _ in volumes])

    def top(x: float, z: float, r: float = 8.0) -> float:
        """Highest thing within `r` metres: LiDAR surface, building volumes and landmark models."""
        row, col = dsm.index(origin[0] + x, origin[1] - z)
        k = int(r)
        w = band[max(0, row - k):row + k + 1, max(0, col - k):col + k + 1]
        h = float(w.max()) if w.size else 0.0
        for i in vtree.query(Point(x, z), predicate="dwithin", distance=r):
            h = max(h, volumes[int(i)][1])
        for _, bx, bz, c, s, lo, hi, high in blocks:
            u, v = (x - bx) * c + (z - bz) * s, (x - bx) * s - (z - bz) * c
            if lo[0] - r < u < hi[0] + r and lo[1] - r < v < hi[1] + r:
                h = max(h, high)
        return h

    loops = []
    for g in cfg["gull_loops"]:
        a = math.radians(g["turn"])
        k = 28
        p = np.array([(g["x"] + math.cos(q) * g["rx"] * math.cos(a) - math.sin(q) * g["rz"] * math.sin(a), g["z"] + math.cos(q) * g["rx"] * math.sin(a) + math.sin(q) * g["rz"] * math.cos(a)) for q in np.linspace(0, 2 * math.pi, k, endpoint=False)])
        need = np.array([top(x, z) + 5 for x, z in p])
        y = np.maximum(need, g["y"])
        for _ in range(60):  # climb and sink gently: at most 1 in 4 along the path
            step = np.hypot(*(np.roll(p, -1, 0) - p).T) * 0.25
            y = np.maximum(y, np.maximum(np.roll(y, -1) - step, np.roll(y, 1) - np.roll(step, 1)))
        loops.append({"n": g["name"], "p": [round(float(v), 1) for (x, z), h in zip(p, y) for v in (x, h, z)]})
        qa[f"loop {g['name']} top"] = round(float(y.max()), 1)

    # --- perches: railings, mooring posts, lamp heads and parapets beside the river ---
    river = shapely.union_all([o for r in water if r.get("k") == "river" for o in [others[r["id"]]]])
    shapely.prepare(river)
    for p in props:
        q = Point(p["x"], p["z"])
        if p["k"] not in ("mooring", "lamp") or river.distance(q) > (4 if p["k"] == "mooring" else 45):
            continue
        base = ground(p["x"], p["z"]) + 0.16
        c, s = math.cos(p["r"]), math.sin(p["r"])
        perches.append([p["x"], p["z"], base + 0.77, c, s, "post"] if p["k"] == "mooring" else [p["x"] + c * 1.2, p["z"] + s * 1.2, base + 8.2, -s, c, "lamp"])
    hidden = {i for m in index["models"] for i in m["replaces"]}
    for r in recs:
        if r.get("roof") or r["mh"] > 0 or r["h"] < 7 or r["id"].split("@")[0] in hidden or r.get("pf") in ("religious", "grainger_classical", "georgian"):
            continue
        poly = Polygon(np.reshape(r["p"][0], (-1, 2)))
        if not poly.is_valid or river.distance(poly) > 70 or poly.area < 120:
            continue
        ring, centre = poly.exterior, poly.buffer(-0.12)
        for d in np.arange(4, ring.length, 17):
            q = np.array(ring.interpolate(d).coords[0])
            inner = np.array(centre.exterior.interpolate(centre.exterior.project(Point(q))).coords[0]) if centre.geom_type == "Polygon" and not centre.is_empty else q
            n = q - inner
            perches.append([*inner, r["b"] + r["h"], *(n / max(1e-6, float(np.hypot(*n)))), "roof"])
    # Keep perches with a clear straight descent from a loop.
    dense = []
    for li, l in enumerate(loops):
        p = np.reshape(l["p"], (-1, 3))
        for k in range(len(p)):
            for u in (0, 0.5):
                q = p[k] * (1 - u) + p[(k + 1) % len(p)] * u
                dense.append((li, round(k + u, 1), q))
    kept, seen = [], []
    for x, z, y, dx, dz, kind in perches:
        gap = {"rail": 11, "post": 9, "lamp": 14, "roof": 15}[kind]
        if any(math.hypot(x - a, z - b) < gap for a, b in seen):
            continue
        best = None
        for li, k, q in sorted(dense, key=lambda d: math.dist(d[2], (x, y, z)))[:14]:
            d = math.dist(q, (x, y, z))
            if not 14 < d < 120:
                continue
            steps = np.linspace(0, 1, int(d / 3) + 2)[1:]
            if all(q[1] + (y - q[1]) * u + min(3.0, d * (1 - u) * 0.2) > top(q[0] + (x - q[0]) * u, q[2] + (z - q[2]) * u, 1.5) + 0.8 for u in steps if (1 - u) * d > 5):
                best = (li, k)
                break
        if best:
            seen.append((x, z))
            kept.append([round(float(x), 2), round(float(y), 2), round(float(z), 2), round(float(dx), 2), round(float(dz), 2), *best, kind])
            qa[f"perch_{kind}"] += 1
    return {"benches": benches, "views": views, "pigeons": [[round(x, 2), round(z, 2), round(c, 2), near[i]] for i, (x, z, c) in enumerate(spots)], "loops": loops, "perches": kept}
