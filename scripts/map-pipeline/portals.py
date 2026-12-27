"""Where roads and paths go underground or through buildings.

OSM maps these stretches as tunnels and building passages, which the game does not draw. Without anything at their
mouths a road seems to climb a bank or run into a shop window. This stage finds the mouths:

* passages: a way enters a building outline. The building generator opens an archway there.
* portals:  a road or path meets rising ground. A solid concrete portal with a dark mouth closes the road.

Positions, widths and directions follow OSM; portal heights follow the terrain; their design is invented.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from typing import Any, Callable

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import substring

FOOT = {"footway", "path", "cycleway", "steps", "pedestrian", "bridleway"}
INSIDE_M = 3.0  # a way must run this far into a building to count as a passage, not a loosely drawn outline
CLEAR = {"foot": 2.6, "road": 4.8}
LID_M = 1.1  # structure above the mouth


def passages(ways: list[dict[str, Any]], buildings: list[dict[str, Any]]) -> tuple[dict[str, list[float]], int]:
    """Building id -> flat list of x, z, width, direction x, direction z (pointing into the building)."""
    recs = [b for b in buildings if b["mh"] < 0.5 and len(b["p"][0]) >= 6 and b["t"] not in ("roof", "bridge")]
    shapes = [Polygon(np.reshape(b["p"][0], (-1, 2)), [np.reshape(h, (-1, 2)) for h in b["p"][1:]]) for b in recs]
    shapes = [s if s.is_valid else s.buffer(0) for s in shapes]
    tree = shapely.STRtree(shapes)
    out: dict[str, list[tuple[float, ...]]] = defaultdict(list)
    for w in ways:
        line: LineString = w["line"]
        for i in tree.query(line, predicate="intersects"):
            inside = shapely.intersection(line, shapes[int(i)])
            for part in shapely.get_parts(inside):
                if part.geom_type != "LineString" or part.length < INSIDE_M:
                    continue
                s = sorted(line.project(Point(part.coords[k])) for k in (0, -1))
                for here, sign in ((s[0], 1), (s[1], -1)):
                    a, b = line.interpolate(here), line.interpolate(min(line.length, max(0, here + sign * 1.5)))
                    d = np.array([b.x - a.x, b.y - a.y])
                    d /= np.hypot(*d) or 1
                    before = Point(a.x - d[0] * 0.8, a.y - d[1] * 0.8)
                    if len(tree.query(before, predicate="intersects")) or shapes[int(i)].exterior.distance(a) > 0.05:  # joined buildings, or a way that starts indoors
                        continue
                    width = min(6.0, w["w"] + 0.4) if w["c"] not in FOOT else min(3.4, max(2.2, w["w"] + 0.2))
                    known = out[recs[int(i)]["id"]]
                    if all(np.hypot(q[0] - a.x, q[1] - a.y) > (q[2] + width) / 2 + 0.5 for q in known):
                        known.append((round(a.x, 2), round(a.y, 2), round(width, 2), round(d[0], 3), round(d[1], 3)))
    return {k: [v for q in sorted(qs) for v in q] for k, qs in sorted(out.items())}, sum(len(v) for v in out.values())


def portals(drawn: list[dict[str, Any]], tunnels: list[dict[str, Any]], buildings: list[dict[str, Any]], ground: Callable[[float, float], float]) -> tuple[list[dict[str, Any]], Counter[str]]:
    counts: Counter[str] = Counter()
    ends: dict[tuple[float, float], list[tuple[dict[str, Any], bool]]] = defaultdict(list)
    for w in drawn:
        for k in (0, -1):
            c = w["line"].coords[k]
            ends[(round(c[0], 1), round(c[1], 1))].append((w, k == 0))
    shapes = [Polygon(np.reshape(b["p"][0], (-1, 2))).buffer(0) for b in buildings if b["mh"] < 2 and len(b["p"][0]) >= 6]
    tree = shapely.STRtree(shapes)
    out: list[dict[str, Any]] = []
    for t in tunnels:
        for reverse in (False, True):
            inward = t["line"].reverse() if reverse else t["line"]
            c = inward.coords[0]
            for w, at_start in ends.get((round(c[0], 1), round(c[1], 1)), []):
                outside = w["line"] if not at_start else w["line"].reverse()  # runs towards the mouth
                approach = substring(outside, max(0, outside.length - 24), outside.length)
                path = LineString([*approach.coords, *list(inward.coords)[1:]])
                path = substring(path, 0, min(path.length, approach.length + 36))
                s = np.arange(0, path.length, 0.5)
                if len(s) < 16:
                    counts["short"] += 1
                    continue
                pts = shapely.line_interpolate_point(path, s)
                y = np.array([ground(p.x, p.y) for p in pts])
                foot = w["c"] in FOOT
                rise, run = (1.5, 12) if foot else (2.2, 16)
                steep = [i for i in range(len(s) - run) if y[i + run] - y[i] > rise]
                if not steep:
                    counts["level"] += 1
                    continue
                i = steep[0]
                while i + 2 < len(s) and y[i + 2] - y[i] < 0.12:  # walk on to the foot of the slope
                    i += 1
                need = y[i] + CLEAR["foot" if foot else "road"] + LID_M
                top = min(need, float(y[i:].max()))
                if top - y[i] < 2.7:
                    counts["low"] += 1
                    continue
                j = next(k for k in range(i, len(s)) if y[k] >= top - 0.05)
                a, b = pts[i], pts[j]
                d = np.array([b.x - a.x, b.y - a.y])
                length = float(np.hypot(*d))
                d /= length or 1
                half = w["w"] / 2 + (0.8 if foot else 2.4)
                body = LineString([(a.x, a.y), (a.x + d[0] * (length + 1), a.y + d[1] * (length + 1))]).buffer(half, cap_style="flat")
                if len(tree.query(body, predicate="intersects")) and len(tree.query(Point(a.x, a.y), predicate="dwithin", distance=1.0)):
                    counts["at_building"] += 1
                    continue
                if any(np.hypot(q["x"] - a.x, q["z"] - a.y) < 1.5 for q in out):
                    counts["duplicate"] += 1
                    continue
                out.append({"x": round(a.x, 2), "z": round(a.y, 2), "dx": round(float(d[0]), 4), "dz": round(float(d[1]), 4), "y": round(float(y[i]), 2), "top": round(top, 2), "len": round(length + 1, 2),
                            "half": round(half, 2), "mouth": round(w["w"] / 2 + 0.2, 2), "way": t["id"]})
                counts["portals"] += 1
    return out, counts
