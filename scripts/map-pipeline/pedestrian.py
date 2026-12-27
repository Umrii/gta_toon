"""Pedestrian network and ambient-life anchors, from the surfaces the game draws.

    .venv/Scripts/python scripts/map-pipeline/pedestrian.py [--check]

Runs after build_runtime_map.py, on its output. No downloads. Writes pedestrian.json beside the other map files and
data/processed/pedestrian_qa.json. Which ways are open to the public comes from the OSM walking graph and access tags.

Sources of a walking line, all kept only where the drawn surface is walkable:
- centrelines of mapped footways, paths, steps and pedestrian streets that belong to the walking graph;
- a line along every drawn pavement, 1.15 m from the kerb (inferred from the pavement surface);
- mapped crossings, and the mouths of minor side streets beside a junction (inferred);
- footways on bridge decks, on their own level. Decks join the ground only at their ends.

Edges store x, z, height and free half-width per point. Height is above the terrain mesh, or absolute on decks.
"""
from __future__ import annotations

import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from PIL import Image, ImageDraw
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import linemerge, substring

from sweep import sampler

ROOT = Path(__file__).resolve().parents[2]
MAPS = ROOT / "public/maps/newcastle-core"
FOOT = {"footway", "path", "steps", "pedestrian", "track", "bridleway", "cycleway"}
MINOR = {"service", "residential", "unclassified", "living_street", "tertiary", "track"}
NO_CROSS = {"motorway", "motorway_link", "trunk", "trunk_link"}
LIFT = {"p": 0.16, "s": 0.16, "i": 0.16, "k": 0.16, "t": 0.18, "f": 0.05, "a": 0.03}  # src/city/stream/drape.ts SURFACES
# Raster codes, in drawing order; later ones win.
NONE, PAVE, STREET, PATH, KERB, ROAD, RAIL, WALL, WATER = range(9)
WALK = (PAVE, STREET, PATH)
LIFT_OF = {NONE: 0.0, PAVE: 0.16, STREET: 0.16, PATH: 0.05, KERB: 0.16, ROAD: 0.03}
CAP = 5.0  # clearances above this are all "wide open"
SOLID = {"lamp": 0.14, "signal": 0.14, "beacon": 0.12, "tree": 0.32, "bin": 0.32, "bollard": 0.13, "planter": 0.95, "mooring": 0.32, "busstop": 0.1}
BOXES = {"bench": (0.27, 0.9), "shelter": (0.85, 2.1), "car": (2.15, 0.95)}


def flat(p: Any, n: int = 2) -> np.ndarray:
    return np.asarray(p, float).reshape(-1, n)


def lines_of(g: Any) -> list[LineString]:
    if g.is_empty:
        return []
    return [q for q in getattr(g, "geoms", [g]) if q.geom_type == "LineString" and q.length > 0]


class Grid:
    """What is on the ground, on a fine grid, and how far each cell is from the nearest obstacle."""

    def __init__(self, x0: float, z0: float, w: float, h: float, cell: float) -> None:
        self.x0, self.z0, self.s = x0, z0, cell
        self.img = Image.new("L", (math.ceil(w / cell), math.ceil(h / cell)), NONE)
        self.pen = ImageDraw.Draw(self.img)

    def poly(self, rings: list[np.ndarray], code: int) -> None:
        px = [[tuple(v) for v in ((r[:, :2] - (self.x0, self.z0)) / self.s - 0.5)] for r in rings if len(r) >= 3]
        if not px:
            return
        if len(px) == 1:
            self.pen.polygon(px[0], fill=code)
            return
        a = np.array([v for r in px for v in r])
        lo, hi = np.floor(a.min(0)).astype(int) - 1, np.ceil(a.max(0)).astype(int) + 2
        m = Image.new("1", tuple(int(v) for v in hi - lo))
        d = ImageDraw.Draw(m)
        for i, r in enumerate(px):
            d.polygon([(x - lo[0], z - lo[1]) for x, z in r], fill=0 if i else 1)
        self.img.paste(code, (int(lo[0]), int(lo[1])), m)

    def shape(self, g: Any, code: int) -> None:
        for p in getattr(g, "geoms", [g]):
            if p.geom_type == "Polygon" and not p.is_empty:
                self.poly([np.asarray(p.exterior.coords), *[np.asarray(i.coords) for i in p.interiors]], code)

    def finish(self) -> None:
        self.code = np.asarray(self.img).copy()
        for side in (self.code[:4], self.code[-4:], self.code[:, :4], self.code[:, -4:]):
            side[:] = WALL  # places outside the map read as its border, so nobody walks there

    def cells(self, xz: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        c = np.floor((xz - (self.x0, self.z0)) / self.s).astype(int)
        return np.clip(c[..., 1], 0, self.code.shape[0] - 1), np.clip(c[..., 0], 0, self.code.shape[1] - 1)

    def at(self, xz: Any) -> np.ndarray:
        return self.code[self.cells(np.asarray(xz, float))]

    def clearance(self, free: np.ndarray) -> np.ndarray:
        """Distance to the nearest cell that is not free, metres, exact up to CAP (separable squared distance)."""
        n = int(CAP / self.s)
        H, W = free.shape
        out = np.empty((H, W), np.float16)
        for z in range(0, H, 1024):
            a, b = max(0, z - n), min(H, z + 1024 + n)
            f = free[a:b]
            g = np.where(f, n, 0).astype(np.int16)
            for k in range(1, W):  # distance along the row, both ways
                np.minimum(g[:, k], g[:, k - 1] + 1, out=g[:, k])
            for k in range(W - 2, -1, -1):
                np.minimum(g[:, k], g[:, k + 1] + 1, out=g[:, k])
            g2 = g.astype(np.int32) ** 2
            best = g2.copy()
            for k in range(1, n):
                np.minimum(best[k:], g2[:-k] + k * k, out=best[k:])
                np.minimum(best[:-k], g2[k:] + k * k, out=best[:-k])
            out[z:min(H, z + 1024)] = (np.sqrt(np.minimum(best, n * n)) * self.s)[z - a:z - a + min(1024, H - z)]
        return out


def sight(grid: Grid, a: Any, b: Any, ok: np.ndarray) -> bool:
    """Every 15 cm of the straight line from a to b lies on allowed cells (`ok` is indexed by code)."""
    a, b = np.asarray(a, float)[:2], np.asarray(b, float)[:2]
    t = np.linspace(0, 1, max(2, int(np.hypot(*(b - a)) / 0.15) + 1))[:, None]
    return bool(ok[grid.at(a + (b - a) * t)].all())


def allow(*codes: int) -> np.ndarray:
    m = np.zeros(9, bool)
    m[list(codes)] = True
    return m


class Network:
    """Planar walking lines on one or more levels, joined into nodes and edges."""

    def __init__(self) -> None:
        self.nodes: list[tuple[float, float, int]] = []
        self.index: dict[tuple[int, int, int], int] = {}
        self.edges: list[dict[str, Any]] = []

    def node(self, x: float, z: float, level: int) -> int:
        k = (round(x * 20), round(z * 20), level)
        if k not in self.index:
            self.index[k] = len(self.nodes)
            self.nodes.append((float(x), float(z), level))
        return self.index[k]

    def add(self, p: np.ndarray, kind: str, level: int, **extra: Any) -> None:
        a, b = self.node(*p[0][:2], level), self.node(*p[-1][:2], level)
        if a != b or len(p) > 3:
            self.edges.append({"a": a, "b": b, "p": np.asarray(p, float), "k": kind, "lv": level, **extra})

    def ends(self) -> dict[int, list[int]]:
        at: dict[int, list[int]] = defaultdict(list)
        for i, e in enumerate(self.edges):
            at[e["a"]].append(i)
            at[e["b"]].append(i)
        return at


def length(p: np.ndarray) -> float:
    return float(np.hypot(*np.diff(p[:, :2], axis=0).T).sum())


def settle(line: LineString, grid: Grid, room: np.ndarray, minimum: float, ok: np.ndarray) -> list[np.ndarray]:
    """Move a line sideways to where there is room to walk, and cut it where there is none."""
    if line.length < 0.6:
        return []
    n = max(2, round(line.length))
    p = np.array([line.interpolate(i / n, normalized=True).coords[0][:2] for i in range(n + 1)])
    t = np.gradient(p, axis=0)
    t /= np.maximum(np.hypot(t[:, 0], t[:, 1]), 1e-6)[:, None]
    side = np.stack([-t[:, 1], t[:, 0]], 1)
    off = np.arange(-1.5, 1.51, 0.125)
    cand = p[:, None] + side[:, None] * off[None, :, None]
    clear = room[grid.cells(cand)].astype(float)
    score = np.minimum(clear, 0.95) - 0.14 * np.abs(off)
    shift = off[score.argmax(1)]
    for _ in range(4):  # ease in and out of each sidestep
        q = np.pad(shift, 2, mode="edge")
        shift = (q[:-4] + 2 * q[1:-3] + 3 * q[2:-2] + 2 * q[3:-1] + q[4:]) / 9
    moved = p + side * shift[:, None]
    if n > 3:
        moved[1:-1] = (moved[:-2] + 2 * moved[1:-1] + moved[2:]) / 4
    c, code = room[grid.cells(moved)].astype(float), grid.at(moved)
    good = c >= minimum
    for i in np.flatnonzero(~good):  # a tight metre between two good ones is still passable
        good[i] = 0 < i < n and good[i - 1] and c[min(n, i + 1)] >= minimum and ok[code[i]]
    out, run = [], []
    for i in range(n + 1):
        joined = good[i] and (not run or sight(grid, moved[i - 1], moved[i], ok))
        if joined:
            run.append(moved[i])
            continue
        if len(run) > 1:
            out.append(np.array(run))
        run = [moved[i]] if good[i] else []
    if len(run) > 1:
        out.append(np.array(run))
    return out


def build(maps: Path = MAPS) -> tuple[dict[str, Any], dict[str, Any]]:
    import geopandas as gpd
    load = lambda n: json.loads((maps / n).read_text(encoding="utf-8"))
    cfg = json.loads((ROOT / "data/configs/ambient-life.json").read_text(encoding="utf-8"))
    manifest, ways, streets, decks, props, recs, water = (load(f"{n}.json") for n in ("manifest", "roads", "streets", "decks", "props", "buildings", "water"))
    t = manifest["terrain"]
    x0, z0, W, H = t["x0"], t["z0"], (t["nx"] - 1) * t["spacing"], (t["nz"] - 1) * t["spacing"]
    e0, n0 = manifest["origin"]["easting"], manifest["origin"]["northing"]
    ground, qa = sampler(maps, t), Counter()

    # --- what is drawn where ---
    grid = Grid(x0, z0, W, H, cfg["cell_m"])
    size, by = float(streets["size"]), defaultdict(list)
    for key, layers in streets["chunks"].items():
        ox, oz = (x0 + int(key.split("_")[0]) * size, z0 + int(key.split("_")[1]) * size)
        for code, ps in layers.items():
            by[code] += [[flat(r) / 100 + (ox, oz) for r in q] for q in ps]
    for code, value in (("p", PAVE), ("s", STREET), ("t", PAVE), ("f", PATH), ("i", KERB), ("k", KERB), ("c", KERB), ("l", RAIL), ("a", ROAD)):
        for rings in by[code]:
            grid.poly(rings, value)
    walls = [Polygon(flat(r["p"][0]), [flat(h) for h in r["p"][1:] if len(h) >= 6]).buffer(0) for r in recs if r["mh"] < 2.4]
    for p in walls:
        grid.shape(p, WALL)
    for r in water:
        grid.poly([flat(q) for q in r["p"]], WATER)
    for g in decks["groups"]:  # no headroom under low decks
        for ps in g["surfaces"].values():
            for q in ps:
                c = flat(q[0], 3)
                if c[:, 2].mean() - 1.2 - ground(*c[0, :2]) < 2.2:
                    grid.poly([c], RAIL)  # not walkable, but no wall either: decks join the ground here
    for q in decks["portals"]:
        s = np.array([-q["dz"], q["dx"]])
        a, d = np.array([q["x"], q["z"]]), np.array([q["dx"], q["dz"]])
        grid.poly([np.array([a - s * q["half"], a + s * q["half"], a + s * q["half"] + d * q["len"], a - s * q["half"] + d * q["len"]])], WALL)
    grid.finish()
    open_ground, walk = grid.code.copy(), allow(*WALK)
    print("surfaces drawn on grid", grid.code.shape, flush=True)
    # Street furniture narrows the way past it.
    furniture = Image.new("1", (grid.code.shape[1], grid.code.shape[0]))
    pen = ImageDraw.Draw(furniture)
    for q in props:
        c, r = ((q["x"] - x0) / grid.s - 0.5, (q["z"] - z0) / grid.s - 0.5), SOLID.get(q["k"])
        if r:
            pen.ellipse([c[0] - r / grid.s, c[1] - r / grid.s, c[0] + r / grid.s, c[1] + r / grid.s], fill=1)
        elif q["k"] in BOXES:
            hx, hz = BOXES[q["k"]]
            u, v = np.array([math.cos(q["r"]), math.sin(q["r"])]) / grid.s, np.array([-math.sin(q["r"]), math.cos(q["r"])]) / grid.s
            pen.polygon([tuple(np.array(c) + u * hx * a + v * hz * b) for a, b in ((1, 1), (1, -1), (-1, -1), (-1, 1))], fill=1)
    solid = np.asarray(furniture)
    room = grid.clearance(walk[grid.code] & ~solid)
    print("clearances measured", flush=True)

    # --- which mapped ways are open to walkers ---
    gpkg = ROOT / "data/processed/osm/newcastle-projected.gpkg"
    ids = lambda v: {f"way/{q.strip()}" for q in str(v).strip("[]").split(",")}
    graph = set().union(*(ids(v) for v in gpd.read_file(gpkg, layer="walk_edges", columns=["osmid"], ignore_geometry=True)["osmid"]))
    tags = gpd.read_file(gpkg, layer="highways", columns=["osm_key", "access", "foot", "footway"], ignore_geometry=True)
    shut = {r.osm_key for r in tags.itertuples() if r.foot in ("no", "private") or (r.access in ("private", "no", "customers", "delivery", "permit") and r.foot not in ("yes", "designated", "permissive"))}
    marked = {r.osm_key for r in tags.itertuples() if r.footway == "crossing"}
    base = lambda w: w["id"].split("~")[0]
    # OSMnx leaves cycle tracks out of its walking graph, but in the UK they are open to walkers unless tagged otherwise.
    public = lambda w: (base(w) in graph or w["c"] == "cycleway") and base(w) not in shut
    roads = [w for w in ways if w["kind"] == "road" and len(w["p"]) >= 4]
    foot = [w for w in roads if w["c"] in FOOT and not w["b"]]
    qa["foot_ways"], qa["foot_ways_open"] = len(foot), sum(map(public, foot))
    drive = [w for w in roads if w["c"] not in FOOT and not w["b"]]
    dl = [LineString(flat(w["p"])) for w in drive]
    dtree = shapely.STRtree(dl)

    # --- lines on the ground ---
    pieces: list[tuple[np.ndarray, str]] = []
    path_ok = allow(PAVE, STREET, PATH, KERB)
    for w in foot:
        if public(w):
            pieces += [(q, "f" if w["c"] != "pedestrian" else "s") for q in settle(LineString(flat(w["p"])), grid, room, 0.3, path_ok)]
    carriage = shapely.union_all([Polygon(r[0], r[1:]).buffer(0.02) for r in by["a"] if len(r[0]) >= 3], grid_size=0.01)
    for g in getattr(carriage.buffer(1.15, quad_segs=4), "geoms", []):
        for ring in (g.exterior, *g.interiors):
            for q in settle(LineString(ring.simplify(0.05).coords), grid, room, 0.42, path_ok):
                m = q[len(q) // 2]
                if grid.at(m) == PATH:
                    continue
                pieces.append((q, "p"))
    print(f"{len(pieces)} ground lines", flush=True)

    net = Network()
    # Cut every line where another crosses it, so they share a node.
    soup = shapely.union_all([LineString(q) for q, _ in pieces], grid_size=0.05)
    kind_tree = shapely.STRtree([LineString(q) for q, _ in pieces])
    for line in lines_of(soup):
        i = kind_tree.nearest(line.interpolate(0.5, normalized=True))
        net.add(np.asarray(line.coords)[:, :2], pieces[int(i)][1], 0)
    merge(net)

    def nearest(pt: Any, reach: float, level: int = 0, skip: set[int] = frozenset(), want: Any = None) -> tuple[float, int, np.ndarray] | None:
        """Closest point on an edge, optionally one that also passes a test."""
        tree, own = cache(net)
        found = sorted((own[int(i)][1].distance(Point(pt)), int(i)) for i in tree.query(Point(pt), predicate="dwithin", distance=reach))
        for d, i in found:
            e, l = own[i]
            if e in skip or net.edges[e]["lv"] != level or net.edges[e].get("x"):
                continue
            q = np.array(l.interpolate(l.project(Point(pt))).coords[0])
            if want is None or want(q):
                return d, e, q
        return None

    def bridge_gap(a: np.ndarray, b: np.ndarray, kind: str) -> None:
        links.append((a, b, kind))

    # --- short gaps between lines that share a surface ---
    links: list[tuple[np.ndarray, np.ndarray, str]] = []
    prune(net, 1.6)
    for node, es in net.ends().items():
        if len(es) != 1:
            continue
        a = np.array(net.nodes[node][:2])
        hit = nearest(a, 5.0, skip={es[0]}, want=lambda q: sight(grid, a, q, path_ok) and abs(ground(*a) - ground(*q)) < 0.8)
        if hit and hit[0] > 0.03:
            bridge_gap(a, hit[2], "l")
    splice(net, links)
    qa["short_links"] = len(links)

    # --- crossings ---
    links = []
    over = allow(PAVE, STREET, PATH, KERB, ROAD)
    e_points = json.loads((ROOT / "data/processed/extras/street_points.json").read_text(encoding="utf-8"))
    taken: list[tuple[float, float]] = []

    def cross(c: np.ndarray, direction: np.ndarray, half: float, kind: str) -> bool:
        """Join the pavement lines on both sides of a carriageway, straight across it."""
        if any(math.hypot(c[0] - a, c[1] - b) < 3.5 for a, b in taken):
            return False
        n = np.array([-direction[1], direction[0]])
        ends = []
        for s in (1, -1):
            hit = None
            for extra in (0, 4, 8, 12) if kind == "x" else (0,):  # on over a central island and the second carriageway
                e = c + n * s * (half + 1.15 + extra)
                hit = nearest(e, 4.5, want=lambda q: float((q - c) @ n) * s > half - 0.6 and sight(grid, c + n * s * max(0, half - 0.6), q, over))
                if hit:
                    break
            if not hit:
                return False
            ends.append(hit[2])
        links.append((ends[0], ends[1], kind))
        taken.append((float(c[0]), float(c[1])))
        return True

    for q in e_points:
        if q["k"] != "crossing":
            continue
        c = np.array([q["e"] - e0, n0 - q["n"]])
        near = [(dl[int(i)].distance(Point(c)), int(i)) for i in dtree.query(Point(c), predicate="dwithin", distance=3)]
        if not near:
            continue
        i = min(near)[1]
        if drive[i]["c"] in {"motorway", "motorway_link"}:
            continue
        c, d = on_line(dl[i], c)
        qa["mapped_crossings"] += 1
        qa["mapped_crossings_joined"] += cross(c, d, drive[i]["w"] / 2, "x")
    # Mapped footways that run across a carriageway.
    for w in roads:
        if w["b"] or w["c"] not in FOOT or not public(w):
            continue
        l = LineString(flat(w["p"]))
        for i in dtree.query(l, predicate="crosses"):
            r = drive[int(i)]
            if r["c"] in NO_CROSS and base(w) not in marked:
                continue
            for pt in getattr(dl[int(i)].intersection(l), "geoms", [dl[int(i)].intersection(l)]):
                if pt.geom_type == "Point" and (base(w) in marked or r["c"] in MINOR):
                    c, d = on_line(dl[int(i)], np.array(pt.coords[0]))
                    qa["footways_across_roads"] += cross(c, d, r["w"] / 2, "x")
    # Walking on past the mouth of a side street.
    joint: dict[tuple[float, float], list[int]] = defaultdict(list)
    for i, w in enumerate(drive):
        for c in {tuple(np.round(v, 1)) for v in flat(w["p"])}:
            joint[c].append(i)
    for c, use in joint.items():
        if len(use) < 2:
            continue
        for i in use:
            w, l = drive[i], dl[i]
            ends = [np.round(flat(w["p"])[0], 1), np.round(flat(w["p"])[-1], 1)]
            if w["c"] not in MINOR or w["w"] > 8.5 or not any(np.allclose(c, e) for e in ends):
                continue
            main = max((drive[j]["w"] for j in use if j != i), default=0)
            d = main / 2 + 1.4 + 1.0
            if l.length < d + 1:
                continue
            q = np.array(l.interpolate(d if np.allclose(c, ends[0]) else l.length - d).coords[0])
            q, dirn = on_line(l, q)
            qa["side_street_mouths"] += cross(q, dirn, w["w"] / 2, "m")
    splice(net, links)
    print(f"{len(links)} crossings", flush=True)

    # --- bridges ---
    hidden = {i for m in json.loads((ROOT / "public/assets/blender/landmarks.json").read_text(encoding="utf-8"))["models"] for i in m["replaces"]}
    deck_ends: list[tuple[np.ndarray, int]] = []

    def deck(p: np.ndarray, half: float, name: str | None, level: int) -> None:
        if length(p) < 1:
            return
        net.add(np.column_stack([p, np.full(len(p), half)]), "d", level, n=name)
        deck_ends.extend([(p[0], level), (p[-1], level)])

    def shifted(p: np.ndarray, off: float) -> np.ndarray:
        d = np.gradient(p[:, :2], axis=0)
        d /= np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-6)[:, None]
        return np.column_stack([p[:, 0] - d[:, 1] * off, p[:, 1] + d[:, 0] * off, p[:, 2]])

    def resample(p: np.ndarray, step: float) -> np.ndarray:
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))])
        q = np.linspace(0, s[-1], max(2, int(s[-1] / step) + 1))
        return np.column_stack([np.interp(q, s, p[:, k]) for k in range(3)])

    level = 0
    way3 = lambda w: np.column_stack([flat(w["p"]), w["y"]])
    for w in roads:
        if not w["b"] or not w.get("y") or base(w) in hidden or base(w) in shut or w["c"] in {"motorway", "motorway_link"}:
            continue
        level += 1
        if w["c"] in FOOT:
            if public(w) and w["w"] >= 1.5:
                deck(way3(w), max(0.3, max(w["w"], 2) / 2 - 0.75), w.get("n"), level)
        elif w.get("pw", 0) >= 1.2:
            for s in (-1, 1):
                deck(shifted(resample(way3(w), 6), s * (w["w"] / 2 + w["pw"] / 2)), w["pw"] / 2 - 0.45, w.get("n"), level)
                level += 1
    for m in cfg["model_footways"]["lanes"]:
        level += 1
        deck(np.array(m["line"], float), m["half"], m["name"], level)

    # Decks meet each other and the ground only at their ends, and only at the same height.
    joins = 0
    for i, (p, lv) in enumerate(deck_ends):
        a = net.node(p[0], p[1], lv)
        for q, other in deck_ends[i + 1:]:
            if other != lv and math.hypot(q[0] - p[0], q[1] - p[1]) < 4.5 and abs(q[2] - p[2]) < 0.6:
                b = net.node(q[0], q[1], other)
                net.edges.append({"a": a, "b": b, "p": np.array([[*p, 0.4], [*q, 0.4]]), "k": "d", "lv": lv, "x": 1})
                joins += 1
        if abs(p[2] - ground(p[0], p[1])) > 1.0:
            continue
        hit = nearest(p[:2], 9.0, want=lambda q: abs(ground(*q) + 0.16 - p[2]) < 1.3 and (math.hypot(q[0] - p[0], q[1] - p[1]) < 4 or not (grid.at(np.linspace(p[:2], q, 40)[6:]) == WATER).any()) and not (grid.at(np.linspace(p[:2], q, 40)) == WALL).any())
        if hit:
            b = split(net, hit[1], hit[2])
            net.edges.append({"a": a, "b": b, "p": np.array([[p[0], p[1], p[2], 0.5], [hit[2][0], hit[2][1], ground(*hit[2]) + LIFT_OF.get(int(grid.at(hit[2])), 0), 0.5]]), "k": "d", "lv": lv, "x": 1})
            joins += 1
    qa["deck_joins"] = joins

    # --- parts still cut off join by the shortest straight crossing of an ordinary road ---
    prune(net, 7.0)
    busy = [l.buffer(2) for l, w in zip(dl, drive) if w["c"] in NO_CROSS]
    btree = shapely.STRtree(busy or [Polygon()])
    for _ in range(3):
        part, total = components(net), Counter()
        for e in net.edges:
            total[part[e["a"]]] += length(e["p"])
        main_part = total.most_common(1)[0][0]
        best: dict[int, tuple[float, np.ndarray, np.ndarray]] = {}
        tree, own = cache(net)
        for e in net.edges:
            c = part[e["a"]]
            if c == main_part or total[c] < 60 or e["lv"] != 0:
                continue
            l = LineString(e["p"][:, :2])
            for d in np.arange(0.5, l.length, 5):
                a = np.array(l.interpolate(d).coords[0])
                for i in tree.query(Point(a), predicate="dwithin", distance=min(16.0, best.get(c, (16.0,))[0])):
                    f, g = own[int(i)]
                    if part[net.edges[f]["a"]] == c or net.edges[f]["lv"] != 0 or net.edges[f].get("x"):
                        continue
                    q = np.array(g.interpolate(g.project(Point(a))).coords[0])
                    gap = float(np.hypot(*(q - a)))
                    if gap < best.get(c, (16.0,))[0] and sight(grid, a, q, over) and abs(ground(*a) - ground(*q)) < 1.2 and not len(btree.query(LineString([a, q]), predicate="intersects")):
                        best[c] = (gap, a, q)
        if not best:
            break
        qa["parts_joined"] += len(best)
        splice(net, [(a, q, "m") for _, a, q in best.values()])

    # --- keep what is connected ---
    part = components(net)
    total = Counter()
    for e in net.edges:
        total[part[e["a"]]] += length(e["p"])
    qa["components_before"] = len(total)
    keep = {c for c, l in total.items() if l >= 260}
    qa["length_dropped_m"] = round(sum(l for c, l in total.items() if c not in keep))
    net.edges = [e for e in net.edges if part[e["a"]] in keep]
    merge(net)
    print(f"{len(net.edges)} edges in {len(keep)} parts", flush=True)

    # --- describe each edge ---
    street_lines = [(w.get("n"), LineString(flat(w["p"]))) for w in roads if w.get("n") and not w["b"]]
    stree = shapely.STRtree([l for _, l in street_lines])
    park = green_areas(gpd, gpkg, e0, n0)
    shapely.prepare(park)
    rivers = shapely.union_all([Polygon(flat(r["p"][0])).buffer(0) for r in water if r.get("k") == "river"])
    shapely.prepare(rivers)
    level_of = {n: lv for lv in ("medium", "high") for n in cfg["streets"][lv]}
    dens, order = cfg["density"], ["quiet", "low", "medium", "high"]
    names: dict[str, int] = {}
    out_edges, used = [], {}
    twins: dict[Any, list[tuple[float, np.ndarray]]] = defaultdict(list)
    for e in net.edges:
        p = e["p"]
        if e["k"] == "d":
            q = p if p.shape[1] == 4 else np.column_stack([p, np.full(len(p), 0.4)])
        else:
            l = LineString(p[:, :2])
            fine = shapely.segmentize(l, 2.5).simplify(0.07)
            c = np.asarray(shapely.segmentize(fine, 9).coords)
            codes = grid.at(c)
            q = np.column_stack([c, [LIFT_OF.get(int(k), 0.05) for k in codes], np.maximum(0.05, room[grid.cells(c)].astype(float) - 0.1)])
        q[0, :2], q[-1, :2] = net.nodes[e["a"]][:2], net.nodes[e["b"]][:2]
        m = q[len(q) // 2]
        same = twins[(frozenset((e["a"], e["b"])), e["k"])]
        if any(abs(length(p) - l) < 0.4 and np.hypot(*(m[:2] - o)) < 1.0 for l, o in same):  # one crossing or landing reached from two sources
            qa["duplicates_dropped"] += 1
            continue
        same.append((length(p), m[:2]))
        near = sorted((street_lines[int(i)][1].distance(Point(m[:2])), street_lines[int(i)][0]) for i in stree.query(Point(m[:2]), predicate="dwithin", distance=16))
        name = e.get("n") or (near[0][1] if near else None)
        lvl = level_of.get(name, "low" if name else "quiet")
        for zone in cfg["zones"]:
            if math.hypot(m[0] - zone["x"], m[1] - zone["z"]) < zone["r"]:
                lvl = max(lvl, zone["level"], key=order.index)
        wide = float(np.median(q[:, 3]))
        weight = dens[lvl] * min(1.5, 0.75 + wide * 0.28)
        in_park, by_river = bool(park.contains(Point(m[:2]))), rivers.distance(Point(m[:2])) < 14 and e["k"] != "d"
        if e["k"] in "xmdl" and length(p) < 25:
            weight = 0.0
        if name and name not in names:
            names[name] = len(names)
        dog = 3 if by_river or name in cfg["dog_streets"] else 3 if in_park else 1 if lvl in ("low", "quiet") else 0
        for k in ("a", "b"):
            used.setdefault(e[k], len(used))
        out_edges.append({"a": used[e["a"]], "b": used[e["b"]], "k": e["k"], "w": round(weight, 2), "g": dog, **({"n": names[name]} if name else {}), **({"v": 1} if by_river else {}),
                          "p": [round(float(v), 2) for v in q.ravel()]})
        qa[f"km_{e['k']}"] += length(p) / 1000
    nodes = [0.0] * (2 * len(used))
    for old, new in used.items():
        nodes[2 * new], nodes[2 * new + 1] = round(net.nodes[old][0], 2), round(net.nodes[old][1], 2)

    data: dict[str, Any] = {"version": 1, "nodes": nodes, "names": list(names), "edges": out_edges}
    from ambient_anchors import anchors
    data.update(anchors(cfg, grid, room, open_ground, data, props, recs, water, ground, qa, (x0, z0, W, H), (e0, n0)))
    qa.update({"nodes": len(used), "edges": len(out_edges), "components": len(keep)})
    return data, {k: round(v, 2) if isinstance(v, float) else v for k, v in qa.items()}


def on_line(l: LineString, c: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    d = l.project(Point(c))
    a, b = (np.array(l.interpolate(min(max(0, v), l.length)).coords[0]) for v in (d - 1, d + 1))
    v = b - a
    return np.array(l.interpolate(d).coords[0]), v / max(1e-6, float(np.hypot(*v)))


def green_areas(gpd: Any, gpkg: Path, e0: float, n0: float) -> Any:
    g = gpd.read_file(gpkg, layer="parks")
    g = g[g["leisure"].isin(["park", "garden", "common", "nature_reserve"]) | g["landuse"].isin(["grass", "recreation_ground", "village_green"])] if "leisure" in g else g
    return shapely.union_all([shapely.make_valid(shapely.transform(q, lambda c: np.column_stack([c[:, 0] - e0, n0 - c[:, 1]]))) for q in g.geometry])


_CACHE: dict[str, Any] = {}


def cache(net: Network) -> tuple[Any, list[tuple[int, LineString]]]:
    """Spatial index of the current ground edges, rebuilt when the network changes."""
    if _CACHE.get("stamp") != (id(net), len(net.edges), net.__dict__.get("rev", 0)):
        own = [(i, LineString(e["p"][:, :2])) for i, e in enumerate(net.edges) if len(e["p"]) > 1]
        _CACHE.update(stamp=(id(net), len(net.edges), net.__dict__.get("rev", 0)), own=own, tree=shapely.STRtree([l for _, l in own]))
    return _CACHE["tree"], _CACHE["own"]


def touch(net: Network) -> None:
    net.rev = net.__dict__.get("rev", 0) + 1


def split(net: Network, edge: int, q: np.ndarray) -> int:
    """Node at a point on an edge, dividing the edge there."""
    e = net.edges[edge]
    for k in ("a", "b"):
        n = net.nodes[e[k]]
        if math.hypot(n[0] - q[0], n[1] - q[1]) < 0.35:
            return e[k]
    l = LineString(e["p"][:, :2])
    # The caller may hold a stale index; find the piece that really carries the point.
    d = l.project(Point(q))
    n = net.node(q[0], q[1], e["lv"])
    first, second = (np.asarray(substring(l, a, b).coords)[:, :2] for a, b in ((0, d), (d, l.length)))
    first[-1] = second[0] = q[:2]
    tail = {**e, "a": n, "p": second}
    net.edges[edge] = {**e, "b": n, "p": first}
    net.edges.append(tail)
    touch(net)
    return n


def splice(net: Network, links: list[tuple[np.ndarray, np.ndarray, str]]) -> None:
    """Add straight links, dividing the edges they start and end on."""
    cuts: dict[int, list[np.ndarray]] = defaultdict(list)
    tree, own = cache(net)
    for a, b, _ in links:
        for q in (a, b):
            i = min((int(i) for i in tree.query(Point(q), predicate="dwithin", distance=0.2) if net.edges[own[int(i)][0]]["lv"] == 0), key=lambda i: own[i][1].distance(Point(q)), default=None)
            if i is not None:
                cuts[own[i][0]].append(q)
    snap: dict[tuple[float, float], int] = {}
    for i, qs in cuts.items():
        e = net.edges[i]
        l = LineString(e["p"][:, :2])
        at = sorted({round(l.project(Point(q)), 2): q for q in qs}.items())
        stops, ids = [0.0], [e["a"]]
        for d, q in at:
            if d < 0.35:
                snap[tuple(q)] = e["a"]
            elif d > l.length - 0.35:
                snap[tuple(q)] = e["b"]
            elif d - stops[-1] < 0.35:
                snap[tuple(q)] = ids[-1]
            else:
                v = l.interpolate(d).coords[0]
                snap[tuple(q)] = net.node(v[0], v[1], 0)
                stops.append(d)
                ids.append(snap[tuple(q)])
        stops.append(l.length)
        ids.append(e["b"])
        parts = []
        for k in range(len(stops) - 1):
            p = np.asarray(substring(l, stops[k], stops[k + 1]).coords)[:, :2]
            parts.append({**e, "a": ids[k], "b": ids[k + 1], "p": p})
        net.edges[i] = parts[0]
        net.edges += parts[1:]
    for a, b, kind in links:
        na, nb = snap.get(tuple(a)), snap.get(tuple(b))
        na = net.node(a[0], a[1], 0) if na is None else na
        nb = net.node(b[0], b[1], 0) if nb is None else nb
        if na != nb:
            net.edges.append({"a": na, "b": nb, "p": np.array([net.nodes[na][:2], net.nodes[nb][:2]]), "k": kind, "lv": 0})
    touch(net)


def prune(net: Network, shortest: float) -> None:
    """Remove short dead ends left where lines overlap or stop at a kerb."""
    for _ in range(6):
        at = net.ends()
        keep = [e for e in net.edges if e["k"] == "d" or length(e["p"]) >= shortest or (len(at[e["a"]]) > 1 and len(at[e["b"]]) > 1)]
        if len(keep) == len(net.edges):
            break
        net.edges = keep
        merge(net)
    touch(net)


def merge(net: Network) -> None:
    """Join edges that meet end to end with nothing else at the node."""
    groups: dict[tuple[str, int], list[int]] = defaultdict(list)
    at = net.ends()
    solo = {n for n, es in at.items() if len(es) == 2 and es[0] != es[1] and all(net.edges[i]["k"] in "psfl" and net.edges[i]["lv"] == 0 for i in es)}
    seen: set[int] = set()
    out = []
    for i, e in enumerate(net.edges):
        if i in seen:
            continue
        seen.add(i)
        chain, a, b, kinds = [e["p"]], e["a"], e["b"], Counter({e["k"]: length(e["p"])})
        if e["a"] in solo or e["b"] in solo:
            for forward in (True, False):
                while (b if forward else a) in solo and a != b:
                    n = b if forward else a
                    j = next((k for k in at[n] if k not in seen), None)
                    if j is None:
                        break
                    seen.add(j)
                    f = net.edges[j]
                    p, far = (f["p"], f["b"]) if f["a"] == n else (f["p"][::-1], f["a"])
                    kinds[f["k"]] += length(p)
                    if forward:
                        chain.append(p[1:])
                        b = far
                    else:
                        chain.insert(0, p[::-1][:-1])
                        a = far
        out.append({**e, "a": a, "b": b, "p": np.vstack(chain), "k": kinds.most_common(1)[0][0]} if len(chain) > 1 else e)
    del groups
    net.edges = [e for e in out if e["a"] != e["b"] or length(e["p"]) > 8]
    touch(net)


def components(net: Network) -> dict[int, int]:
    parent = list(range(len(net.nodes)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for e in net.edges:
        parent[find(e["a"])] = find(e["b"])
    return {i: find(i) for i in range(len(parent))}


def write(maps: Path = MAPS) -> dict[str, Any]:
    data, qa = build(maps)
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    (maps / "pedestrian.json").write_text(text, encoding="utf-8")
    path = maps / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    manifest["files"]["pedestrian"] = "pedestrian.json"
    path.write_text(json.dumps(manifest, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    qa["bytes"] = len(text.encode())
    (ROOT / "data/processed/pedestrian_qa.json").write_text(json.dumps(qa, indent=1), encoding="utf-8")
    return qa


if __name__ == "__main__":
    print(json.dumps(write(), indent=1))
    sys.exit(0)
