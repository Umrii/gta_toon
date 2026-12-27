"""Checks the walking network against the map it was made from. Exit code 1 if any error-level check fails.

    python scripts/map-pipeline/validate_pedestrian.py [--write docs/reviews/pedestrian-validation.json]

pedestrian.py works on a raster of the drawn surfaces; these checks use the vector map instead, so they would catch a
mistake in the raster. Distances are to the walker's middle, sampled every metre.
"""
from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon

ROOT = Path(__file__).resolve().parents[2]
MAPS = ROOT / "public/maps/newcastle-core"
DRIVE = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street", "service"}


def area(rings: list[list[float]]) -> Polygon:
    r = [np.reshape(q, (-1, 2)) for q in rings]
    return shapely.make_valid(Polygon(r[0], r[1:]))


def sample(p: np.ndarray, step: float = 1.0) -> np.ndarray:
    """x, z, height, half-width along an edge."""
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))])
    t = np.linspace(0, s[-1], max(2, int(s[-1] / step) + 1))
    return np.column_stack([np.interp(t, s, p[:, k]) for k in range(4)])


def validate(net: dict[str, Any], buildings: list[dict[str, Any]], water: list[dict[str, Any]], ways: list[dict[str, Any]], bounds: tuple[float, float, float, float], replaced: set[str]) -> dict[str, Any]:
    checks: dict[str, dict[str, Any]] = {n: {"level": lv, "count": 0, "examples": []} for n, lv in {
        "bad_reference": "error", "bad_coordinates": "error", "outside_map": "error", "edge_ends_off_node": "error", "duplicate_edge": "error", "small_component": "error", "no_clearance": "error",
        "inside_building": "error", "in_water": "error", "on_railway": "error", "on_carriageway": "error", "deck_joins_ground_midway": "error", "bridge_not_connected": "error",
        "anchor_reference": "error", "dead_end": "warning"}.items()}

    def fail(name: str, detail: Any, n: int = 1) -> None:
        c = checks[name]
        c["count"] += n
        if len(c["examples"]) < 12:
            c["examples"].append(detail)

    nodes, edges = np.reshape(net["nodes"], (-1, 2)), net["edges"]
    x0, z0, x1, z1 = bounds
    degree, parent = Counter(), list(range(len(nodes)))

    def root(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    seen: set[Any] = set()
    owner, pts = [], []
    for i, e in enumerate(edges):
        if not (0 <= e["a"] < len(nodes) and 0 <= e["b"] < len(nodes)):
            fail("bad_reference", i)
            continue
        p = np.reshape(e["p"], (-1, 4)).astype(float)
        if not np.isfinite(p).all() or len(p) < 2:
            fail("bad_coordinates", i)
            continue
        if (p[:, 0] < x0 - 0.5).any() or (p[:, 0] > x1 + 0.5).any() or (p[:, 1] < z0 - 0.5).any() or (p[:, 1] > z1 + 0.5).any():
            fail("outside_map", i)
        if max(np.hypot(*(p[0, :2] - nodes[e["a"]])), np.hypot(*(p[-1, :2] - nodes[e["b"]]))) > 0.06:
            fail("edge_ends_off_node", i)
        if (p[:, 3] <= 0).any():
            fail("no_clearance", i)
        key = (min(e["a"], e["b"]), max(e["a"], e["b"]), e["k"], round(float(np.hypot(*np.diff(p[:, :2], axis=0).T).sum()), 1), round(float(p[len(p) // 2, 0]), 1))
        if key in seen:
            fail("duplicate_edge", i)
        seen.add(key)
        degree[e["a"]] += 1
        degree[e["b"]] += 1
        parent[root(e["a"])] = root(e["b"])
        q = sample(p)
        owner += [i] * len(q)
        pts.append(q)
    own, q = np.array(owner), np.concatenate(pts)
    kind = np.array([e["k"] for e in edges])[own]
    ground, points = kind != "d", shapely.points(q[:, 0], q[:, 1])

    def inside(name: str, shapes: list[Any], mask: np.ndarray, slack: float) -> None:
        """Samples of ground lines more than `slack` metres inside any shape."""
        at = np.flatnonzero(mask)
        shapes = [s for s in (s.buffer(-slack) if slack else s for s in shapes) if not s.is_empty]
        if not shapes or not len(at):
            return
        hit, _ = shapely.STRtree(shapes).query(points[at], predicate="within")
        per = Counter(int(own[at[h]]) for h in set(hit.tolist()))
        for i, n in per.most_common():
            m = at[[h for h in set(hit.tolist()) if own[at[h]] == i][0]]
            fail(name, [i, edges[i]["k"], round(float(q[m, 0]), 1), round(float(q[m, 1]), 1), f"{n} m"])

    inside("inside_building", [area(b["p"]) for b in buildings if b["mh"] < 2.2 and b["id"].split("@")[0] not in replaced], ground, 0.15)
    inside("in_water", [area(w["p"]) for w in water], ground, 0.3)
    line = lambda w: LineString(np.reshape(w["p"], (-1, 2)))
    level = lambda w: not w.get("b") and not w.get("tn") and not w.get("t")
    inside("on_railway", [line(w).buffer(1.2, cap_style="flat") for w in ways if w["kind"] == "rail" and level(w)], ground, 0)
    # A walker may be on the road only on a crossing, a side-street mouth, or where a mapped footway itself crosses.
    inside("on_carriageway", [line(w).buffer(w["w"] / 2 - 0.45, cap_style="flat") for w in ways if w["kind"] == "road" and w["c"] in DRIVE and level(w) and w["w"] > 2], np.isin(kind, ["p", "s"]), 0)

    size: Counter[int] = Counter()
    for e in edges:
        size[root(e["a"])] += float(np.hypot(*np.diff(np.reshape(e["p"], (-1, 4))[:, :2], axis=0).T).sum())
    for r, n in size.items():
        if n < 250:
            fail("small_component", [r, round(n)])
    total, main_part = sum(size.values()), size.most_common(1)[0]
    # Bridges: each named deck must belong to the main part of the network, so both landings are reachable.
    decks: dict[str, set[int]] = defaultdict(set)
    for e in edges:
        if e["k"] == "d" and "n" in e:
            decks[net["names"][e["n"]]].add(root(e["a"]))
    river = ("Gateshead Millennium Bridge", "Swing Bridge", "Tyne Bridge")
    bridges = {n: main_part[0] in decks.get(n, set()) for n in river}
    for n in river:
        if not bridges.get(n):
            fail("bridge_not_connected", n)
    flat, deck = defaultdict(list), defaultdict(list)
    for e in edges:
        p = np.reshape(e["p"], (-1, 4))
        for n, k in ((e["a"], 0), (e["b"], -1)):
            (deck if e["k"] == "d" else flat)[n].append(float(p[k, 2]))
    for n in deck:
        if len(deck[n]) > 1 and max(deck[n]) - min(deck[n]) > 1.0:
            fail("deck_joins_ground_midway", [n, *np.round(nodes[n], 1).tolist()])
    ends = [n for n, d in degree.items() if d == 1]
    checks["dead_end"]["count"] = len(ends)
    for name, column in (("benches", 2), ("views", 5)):
        for k, a in enumerate(net[name]):
            if a[column] >= len(edges) or (name == "views" and a[column] < 0):
                fail("anchor_reference", [name, k])
    for k, a in enumerate(net["perches"]):
        if not 0 <= a[5] < len(net["loops"]):
            fail("anchor_reference", ["perches", k])
    km: Counter[str] = Counter()
    for e in edges:
        km[e["k"]] += float(np.hypot(*np.diff(np.reshape(e["p"], (-1, 4))[:, :2], axis=0).T).sum()) / 1000
    return {"nodes": len(nodes), "edges": len(edges), "km": {k: round(v, 1) for k, v in sorted(km.items())}, "components": len(size), "main_component_share": round(main_part[1] / total, 3), "bridges_connected": bridges, "other_decks_connected": sum(main_part[0] in r for n, r in decks.items() if n not in river), "other_decks": len(set(decks) - set(river)),
            "usable_benches": sum(b[2] >= 0 for b in net["benches"]), "checks": checks, "errors": sum(c["count"] for c in checks.values() if c["level"] == "error"), "warnings": sum(c["count"] for c in checks.values() if c["level"] == "warning")}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write")
    args = ap.parse_args()
    load = lambda n: json.loads((MAPS / n).read_text(encoding="utf-8"))
    t = load("manifest.json")["terrain"]
    index = json.loads((ROOT / "public/assets/blender/landmarks.json").read_text(encoding="utf-8"))
    result = validate(load("pedestrian.json"), load("buildings.json"), load("water.json"), load("roads.json"), (t["x0"], t["z0"], t["x0"] + (t["nx"] - 1) * t["spacing"], t["z0"] + (t["nz"] - 1) * t["spacing"]), {i for m in index["models"] for i in m["replaces"]})
    if args.write:
        (ROOT / args.write).write_text(json.dumps(result, indent=1), encoding="utf-8")
    for name, c in result["checks"].items():
        print(f"{'ok  ' if not c['count'] else c['level'].upper():8}{name}: {c['count']} {c['examples'][:5] if c['count'] else ''}")
    print({k: v for k, v in result.items() if k != "checks"})
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
