"""Heights where bridges meet the ground, and the raised approaches beyond them.

The terrain grid is far coarser than the 1 m LiDAR, so it flattens the embankments that carry a road up to its
bridge, and OSM often stops tagging `bridge` before a viaduct ends. Both left decks hanging above the street.
Here every ground way that joins a deck is followed outwards along the measured surface until that surface meets
the terrain grid; the followed part becomes a raised approach (`rp`) with its own heights.

A way is only followed while the measured surface continues without a step, so a street passing under a deck, or a
path that reaches it by lift or stairs, is never joined to it.
"""
from __future__ import annotations

import math
from collections import Counter, defaultdict, deque
from typing import Any, Callable

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import substring

Sampler = Callable[[float, float], float]
SLOPE, STEP_SLOPE = 0.12, 0.7   # steepest change per metre accepted as the same surface
NOISE = 0.2                      # LiDAR noise, kerbs, markings
LANDED = 0.15                    # closer to the grid than this counts as on the ground
MAX_RUN = 260                    # metres followed along one way


def key(c: Any) -> tuple[float, float]:
    return round(c[0], 1), round(c[1], 1)


def median3(sample: Sampler, e: float, n: float) -> float:
    return float(np.nanmedian([sample(e + dx, n + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]))


def end_height(node: tuple[float, float], outward: list[LineString], dtm: Sampler, dsm: Sampler) -> tuple[float, str]:
    """Height of a deck where it leaves the bridge. `outward` are the ground ways that start there.

    A single pixel at the end often straddles the quay or abutment wall, so the ways beyond it decide."""
    top, ground = median3(dsm, *node), median3(dtm, *node)
    probes = [l.interpolate(min(7.0, l.length)) for l in outward if l.length >= 1.0]
    if not probes:
        return (top, "surface") if 4.0 <= top - ground <= 15.0 else (ground, "ground")
    for p in probes:
        s = median3(dsm, p.x, p.y)
        smooth = np.nanstd([dsm(p.x + a, p.y + b) for a in (-1, 0, 1) for b in (-1, 0, 1)]) < 0.35
        if smooth and abs(s - top) <= 1.2:
            return top, "surface"
    return float(np.median([median3(dtm, p.x, p.y) for p in probes])), "ground"


def follow(line: LineString, start: float, sign: int, y: float, slope: float, mesh: Sampler, dtm: Sampler, dsm: Sampler, known: dict[int, float]) -> tuple[list[tuple[int, float]], str]:
    """Walk one metre at a time from `start`; returns (metre, height) pairs and how the walk ended:
    landed, end (still raised at the end of the way) or lost (the surface stopped)."""
    out: list[tuple[int, float]] = []
    miss = low = 0
    last = int(math.floor(line.length)) if sign > 0 else 0
    d = int(round(start))
    if abs(d - start) > 0.6:
        d = int(start)
    while (d <= last if sign > 0 else d >= last) and len(out) < MAX_RUN:
        if d in known and out:
            return out, "joined"
        p = line.interpolate(d)
        near = min((median3(dsm, p.x, p.y), median3(dtm, p.x, p.y)), key=lambda c: abs(c - y))
        if abs(near - y) <= slope * (miss + 1) + NOISE:
            y, miss = near, 0
        else:
            miss += 1
            if miss > 6:
                return out[:-6] if len(out) > 6 else [], "lost"
        out.append((d, y))
        low = low + 1 if y - mesh(p.x, p.y) < LANDED else 0
        if low >= 2:
            return out, "landed"
        d += sign
    return out, "end"


def smooth(ys: np.ndarray) -> np.ndarray:
    for _ in range(4):
        ys = np.r_[ys[0], (ys[:-2] + 2 * ys[1:-1] + ys[2:]) / 4, ys[-1]] if len(ys) > 2 else ys
    return ys


def raise_approaches(ways: list[dict[str, Any]], mesh: Sampler, dtm: Sampler, dsm: Sampler) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Split ground ways that continue a bridge deck into a raised approach and the rest."""
    counts: Counter[str] = Counter()
    lines = {i: LineString(w["_coords"]) for i, w in enumerate(ways) if not w["_bridge"]}
    at: dict[tuple[Any, ...], list[tuple[int, float]]] = defaultdict(list)
    for i, l in lines.items():
        travelled = 0.0
        for k, c in enumerate(ways[i]["_coords"]):
            travelled += math.dist(ways[i]["_coords"][k - 1], c) if k else 0
            at[(ways[i]["kind"], *key(c))].append((i, travelled))
    queue: deque[tuple[tuple[Any, ...], float]] = deque()
    for w in ways:
        if w["_bridge"] and w.get("y"):
            for c, y in ((w["_coords"][0], w["y"][0]), (w["_coords"][-1], w["y"][-1])):
                queue.append(((w["kind"], *key(c)), y))
    profile: dict[int, dict[int, float]] = defaultdict(dict)
    seen: set[tuple[Any, ...]] = set()
    steps: list[dict[str, Any]] = []
    while queue:
        node, y = queue.popleft()
        if node in seen:
            continue
        seen.add(node)
        if y - mesh(node[1], node[2]) < LANDED + 0.05:
            continue
        for i, start in at.get(node, []):
            l, w = lines[i], ways[i]
            for sign in (1, -1):
                if (l.length - start if sign > 0 else start) < 1.0:
                    continue
                run, how = follow(l, start, sign, y, STEP_SLOPE if w["c"] == "steps" else SLOPE, mesh, dtm, dsm, profile[i])
                if len(run) < 3:
                    counts["level_changes"] += 1  # stairs, lift or a street passing below
                    steps.append({"way": w["id"], "e": node[1], "n": node[2], "deck": round(y, 2), "ground": round(mesh(node[1], node[2]), 2)})
                    continue
                if how == "lost":  # measured surface ended early: come down at a walkable slope if there is room
                    d, h = run[-1]
                    while 1 <= d + sign <= l.length - 1:
                        d, h = d + sign, h - 0.1
                        p = l.interpolate(d)
                        g = mesh(p.x, p.y)
                        run.append((d, max(h, g)))
                        if h <= g:
                            how = "graded"
                            break
                    else:
                        how = "end"
                counts[f"approach_{how}"] += 1
                for d, h in run:
                    profile[i].setdefault(d, h)
                if how == "end":
                    end = ways[i]["_coords"][-1 if sign > 0 else 0]
                    queue.append(((w["kind"], *key(end)), run[-1][1]))
                reach = {d for d, _ in run}
                for c_node, others in ((k2, v) for k2, v in ((((w["kind"], *key(c))), at[(w["kind"], *key(c))]) for c in w["_coords"]) if len(v) > 1):
                    d = next((q for j, q in others if j == i), None)
                    if d is not None and int(round(d)) in reach:
                        queue.append((c_node, profile[i][int(round(d))]))
    out: list[dict[str, Any]] = []
    for i, w in enumerate(ways):
        prof = profile.get(i)
        if not prof:
            out.append(w)
            continue
        l = lines[i]
        ds = np.array(sorted(prof))
        cuts = np.split(ds, np.flatnonzero(np.diff(ds) > 1) + 1)
        cursor = 0.0
        for run in cuts:
            if len(run) < 3:
                continue
            a, b = float(run[0]), float(run[-1])
            a, b = (0.0 if a < 1.5 else a), (l.length if l.length - b < 1.5 else b)
            if a - cursor > 0.5:
                out.append({**w, "_coords": list(substring(l, cursor, a).coords)})
            ys = smooth(np.array([prof[int(d)] for d in run]))
            at_d = sorted({a, b, *np.arange(a, b, 3.0).tolist(), *[d for d in (l.project(Point(c)) for c in w["_coords"]) if a < d < b]})
            pts = [l.interpolate(d) for d in at_d]
            hs = np.interp(at_d, run, ys)
            for e, k in ((0, 1), (-1, -2)):  # a landed end meets the terrain mesh exactly
                g = mesh(pts[e].x, pts[e].y)
                if abs(hs[e] - g) < 0.35:
                    hs[e] = g
            over = [h - median3(dtm, p.x, p.y) for h, p in zip(hs, pts)]
            out.append({**w, "id": f"{w['id']}~{int(a)}", "_coords": [(p.x, p.y) for p in pts], "_bridge": True, "y": [round(float(h), 2) for h in hs], "rp": 1 if np.median(over) < 1.0 else 2})
            counts["approach_metres"] += int(b - a)
            counts["approaches_solid" if np.median(over) < 1.0 else "approaches_raised"] += 1
            cursor = b
        if l.length - cursor > 0.5:
            out.append({**w, "_coords": list(substring(l, cursor, l.length).coords)})
    return out, {**dict(counts), "level_change_nodes": steps}
