"""Reproducible validation of the generated map. Exit code 1 if any error-level check fails.

    python scripts/map-pipeline/validate_map.py [--write docs/reviews/map-validation.json]

Errors are defects that must be fixed; warnings are data limits worth knowing about.
"""
from __future__ import annotations

import argparse
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import shapely
from shapely.geometry import Polygon

from classify import PROFILES

ROOT = Path(__file__).resolve().parents[2]
SOURCES = {"osm_height", "osm_levels_estimate", "lidar_estimate", "fallback_estimate", "manual_override"}


def footprint(rec: dict[str, Any]) -> Polygon:
    rings = [list(zip(r[0::2], r[1::2])) for r in rec["p"]]
    return Polygon(rings[0], rings[1:])


def validate(buildings: list[dict[str, Any]], provenance: dict[str, dict[str, Any]], bounds: tuple[float, float, float, float],
             overrides: dict[str, Any]) -> dict[str, Any]:
    checks: dict[str, dict[str, Any]] = defaultdict(lambda: {"level": "error", "count": 0, "examples": []})

    def fail(name: str, detail: Any, level: str = "error") -> None:
        c = checks[name]
        c["level"] = level
        c["count"] += 1
        if len(c["examples"]) < 12:
            c["examples"].append(detail)

    names = ["invalid_polygon", "invalid_coordinates", "outside_map", "duplicate_id", "duplicate_geometry", "overlapping_volumes", "impossible_height",
             "missing_height_provenance", "missing_classification", "invalid_roof", "override_without_reason", "orphan_part"]
    for n in names:
        checks[n]["level"] = "error"
    polys = []
    seen: Counter[str] = Counter(b["id"] for b in buildings)
    for k, n in seen.items():
        if n > 1:
            fail("duplicate_id", k)
    x0, z0, x1, z1 = bounds
    for b in buildings:
        flat = [v for r in b["p"] for v in r]
        if any(not math.isfinite(v) for v in flat) or any(len(r) < 6 or len(r) % 2 for r in b["p"]):
            fail("invalid_coordinates", b["id"])
            polys.append(Polygon())
            continue
        p = footprint(b)
        polys.append(p if p.is_valid else p.buffer(0))
        if not p.is_valid and p.buffer(0).symmetric_difference(shapely.make_valid(p)).area > 0.5:
            fail("invalid_polygon", [b["id"], shapely.is_valid_reason(p)])
        cx, cz = p.centroid.x, p.centroid.y
        if not (x0 - 60 <= cx <= x1 + 60 and z0 - 60 <= cz <= z1 + 60):
            fail("outside_map", b["id"])
        h, mh = b["h"], b["mh"]
        if not (0.4 <= h - mh and 0 <= mh < h <= 120):
            fail("impossible_height", [b["id"], h, mh])
        elif b["lvs"] == "osm" and not 2.0 <= (b.get("ea", h) - mh) / b["lv"] <= 8:
            fail("implausible_storey_height", [b["id"], h, b["lv"]], "warning")
        roof = b.get("roof")
        if roof and (not roof.get("pl") or any(not all(map(math.isfinite, pl)) for pl in roof["pl"]) or not mh < b["ea"] < h):
            fail("invalid_roof", b["id"])
        pr = provenance.get(b["id"])
        if pr is None or b["src"] not in SOURCES or not pr["height_reason"] or pr["height_confidence"] not in {"high", "medium", "low"}:
            fail("missing_height_provenance", b["id"])
        elif pr["part_of"] and not any(k.startswith(pr["part_of"] + "@") and k != b["id"] for k in provenance):
            fail("orphan_part", b["id"])
        if b.get("pf") not in PROFILES or pr is None or not pr["style"]["reason"] or not pr["style"]["source"]:
            fail("missing_classification", b["id"])
    tree = shapely.STRtree(polys)
    for i, p in enumerate(polys):
        for j in tree.query(p, predicate="intersects"):
            j = int(j)
            if j <= i:
                continue
            area = p.intersection(polys[j]).area
            if area < 1.5:  # footprints are stored to 0.1 m, so shared walls overlap by a sliver
                continue
            a, b = buildings[i], buildings[j]
            band = min(a["h"], b["h"]) - max(a["mh"], b["mh"])
            smaller = min(p.area, polys[j].area)
            if band > 0.5:
                if area / (p.area + polys[j].area - area) > 0.9:
                    fail("duplicate_geometry", [a["id"], b["id"]])
                elif area / smaller > 0.04 and area > 3:
                    parts = "part" in (a["role"], b["role"])
                    fail("overlapping_building_parts" if parts else "overlapping_volumes",
                         [a["id"], b["id"], round(area, 1), round(area / smaller, 2)], "warning" if parts else "error")
    for k, o in overrides.items():
        if not o.get("reason") or not o.get("source"):
            fail("override_without_reason", k)
    low = sum(1 for p in provenance.values() if p["height_confidence"] == "low")
    return {"buildings": len(buildings), "low_confidence_heights": low, "checks": {k: dict(v) for k, v in checks.items()},
            "errors": sum(c["count"] for c in checks.values() if c["level"] == "error"),
            "warnings": sum(c["count"] for c in checks.values() if c["level"] == "warning")}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write")
    args = ap.parse_args()
    out = ROOT / "public/maps/newcastle-core"
    t = json.loads((out / "manifest.json").read_text(encoding="utf-8"))["terrain"]
    bounds = (t["x0"], t["z0"], t["x0"] + (t["nx"] - 1) * t["spacing"], t["z0"] + (t["nz"] - 1) * t["spacing"])
    prov = {r["id"]: r for r in json.loads((ROOT / "data/processed/building_provenance.json").read_text(encoding="utf-8"))}
    overrides = json.loads((ROOT / "data/configs/building-overrides.json").read_text(encoding="utf-8"))["overrides"]
    result = validate(json.loads((out / "buildings.json").read_text(encoding="utf-8")), prov, bounds, overrides)
    if args.write:
        (ROOT / args.write).write_text(json.dumps(result, indent=2), encoding="utf-8")
    for name, c in result["checks"].items():
        print(f"{'ok  ' if not c['count'] else c['level'].upper():8}{name}: {c['count']} {c['examples'][:4] if c['count'] else ''}")
    print(f"{result['buildings']} volumes, {result['errors']} errors, {result['warnings']} warnings")
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
