"""Street surfaces, markings and street furniture from the OSM road network, split into map chunks.

Outputs (public/maps/newcastle-core/):
    streets.json  per chunk: surface polygons (centimetre integers, chunk-local) keyed by surface code
    props.json    street furniture: kind, position, heading, provenance (osm | inferred)

Road widths come from OSM width/lanes where tagged, else the documented class table in city-build.json.
Pavements, markings and inferred props are plausible reconstructions, not surveyed features.
"""
from __future__ import annotations

import json
import math
import os
import zlib
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import substring

ROOT = Path(__file__).resolve().parents[2]
DRIVE = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link", "tertiary",
         "tertiary_link", "unclassified", "residential", "living_street", "service", "busway", "road"}
FOOT = {"footway", "path", "cycleway", "steps", "bridleway", "track"}


def polys(geom: Any) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    return [p for g in getattr(geom, "geoms", []) for p in polys(g)]


def lines(geom: Any) -> list[LineString]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    return [p for g in getattr(geom, "geoms", []) for p in lines(g)]


def direction(line: LineString, d: float) -> tuple[Point, np.ndarray]:
    a, b = line.interpolate(max(0, d - 0.5)), line.interpolate(min(line.length, d + 0.5))
    v = np.array([b.x - a.x, b.y - a.y])
    n = np.hypot(*v) or 1
    return line.interpolate(d), v / n


def rect(p: Point, t: np.ndarray, along: float, across: float, shift: float = 0.0) -> Polygon:
    n = np.array([-t[1], t[0]])
    c = np.array([p.x, p.y]) + n * shift
    a, b = t * along / 2, n * across / 2
    return Polygon([c - a - b, c + a - b, c + a + b, c - a + b])


def unit(text: str) -> float:
    return (zlib.crc32(text.encode()) % 10000) / 10000


COPING = 0.55  # width of the quay edge stones, metres; the wall below them is built in src/city/stream/quays.ts
MARGIN = 64.0  # metres around a chunk; larger than any traffic island, so both sides of a seam see the same rings
_G: dict[str, Any] = {}


def _init(shared: dict[str, Any]) -> None:
    _G.update(shared)
    for name in ("drive_l", "ped_l", "foot_l", "rail_l", "buildings", "water", "green", "ped_a", "landing", "apron", "deck_low"):
        _G[f"{name}_tree"] = shapely.STRtree(_G[name])


def _near(name: str, area: Polygon) -> list[int]:
    return sorted(int(i) for i in _G[f"{name}_tree"].query(area, predicate="intersects"))


def chunk_surfaces(cell: tuple[float, float, float, float]) -> dict[str, list[Polygon]]:
    """All street surfaces inside one chunk. Neighbouring chunks see the same inputs near their shared
    edge (MARGIN), so surfaces meet exactly."""
    sc, own = _G["sc"], box(*cell)
    area = own.buffer(MARGIN, join_style="mitre")

    # Overlay on a 1 cm grid, keeping polygons only: exact overlay of buffered lines is not robust in GEOS.
    def solid(g: Any) -> Any:
        ps = polys(g)
        return ps[0] if len(ps) == 1 else shapely.MultiPolygon(ps)

    def union(*gs: Any) -> Any:
        return solid(shapely.union_all([g for g in gs if not g.is_empty], grid_size=0.01)) if any(not g.is_empty for g in gs) else Polygon()

    def cut(a: Any, *bs: Any) -> Any:
        return solid(shapely.difference(a, union(*bs), grid_size=0.01)) if not a.is_empty else a

    def keep(a: Any, b: Any) -> Any:
        return solid(shapely.intersection(a, b, grid_size=0.01))

    def pick(name: str) -> Any:
        return keep(union(*[_G[name][i] for i in _near(name, area)]), area)

    def ribbons(name: str, half, quad: int = 4) -> Any:
        return union(*[_G[name][i].buffer(half(i), quad_segs=quad) for i in _near(name, area) if half(i) > 0])

    width, cls = _G["drive_w"], _G["drive_c"]
    buildings, wet, green, ped_areas = pick("buildings"), pick("water"), pick("green"), pick("ped_a")
    r, pave_w, gap = sc["junction_radius_m"], sc["pavement_width_m"], sc["fill_gap_m"]
    # Coping stones along every bank, open where a deck or approach comes ashore. Everything else stops at them.
    coping = keep(cut(wet.buffer(COPING, quad_segs=3), wet, buildings, pick("landing")), area)
    wet = union(wet, coping)
    raw = ribbons("drive_l", lambda i: width[i] / 2)
    carriage = cut(union(raw, raw.buffer(r, quad_segs=4).buffer(-r, quad_segs=4)), buildings, wet)  # rounded kerb corners at junctions
    beside = ribbons("drive_l", lambda i: width[i] / 2 + pave_w[cls[i]] if pave_w.get(cls[i], 0) > 0 else 0)
    streets_ped = union(ribbons("ped_l", lambda i: _G["ped_w"][i] / 2), ped_areas)
    pavement = union(beside, streets_ped)
    dense = _G["dense"]
    if dense.intersects(area):
        # In the dense centre the space between kerb and facade is paved, so close small gaps there.
        body = keep(union(pavement, buildings), dense)
        pavement = union(pavement, body.buffer(gap, join_style="mitre", mitre_limit=2).buffer(-gap, join_style="mitre", mitre_limit=2))
    pavement = union(pavement, pick("apron"))
    pavement = cut(pavement, carriage, buildings, wet, cut(green.buffer(-0.5), beside, streets_ped, pick("apron"))).buffer(-0.12).buffer(0.12)
    paths = cut(ribbons("foot_l", lambda i: max(_G["foot_w"][i], 1.8) / 2, 3), carriage, pavement, buildings, wet).buffer(-0.1).buffer(0.1)
    ped = keep(pavement, streets_ped.buffer(0.5))
    kerb = keep(cut(carriage.buffer(sc["kerb_width_m"], quad_segs=3), carriage), pavement)
    flags = cut(pavement, ped, kerb)
    ped = cut(ped, kerb)
    islands = cut(union(*[Polygon(h) for q in polys(carriage) for h in q.interiors if 3 < Polygon(h).area < 900]), pavement, buildings)
    rail = cut(union(*[_G["rail_l"][i].buffer(2.2, cap_style="flat") for i in _near("rail_l", area)]), buildings, carriage, wet)
    restricted = ribbons("drive_l", lambda i: width[i] / 2 + 0.5 if _G["drive_yellow"][i] else 0)
    crossings = union(*[c for c in _G["crossings"] if c.intersects(area)])
    yellow = union(*[cut(carriage.buffer(-a, quad_segs=2), carriage.buffer(-b, quad_segs=2)) for a, b in ((0.22, 0.3), (0.42, 0.5))])
    yellow = cut(keep(yellow, restricted), crossings)
    low = pick("deck_low")  # decks at street level lay their own surface
    layers = {"a": carriage, "p": flags, "s": ped, "k": kerb, "f": paths, "i": islands, "l": rail, "y": yellow, "c": coping}
    return {k: [q for q in polys(cut(keep(v, own), low) if k != "c" else keep(v, own)) if q.area > 0.05] for k, v in layers.items()}


def simplify_ring(coords: Any, cell: tuple[float, float, float, float], tolerance: float) -> list[tuple[float, float]]:
    """Thin out a ring but keep every vertex on the chunk edge, where the neighbouring chunk has the same one."""
    c = [(x, z) for x, z, *_ in coords][:-1]
    fixed = [i for i, (x, z) in enumerate(c) if min(abs(x - cell[0]), abs(x - cell[2]), abs(z - cell[1]), abs(z - cell[3])) < 0.004]
    if len(fixed) < 2:
        return list(Polygon(c).simplify(tolerance).exterior.coords)
    c = c[fixed[0]:] + c[:fixed[0]]
    stops = [i - fixed[0] for i in fixed] + [len(c)]
    c.append(c[0])
    out: list[tuple[float, float]] = []
    for a, b in zip(stops, stops[1:]):
        part = c[a:b + 1]
        out += list(LineString(part).simplify(tolerance).coords)[:-1] if len(part) > 2 else part[:-1]
    return [*out, out[0]]


def ring_cm(coords: Any, ox: float, oz: float) -> list[int] | None:
    """A ring as centimetre integers from the chunk corner, or None when it collapses."""
    pts = np.rint((np.asarray(coords)[:-1] - (ox, oz)) * 100).astype(int)
    pts = pts[np.any(pts != np.roll(pts, 1, axis=0), axis=1)]
    return pts.ravel().tolist() if len(pts) >= 3 else None


def shoreline(terrain: dict[str, Any], size: float, water: list[dict[str, Any]]) -> dict[str, Any]:
    """Where the terrain grid meets water. Per chunk: grid cells to leave out (`skip`, row * cells + column) and the
    exact land polygons that take their place. The game draws and collides with the same polygons."""
    s, x0, z0 = float(terrain["spacing"]), terrain["x0"], terrain["z0"]
    cells = round(size / s)
    wet = shapely.union_all([shapely.make_valid(Polygon(rings[0], rings[1:])) for w in water for rings in [[list(zip(q[0::2], q[1::2])) for q in w["p"]]]])
    shapely.prepare(wet)
    out: dict[str, dict[str, Any]] = {}
    for cx in range(math.ceil((terrain["nx"] - 1) / cells)):
        for cz in range(math.ceil((terrain["nz"] - 1) / cells)):
            ox, oz = x0 + cx * size, z0 + cz * size
            if not wet.intersects(box(ox, oz, ox + size, oz + size)):
                continue
            skip, partial = [], []
            for j in range(min(cells, terrain["nz"] - 1 - cz * cells)):
                for i in range(min(cells, terrain["nx"] - 1 - cx * cells)):
                    c = box(ox + i * s, oz + j * s, ox + (i + 1) * s, oz + (j + 1) * s)
                    if not wet.intersects(c) or wet.touches(c):
                        continue
                    skip.append(j * cells + i)
                    if not wet.contains(c):
                        partial.append(c)
            land = [[r for r in (ring_cm(q.coords, ox, oz) for q in [p.exterior, *p.interiors]) if r]
                    for p in polys(shapely.difference(shapely.union_all(partial), wet, grid_size=0.01)) if p.area > 0.005] if partial else []
            if skip:
                out[f"{cx}_{cz}"] = {"skip": skip, "land": [p for p in land if p]}
    return {"cells": cells, "chunks": out}


def build(cfg: dict[str, Any], origin: tuple[float, float], terrain: dict[str, Any], ways: list[dict[str, Any]], building_polys: list[Polygon],
          water: list[Polygon], green: Any, ped_areas: Any, woods: Any, ground_at: Any, deck_low: list[Polygon]) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    """`ways` are runtime way records (local metres, z south). Everything here works in that local frame."""
    sc = cfg["streets"]
    size = float(sc["chunk_m"])
    extent = box(terrain["x0"], terrain["z0"], terrain["x0"] + (terrain["nx"] - 1) * terrain["spacing"], terrain["z0"] + (terrain["nz"] - 1) * terrain["spacing"])
    geo = [(w, LineString(list(zip(w["p"][0::2], w["p"][1::2])))) for w in ways if len(w["p"]) >= 4]
    ground = [(w, l) for w, l in geo if not w.get("b") and l.length > 0.5]
    drive = [(w, l) for w, l in ground if w["kind"] == "road" and w["c"] in DRIVE]
    core_cfg = sc["dense_area"]
    dense = box(core_cfg["x_min"], core_cfg["z_min"], core_cfg["x_max"], core_cfg["z_max"])
    btree = shapely.STRtree(building_polys)
    wtree = shapely.STRtree(water or [Polygon()])
    foot = [(w, l) for w, l in ground if w["kind"] == "road" and w["c"] in FOOT]

    # Paths and drives that OSM ends a step or two short of the way they serve: pave the last metres (inferred). Ends
    # with a wall between, a level difference or a larger gap stay as mapped.
    every = [(w, l) for w, l in geo if w["kind"] == "road"]
    used = Counter((round(x, 1), round(z, 1)) for w, _ in every for x, z in set(zip(w["p"][0::2], w["p"][1::2])))
    etree, links = shapely.STRtree([l for _, l in every]), []
    for w, l in ground:
        if w["kind"] != "road" or not (w["c"] in FOOT or w["c"] == "service"):
            continue
        for c in (l.coords[0], l.coords[-1]):
            pt = Point(c)
            if used[(round(c[0], 1), round(c[1], 1))] > 1:
                continue
            near = [(every[int(i)][1].distance(pt) - every[int(i)][0]["w"] / 2 - w["w"] / 2, int(i)) for i in etree.query(pt, predicate="dwithin", distance=16) if every[int(i)][0]["id"] != w["id"] and not every[int(i)][0].get("b")]
            if not near or not 0 < min(near)[0] < sc["link_gap_m"]:
                continue
            to = every[min(near)[1]][1]
            q = to.interpolate(to.project(pt))
            link = LineString([pt, q])
            if len(btree.query(link, predicate="intersects")) or len(wtree.query(link, predicate="intersects")) or abs(ground_at(pt.x, pt.y) - ground_at(q.x, q.y)) > 0.8:
                continue
            links.append(({"id": w["id"], "c": "footway", "w": min(max(w["w"], 1.8), 4.0), "kind": "road"}, link))

    # --- junctions and markings -------------------------------------------------------------------
    ends: Counter[tuple[float, float]] = Counter()
    for w, l in drive:
        for i, c in enumerate(l.coords):
            ends[(round(c[0], 1), round(c[1], 1))] += 1 if i in (0, len(l.coords) - 1) else 2
    real = [(w, l) for w, l in drive if w["c"] != "service"]
    real_pts: Counter[tuple[float, float]] = Counter()
    for w, l in real:
        for i, c in enumerate(l.coords):
            real_pts[(round(c[0], 1), round(c[1], 1))] += 1 if i in (0, len(l.coords) - 1) else 2
    junction_pts = [Point(k) for k, n in real_pts.items() if n >= 3]
    jtree = shapely.STRtree(junction_pts)
    points = json.loads((ROOT / "data/processed/extras/street_points.json").read_text(encoding="utf-8")) if (ROOT / "data/processed/extras/street_points.json").exists() else []
    e0, n0 = origin
    for p in points:
        p["x"], p["z"] = p["e"] - e0, n0 - p["n"]
    dlines = [l for _, l in drive]
    dtree = shapely.STRtree(dlines)

    def road_at(pt: Point, reach: float = 4.0):
        idx = dtree.query_nearest(pt, max_distance=reach, all_matches=False)
        return drive[int(idx[0])] if len(idx) else None

    white, tactile = [], []
    props: list[dict[str, Any]] = []
    counts: Counter[str] = Counter()

    signal_at: list[tuple[float, float]] = []

    def prop(kind: str, x: float, z: float, heading: float, src: str, **extra: Any) -> None:
        if kind == "signal":  # a crossing and its junction often tag the same pole
            if any((a - x) ** 2 + (b - z) ** 2 < 6.25 for a, b in signal_at):
                return
            signal_at.append((float(x), float(z)))
        props.append({"k": kind, "x": round(x, 2), "z": round(z, 2), "r": round(heading, 3), "s": src, **extra})
        counts[f"{kind}:{src}"] += 1

    crossing_zones = []
    for p in points:
        pt = Point(p["x"], p["z"])
        if p["k"] == "crossing":
            hit = road_at(pt, 3.0)
            if not hit or hit[0]["c"] == "service":
                continue
            w, l = hit
            c, t = direction(l, l.project(pt))
            n = np.array([-t[1], t[0]])
            kind = f"{p.get('crossing', '')} {p.get('crossing:markings', '')}"
            half = w["w"] / 2
            zebra = "zebra" in kind or ("marked" in kind.split() and "signals" not in kind)
            crossing_zones.append(rect(c, t, 5.5, w["w"] + 2))
            if zebra:
                k = int(w["w"] // 1.2)
                for i in range(k):
                    white.append(rect(c, t, 2.8, 0.6, -half + 0.6 + i * w["w"] / k))
                for s in (-1, 1):
                    q = np.array([c.x, c.y]) + n * s * (half + 0.55) + t * s * 2.0
                    prop("beacon", q[0], q[1], math.atan2(t[1], t[0]), "osm")
                counts["zebra_crossings"] += 1
            elif "signal" in kind:
                for s in (-1.5, 1.5):  # studs either side of the walked way
                    for i in range(int(w["w"] / 0.5)):
                        q = Point(c.x + t[0] * s, c.y + t[1] * s)
                        white.append(rect(q, t, 0.12, 0.12, -half + 0.25 + i * 0.5))
                for s in (-1, 1):
                    q = np.array([c.x, c.y]) + n * s * (half + 0.45) + t * s * 1.9
                    prop("signal", q[0], q[1], math.atan2(t[1] * -s, t[0] * -s), "osm")
                counts["signal_crossings"] += 1
            for s in (-1, 1):
                tactile.append(rect(c, t, 2.4, 0.8, s * (half + sc["kerb_width_m"] + 0.42)))
    stops = {"traffic_signals": 0.3, "stop": 0.3, "give_way": 0.0}
    for p in points:
        if p["k"] not in stops:
            continue
        pt = Point(p["x"], p["z"])
        hit = road_at(pt, 2.0)
        if not hit or hit[0]["c"] == "service":
            continue
        w, l = hit
        d = l.project(pt)
        c, t = direction(l, d)
        near = jtree.query_nearest(pt, max_distance=40, all_matches=False)
        if len(near):
            j = junction_pts[int(near[0])]
            if (j.x - c.x) * t[0] + (j.y - c.y) * t[1] < 0 and not w.get("o"):
                t = -t  # face the junction
        n = np.array([-t[1], t[0]])
        width = w["w"] - 0.6 if w.get("o") else w["w"] / 2 - 0.4
        # z points south, so (-tz, tx) is the driver's right: UK approach lanes sit on the other side.
        shift = 0 if w.get("o") else -(w["w"] / 4)
        if stops[p["k"]]:
            white.append(rect(c, t, 0.3, width, shift))
            if p["k"] == "traffic_signals":
                q = np.array([c.x, c.y]) - n * (w["w"] / 2 + 0.45)
                prop("signal", q[0], q[1], math.atan2(-t[1], -t[0]), "osm")
        else:
            for s in (0, 0.5):
                q = Point(c.x - t[0] * s, c.y - t[1] * s)
                for i in range(int(width / 0.9)):
                    white.append(rect(q, t, 0.2, 0.6, shift - width / 2 + 0.45 + i * 0.9))
    clear_items = [p.buffer(sc["junction_clear_m"], quad_segs=3) for p in junction_pts] + crossing_zones
    clear_tree = shapely.STRtree(clear_items)

    def dashes(line: LineString, offset: float, mark: float, space: float, width: float) -> None:
        src = line if abs(offset) < 1e-6 else line.offset_curve(offset)
        hit = [clear_items[int(i)] for i in clear_tree.query(src, predicate="intersects")]
        for part in lines(src.difference(shapely.union_all(hit)) if hit else src):
            d = space / 2
            while d + mark < part.length:
                white.append(substring(part, d, d + mark).buffer(width / 2, cap_style="flat"))
                d += mark + space

    for w, l in real:
        if w["c"] in {"living_street", "busway"} or l.length < 8:
            continue
        lanes = max(1, round(w["w"] / cfg["lane_width_m"]))
        if w.get("o"):
            for k in range(1, lanes):
                dashes(l, -w["w"] / 2 + k * w["w"] / lanes, 2, 4, 0.1)
        elif w["w"] >= 5.5 and (w["c"] != "residential" or l.length > 60):
            dashes(l, 0, 2 if w["c"] in {"residential", "unclassified"} else 4, 4 if w["c"] in {"residential", "unclassified"} else 2, 0.1)
            if lanes >= 4:
                for k in range(1, lanes):
                    if k * 2 != lanes:
                        dashes(l, -w["w"] / 2 + k * w["w"] / lanes, 2, 4, 0.1)
    # Ground openings in the coping: the first metres of every deck or approach that arrives at bank level.
    landings, on_foot = [], []
    for w, l in geo:
        if w.get("b") and w.get("y"):
            half = w["w"] / 2 + w.get("pw", 0) + 1.2
            for end, y in ((0.0, w["y"][0]), (l.length, w["y"][-1])):
                q = l.interpolate(end)
                if abs(y - ground_at(q.x, q.y)) < 1.0:
                    landings.append(substring(l, max(0, end - 6), min(l.length, end + 6)).buffer(half, cap_style="square"))
                    on_foot.append(w["c"] in FOOT)
    landings = landings or [Polygon()]
    # Footbridges land on a plain paved apron instead of a tangle of path ends.
    aprons = [g.minimum_rotated_rectangle for g in polys(shapely.union_all([a for a, f in zip(landings, on_foot) if f]).buffer(0.6).buffer(-0.6))] or [Polygon()]
    landing_tree = shapely.STRtree(landings)
    # --- furniture --------------------------------------------------------------------------------
    drive_half = np.array([w["w"] / 2 for w, _ in drive])
    foot_tree = shapely.STRtree([l for _, l in foot])
    crossing_tree = shapely.STRtree(crossing_zones or [Polygon()])

    def blocked(x: float, z: float) -> bool:
        """On a carriageway or crossing, against a wall, or in water."""
        pt = Point(x, z)
        near = dtree.query(pt, predicate="dwithin", distance=12)
        if len(near) and bool((shapely.distance(pt, np.array(dlines, dtype=object)[near]) < drive_half[near] + 0.25).any()):
            return True
        return bool(len(btree.query(pt, predicate="dwithin", distance=0.3)) or len(wtree.query(pt, predicate="intersects"))
                    or len(crossing_tree.query(pt, predicate="intersects")))

    def in_building(pt: Point, reach: float = 0.0) -> bool:
        return bool(len(btree.query(pt, predicate="dwithin", distance=reach)))

    def aside(x: float, z: float) -> tuple[float, float]:
        """Mapped street furniture that lands on a carriageway (whose width is estimated) steps back to the nearest kerb."""
        pt = Point(x, z)
        for i in sorted(dtree.query(pt, predicate="dwithin", distance=12), key=lambda q: dlines[int(q)].distance(pt)):
            l, half = dlines[int(i)], drive_half[int(i)]
            if l.distance(pt) >= half + 0.25:
                continue
            q, t = direction(l, l.project(pt))
            side = 1 if (x - q.x) * -t[1] + (z - q.y) * t[0] >= 0 else -1
            for s in (side, -side):
                a, b = q.x - t[1] * s * (half + 0.5), q.y + t[0] * s * (half + 0.5)
                if not blocked(a, b):
                    counts["moved_to_kerb"] += 1
                    return a, b
            break
        return x, z

    for q in props:  # at a junction, one road's kerb can lie in the middle of another road
        if q["k"] == "signal":
            q["x"], q["z"] = (round(v, 2) for v in aside(q["x"], q["z"]))

    rooted: dict[tuple[int, int], list[tuple[float, float]]] = defaultdict(list)

    def tree(x: float, z: float, heading: float, src: str, scale: float, apart: float) -> bool:
        """Plant a tree unless another stands there already; `c` is the room to the nearest wall (metres)."""
        gx, gz = int(x // 8), int(z // 8)
        if any((a - x) ** 2 + (b - z) ** 2 < apart ** 2 for i in (-1, 0, 1) for j in (-1, 0, 1) for a, b in rooted[(gx + i, gz + j)]):
            return False
        rooted[(gx, gz)].append((x, z))
        near = btree.query_nearest(Point(x, z), max_distance=8, return_distance=True, all_matches=False)[1]
        prop("tree", x, z, heading, src, v=scale, **({"c": round(float(near[0]), 1)} if len(near) else {}))
        return True

    placed: list[Point] = []

    def facing_road(x: float, z: float, reach: float = 14) -> float:
        idx = dtree.query_nearest(Point(x, z), max_distance=reach, all_matches=False)
        if not len(idx):
            return unit(f"{x:.1f},{z:.1f}") * math.tau
        l = dlines[int(idx[0])]
        q = l.interpolate(l.project(Point(x, z)))
        return math.atan2(q.y - z, q.x - x)

    for p in points:
        k, x, z = p["k"], p["x"], p["z"]
        if k in {"bench", "waste_basket", "bollard", "street_lamp"} and extent.contains(Point(x, z)):
            if k != "bollard":  # bollards do stand in the roads they close
                x, z = aside(x, z)
            pt = Point(x, z)
            if in_building(pt) or len(landing_tree.query(pt, predicate="intersects")):
                continue
            prop({"waste_basket": "bin", "street_lamp": "lamp"}.get(k, k), x, z, facing_road(x, z), "osm")
            if k == "street_lamp":
                placed.append(pt)
        elif k == "tree" and not in_building(Point(x, z)):
            x, z = aside(x, z)
            tree(x, z, unit(p["id"]) * math.tau, "osm", round(0.75 + 0.4 * unit(p["id"] + "s"), 2), 1.0)
        elif k == "bus_stop":
            pt = Point(x, z)
            hit = road_at(pt, 12)
            if not hit:
                continue
            w, l = hit
            q, t = direction(l, l.project(pt))
            v = np.array([x - q.x, z - q.y])
            v = v / (np.hypot(*v) or 1) if np.hypot(*v) > 0.5 else np.array([-t[1], t[0]])
            s = np.array([q.x, q.y]) + v * (w["w"] / 2 + (1.75 if p.get("shelter") == "yes" else 0.6))
            kind = "shelter" if p.get("shelter") == "yes" else "busstop"
            if not in_building(Point(s), 1.1 if kind == "shelter" else 0.3):
                prop(kind, s[0], s[1], math.atan2(-v[1], -v[0]), "osm")
    spacing = sc["lamp_spacing_m"]
    grid: dict[tuple[int, int], list[tuple[float, float]]] = defaultdict(list)
    for q in placed:
        grid[(int(q.x // 20), int(q.y // 20))].append((q.x, q.y))

    def crowded(x: float, z: float, radius: float) -> bool:
        gx, gz = int(x // 20), int(z // 20)
        return any((a - x) ** 2 + (b - z) ** 2 < radius ** 2 for i in (-1, 0, 1) for j in (-1, 0, 1) for a, b in grid[(gx + i, gz + j)])

    lit = [(w, l) for w, l in ground if w["kind"] == "road" and (w["c"] in DRIVE - {"service"} or w["c"] == "pedestrian")]
    for w, l in lit:
        d, side = spacing * 0.4, 1 if unit(w["id"]) < 0.5 else -1
        while d < l.length:
            q, t = direction(l, d)
            n = np.array([-t[1], t[0]]) * side
            off = w["w"] / 2 + 0.55 if w["c"] != "pedestrian" else min(w["w"] / 2 - 0.5, 3)
            x, z = q.x + n[0] * off, q.y + n[1] * off
            if not crowded(x, z, spacing * 0.62) and not blocked(x, z):
                prop("lamp", x, z, math.atan2(-n[1], -n[0]), "inferred")
                grid[(int(x // 20), int(z // 20))].append((x, z))
            d += spacing
            side = -side
    # Parked cars: residential and quiet streets outside the restricted centre.
    for w, l in real:
        if w["c"] not in {"residential", "unclassified"} or w["w"] < 6 or dense.intersects(l) or l.length < 25:
            continue
        for side in (-1, 1):
            d = 9.0
            while d < l.length - 9:
                key = f"{w['id']}:{side}:{d:.0f}"
                q, t = direction(l, d)
                n = np.array([-t[1], t[0]]) * side
                x, z = q.x + n[0] * (w["w"] / 2 - 1.05), q.y + n[1] * (w["w"] / 2 - 1.05)
                if unit(key) < sc["parked_car_chance"] and not len(clear_tree.query(Point(x, z), predicate="dwithin", distance=3)) and not in_building(Point(x, z), 1.2):
                    # Cars park facing the traffic flow on their side (UK: left).
                    prop("car", x, z, math.atan2(t[1] * -side, t[0] * -side), "inferred", v=int(unit(key + "c") * 100))
                d += 6.2
    # Woodland and park trees, scattered deterministically inside mapped polygons.
    trees = 0
    for i, p in enumerate(polys(woods)):
        count = min(int(p.area / sc["wood_tree_area_m2"]), 400)
        a, b, c, d = p.bounds
        rng = np.random.default_rng(1836 + i)
        for x, z in zip(rng.uniform(a, c, count * 2), rng.uniform(b, d, count * 2)):
            if trees < sc["max_scattered_trees"] and p.contains(Point(x, z)) and not blocked(x, z) and not len(foot_tree.query(Point(x, z), predicate="dwithin", distance=1.8)):
                trees += tree(x, z, rng.uniform(0, math.tau), "inferred", round(rng.uniform(0.6, 1.15), 2), 3.4)

    # Shrubs along mapped scrub and wood edges; mooring bollards along the dense centre's river wall.
    shrubs = 0
    for i, p in enumerate(polys(woods)):
        rng = np.random.default_rng(77 + i)
        inner = p.buffer(-1.0)
        for ring in [q.exterior for q in polys(inner)]:
            d = 2.0
            while d < ring.length and shrubs < sc["max_shrubs"]:
                q = ring.interpolate(d)
                if not blocked(q.x, q.y) and not len(foot_tree.query(q, predicate="dwithin", distance=1.4)):
                    prop("shrub", q.x, q.y, rng.uniform(0, math.tau), "inferred", v=round(rng.uniform(0.8, 1.6), 2))
                    shrubs += 1
                d += rng.uniform(2.5, 9)
    for river in water:
        if river.area < 20000:
            continue
        ring = river.exterior
        d = 0.0
        while d < ring.length:
            q, t = direction(ring, d)
            for s in (-1, 1):  # whichever side is land
                x, z = q.x - t[1] * s * 1.1, q.y + t[0] * s * 1.1
                if dense.contains(Point(x, z)) and not river.contains(Point(x, z)) and not blocked(x, z):
                    prop("mooring", x, z, 0.0, "inferred")
            d += sc["mooring_spacing_m"]
    # Planters on Grey Street: recorded in photographs since 2020, positions estimated.
    for w, l in ground:
        if w.get("n") == "Grey Street" and w["kind"] == "road" and l.length > 40:
            for d in np.arange(16, l.length - 12, 24):
                q, t = direction(l, float(d))
                off = w["w"] / 2 + 1.0
                x, z = q.x - t[1] * off, q.y + t[0] * off
                if not blocked(x, z):
                    prop("planter", x, z, math.atan2(t[1], t[0]), "inferred")

    # --- chunk ------------------------------------------------------------------------------------
    cells = {}
    for cx in range(math.ceil((terrain["nx"] - 1) * terrain["spacing"] / size)):
        for cz in range(math.ceil((terrain["nz"] - 1) * terrain["spacing"] / size)):
            ox, oz = terrain["x0"] + cx * size, terrain["z0"] + cz * size
            cells[(cx, cz)] = box(ox, oz, ox + size, oz + size).intersection(extent).bounds
    quiet = {"residential", "living_street", "motorway", "motorway_link", "service"}
    shared = {"sc": sc, "dense": dense, "drive_l": dlines, "drive_w": [w["w"] for w, _ in drive], "drive_c": [w["c"] for w, _ in drive],
              # Double yellow lines where stopping is normally banned: classified roads and the dense centre.
              "drive_yellow": [w["c"] != "service" and (w["c"] not in quiet or dense.intersects(l)) for w, l in drive],
              "ped_l": [l for w, l in ground if w["kind"] == "road" and w["c"] == "pedestrian"], "ped_w": [w["w"] for w, l in ground if w["kind"] == "road" and w["c"] == "pedestrian"],
              "foot_l": [l for _, l in foot + links], "foot_w": [w["w"] for w, _ in foot + links], "rail_l": [l for w, l in ground if w["kind"] == "rail"],
              "buildings": building_polys, "water": water, "green": polys(green), "ped_a": polys(ped_areas), "landing": landings, "apron": aprons, "deck_low": deck_low or [Polygon()], "crossings": crossing_zones}
    chunks: dict[str, dict[str, list[list[list[int]]]]] = {}
    areas: Counter[str] = Counter()
    flat = {"w": [g for g in white if g.area > 0.005], "t": tactile}
    trees2 = {k: shapely.STRtree(v or [Polygon()]) for k, v in flat.items()}

    def encode(q: Polygon, cell: tuple[float, float, float, float]) -> list[list[int]]:
        rings = []
        for ring in [q.exterior, *[h for h in q.interiors if Polygon(h).area > 0.02]]:
            flat = ring_cm(simplify_ring(ring.coords, cell, 0.04), cell[0], cell[1])
            if flat:
                rings.append(flat)
        return rings

    with ProcessPoolExecutor(max_workers=max(1, min(6, (os.cpu_count() or 2) - 2)), initializer=_init, initargs=(shared,)) as pool:
        results = pool.map(chunk_surfaces, list(cells.values()), chunksize=8)
        for ((cx, cz), bounds), layers in zip(cells.items(), results):
            own = box(*bounds)
            for code, tree in trees2.items():
                idx = tree.query(own, predicate="intersects")
                layers[code] = [q for i in sorted(idx) for q in polys(flat[code][int(i)].intersection(own)) if q.area > 0.005]
            out = {}
            for code, items in layers.items():
                areas[code] += sum(q.area for q in items)
                encoded = [e for q in items for e in [encode(q, bounds)] if e]
                if encoded:
                    out[code] = encoded
            if out:
                chunks[f"{cx}_{cz}"] = out
    qa = {"path_links_inferred": len(links), "chunks": len(chunks), "area_m2": {k: round(v) for k, v in areas.items()}, "props": dict(sorted(counts.items())), "junctions": len(junction_pts),
          "drive_length_km": round(sum(l.length for _, l in drive) / 1000, 1),
          "pavement_note": "Pavement widths are class estimates except where OSM maps pedestrian areas."}
    return {"size": size, "chunks": chunks}, props, qa
