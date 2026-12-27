"""Bridge decks and raised approaches as merged surfaces at deck height.

Drawing every way as its own ribbon laid pavements across carriageways wherever decks join. Here the ways are grouped
so that no two members overlap at different levels, and each group is unioned in plan like the streets on the ground.
Heights come from the ways' own profiles, blended where ways meet, so surfaces that share an edge share its heights.
"""
from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import Any, Callable

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import linemerge

FOOT = {"footway", "path", "cycleway", "steps", "pedestrian", "bridleway"}
EDGE = 0.3      # strip that carries the parapet
LEVEL = 1.0     # overlapping ways further apart than this in height are on different levels
FINE = 0.03     # metres; outlines are simplified this much
CELL = 4.0      # surfaces are cut into cells so that they follow curved profiles
SLOT = 3.6      # gaps up to this wide between level decks are decked over, as on the approaches they stand for
TOUCH = 0.6     # a deck this close to the ground replaces the street surface below it


def polys(g: Any) -> list[Polygon]:
    return [p for p in shapely.get_parts(g, return_index=False) for p in ([p] if p.geom_type == "Polygon" else polys(p) if p.geom_type in ("MultiPolygon", "GeometryCollection") else []) if p.area > 1e-4]


def flat(g: Any) -> Any:
    """Only the areas of a result: overlays may leave points and lines behind."""
    parts = polys(g)
    return shapely.union_all(parts, grid_size=0.01) if parts else Polygon()


class Way:
    def __init__(self, w: dict[str, Any]):
        self.w = w
        self.xy = np.array(w["p"], float).reshape(-1, 2)
        self.y = np.array(w["y"], float)
        self.line = LineString(self.xy)
        self.d = np.r_[0, np.cumsum(np.hypot(*np.diff(self.xy, axis=0).T))]
        self.foot = w["c"] in FOOT and w["kind"] == "road"
        self.rail = w["kind"] == "rail"
        self.half = max(w["w"], 2 if self.foot else 4) / 2
        self.pave = 0.0 if self.foot or self.rail else float(w.get("pw", 0))
        self.outer = self.half + self.pave
        self.shape = self.line.buffer(self.outer, cap_style="flat", join_style="mitre", mitre_limit=2)
        self.nodes = [(round(x, 1), round(z, 1)) for x, z in self.xy]

    def height(self, x: np.ndarray, z: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Height at the nearest point of the centreline, and the distance to it as a share of the half width."""
        p = shapely.points(x, z)
        return np.interp(shapely.line_locate_point(self.line, p), self.d, self.y), shapely.distance(self.line, p) / self.outer


def conflict(a: Way, b: Way) -> bool:
    if a.rail != b.rail:
        return True
    if not a.shape.intersects(b.shape):
        return False
    over = a.shape.intersection(b.shape)
    if over.area < 0.05:
        return False
    pts = shapely.get_coordinates(over)
    return bool(np.abs(a.height(*pts.T)[0] - b.height(*pts.T)[0]).max() > LEVEL)


def group(ways: list[Way]) -> list[list[Way]]:
    """Connected decks that can lie in one plan. Ways that touch each other are kept together where levels allow."""
    tree = shapely.STRtree([w.shape.buffer(SLOT / 2) for w in ways])
    left = set(range(len(ways)))
    out = []
    while left:
        seed = min(left, key=lambda i: (-ways[i].half, i))
        left.discard(seed)
        members, front, refused = [seed], [seed], set()
        while front:
            i = front.pop(0)
            for j in sorted(int(k) for k in tree.query(ways[i].shape.buffer(SLOT / 2), predicate="intersects")):
                if j not in left or j in refused:
                    continue
                near = [m for m in members if ways[m].shape.dwithin(ways[j].shape, SLOT)]
                mid = ways[j].line.interpolate(0)
                beside = [m for m in near if set(ways[m].nodes) & set(ways[j].nodes)]
                if not beside:  # side by side: only when level with each other
                    a, b = shapely.shortest_line(ways[i].line, ways[j].line).coords
                    if abs(ways[i].height(np.array([a[0]]), np.array([a[1]]))[0][0] - ways[j].height(np.array([b[0]]), np.array([b[1]]))[0][0]) > 0.35:
                        continue
                if any(conflict(ways[m], ways[j]) for m in near) or mid.is_empty:
                    refused.add(j)
                    continue
                left.discard(j)
                members.append(j)
                front.append(j)
        out.append([ways[i] for i in members])
    return out


def build(records: list[dict[str, Any]], hidden: set[str], ground_at: Callable[[float, float], float], junction_radius: float) -> tuple[dict[str, Any], list[Polygon], dict[str, Any]]:
    """Returns the runtime file, the low deck areas that replace ground surfaces, and counts."""
    decks = [Way(w) for w in records if w.get("b") and w.get("y") and len(w["y"]) * 2 == len(w["p"]) and len(w["p"]) >= 4 and w["id"] not in hidden]
    decks = [d for d in decks if d.line.length > 0.05]
    ground = [w for w in records if not w.get("b") and w["kind"] == "road" and len(w["p"]) >= 4]
    glines = [LineString(np.array(w["p"]).reshape(-1, 2)) for w in ground]
    gtree = shapely.STRtree(glines)
    uses: dict[tuple[float, float], set[str]] = defaultdict(set)
    for w in records:
        for x, z in np.array(w["p"]).reshape(-1, 2):
            uses[(round(x, 1), round(z, 1))].add(w["id"])
    counts: Counter[str] = Counter()
    out, low = [], []
    for members in group(decks):
        def heights(x: np.ndarray, z: np.ndarray, members: list[Way] = members) -> np.ndarray:
            hs, ds = zip(*[m.height(x, z) for m in members])
            weight = 1 / (np.array(ds) + 0.02) ** 5
            return (np.array(hs) * weight).sum(0) / weight.sum(0)

        nodes = Counter(n for m in members for n in set(m.nodes))
        joint = {n: [m for m in members if n in m.nodes] for n, k in nodes.items() if k > 1}
        discs = lambda pick, r: [Point(n).buffer(min(r(m) for m in ms), quad_segs=5) for n, ms0 in joint.items() if len(ms := [m for m in ms0 if pick(m)]) > 1]  # noqa: E731
        ribbon = lambda m, h: m.line.buffer(h, cap_style="flat", join_style="mitre", mitre_limit=2)  # noqa: E731
        rail = members[0].rail
        drive = [m for m in members if not m.foot and not m.rail]
        feet = [m for m in members if m.foot]
        carriage = shapely.union_all([ribbon(m, m.half) for m in drive] + discs(lambda m: not m.foot, lambda m: m.half), grid_size=0.01)
        body = shapely.union_all([m.shape for m in members] + discs(lambda m: True, lambda m: m.outer), grid_size=0.01)
        rounded = shapely.union_all([carriage.buffer(junction_radius, quad_segs=4).buffer(-junction_radius, quad_segs=4)]) if len(drive) > 1 else carriage
        carriage = flat(shapely.intersection(rounded, body, grid_size=0.01))
        body = flat(shapely.union_all([body, body.buffer(SLOT / 2, join_style="mitre").buffer(-SLOT / 2, join_style="mitre")], grid_size=0.01))  # slots between parallel decks
        # Streets that meet the deck at its own level keep their way through its pavement.
        for i in gtree.query(body, predicate="intersects"):
            w = ground[int(i)]
            if w["c"] in FOOT:
                continue
            q = shapely.intersection(glines[int(i)].buffer(w["w"] / 2, cap_style="flat"), body)
            if q.is_empty or q.area < 0.05:
                continue
            c = q.representative_point()
            if abs(heights(np.array([c.x]), np.array([c.y]))[0] - ground_at(c.x, c.y)) < TOUCH:
                carriage = flat(shapely.union_all([carriage, flat(q)], grid_size=0.01))
        body = flat(body.simplify(FINE))  # vertices closer than this to a straight edge only cost triangles
        carriage = flat(shapely.intersection(carriage.simplify(FINE), body, grid_size=0.01))
        side = flat(shapely.difference(body, carriage, grid_size=0.01))
        outline = shapely.union_all([body, shapely.union_all([body] + [ribbon(m, m.outer + EDGE) for m in members], grid_size=0.01).simplify(FINE)], grid_size=0.01)
        strip = flat(shapely.difference(outline, body, grid_size=0.01))
        layers = {"l": body} if rail else {"a": carriage, "p": side}
        layers["k"] = strip
        x0, z0, x1, z1 = outline.bounds
        cells = [box(i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL) for i in range(math.floor(x0 / CELL), math.ceil(x1 / CELL)) for j in range(math.floor(z0 / CELL), math.ceil(z1 / CELL))]
        cells = [cells[int(i)] for i in shapely.STRtree(cells).query(outline, predicate="intersects")]

        def ring(coords: Any) -> list[float]:
            p = np.asarray(coords)[:-1]
            return np.c_[p, heights(p[:, 0], p[:, 1])].round(2).ravel().tolist()

        surfaces = {code: [[ring(r.coords) for r in [q.exterior, *q.interiors]] for piece in shapely.intersection(np.array(cells, dtype=object), shape, grid_size=0.01) for q in polys(piece) if q.area > 0.002]
                    for code, shape in layers.items() if not shape.is_empty}
        edges = []
        for q in polys(outline):
            q = orient(shapely.segmentize(q, CELL))
            edges += [ring(r.coords) for r in [q.exterior, *q.interiors]]
        kerbs = []
        if not rail and not side.is_empty and not carriage.is_empty:
            k = shapely.intersection(shapely.segmentize(side.boundary, CELL), carriage.buffer(0.015))
            k = linemerge(k) if k.geom_type == "MultiLineString" else k
            for l in shapely.get_parts(k):
                if l.geom_type == "LineString" and l.length > 0.1:
                    p = np.asarray(l.coords)
                    kerbs.append(np.c_[p, heights(p[:, 0], p[:, 1])].round(2).ravel().tolist())
        # Where other ways carry on from this group, no parapet may close the way.
        ids = {m.w["id"] for m in members}
        gates = [[*n, round(m.outer + 0.35, 2)] for m in members for n in {m.nodes[0], m.nodes[-1]} if uses[n] - ids]
        out.append({"ways": sorted(ids), "surfaces": surfaces, "edges": edges, "kerbs": kerbs, "gates": gates, **({"rail": 1} if rail else {}), **({"foot": 1} if not drive and feet else {})})
        for c in cells:
            m = c.centroid
            q = shapely.intersection(c, body)
            if not q.is_empty and abs(heights(np.array([m.x]), np.array([m.y]))[0] - ground_at(m.x, m.y)) < TOUCH:
                low += polys(q)
        counts["groups"] += 1
        counts["ways"] += len(members)
        counts["surface_m2"] += int(body.area)
    return {"groups": out}, low, dict(counts)
