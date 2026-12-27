"""Phase 1 quality audit of the generated runtime map.

Read-only: reads public/maps/newcastle-core/*, data/processed/osm/newcastle-projected.gpkg and the
LiDAR rasters, and writes data/processed/audit/phase1_audit.json. No network access.

Usage:  .venv\\Scripts\\python scripts/map-pipeline/audit_runtime_map.py
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import rasterio
import rasterio.features
import shapely
from pyproj import Geod, Proj, Transformer
from shapely.geometry import LineString, Polygon, box, shape
from shapely.ops import linemerge, unary_union

ROOT = Path(__file__).resolve().parents[2]
MAP = ROOT / "public/maps/newcastle-core"
GPKG = ROOT / "data/processed/osm/newcastle-projected.gpkg"
LIDAR = ROOT / "data/processed/lidar"
OUT = ROOT / "data/processed/audit"
DRIVE = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary",
         "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street", "service"}


def load(name: str) -> Any:
    return json.loads((MAP / name).read_text(encoding="utf-8"))


def ring_poly(rings: list[list[float]]) -> Polygon:
    pts = [list(zip(r[0::2], r[1::2])) for r in rings]
    return Polygon(pts[0], pts[1:])


def line(flat: list[float]) -> LineString:
    return LineString(list(zip(flat[0::2], flat[1::2])))


def main() -> None:
    manifest = load("manifest.json")
    buildings = load("buildings.json")
    roads = load("roads.json")
    water = load("water.json")
    landmarks = load("landmarks.json")
    cfg = json.loads((ROOT / "data/configs/newcastle-core.json").read_text(encoding="utf-8"))
    o = manifest["origin"]
    e0, n0 = o["easting"], o["northing"]
    to_bng = Transformer.from_crs(4326, 27700, always_xy=True)
    report: dict[str, Any] = {"generated_from": manifest["generated_at"]}

    def to_local(e: float, n: float) -> tuple[float, float]:
        return e - e0, n0 - n

    # ---------------- origin ----------------
    ce, cn = to_bng.transform(o["longitude"], o["latitude"])
    osm_b = gpd.read_file(GPKG, layer="buildings")
    lm_gdf = gpd.read_file(GPKG, layer="landmarks")
    mon = lm_gdf[lm_gdf["name"].fillna("").str.contains("Grey's Monument|Earl Grey", regex=True)]
    origin: dict[str, Any] = {"configured_latlon_to_bng_error_m": round(math.hypot(ce - e0, cn - n0), 3)}
    if not mon.empty:
        c = mon.geometry.iloc[0]
        cen = c.centroid
        origin["osm_feature"] = f"{mon['osm_element_type'].iloc[0]}/{mon['osm_id'].iloc[0]}"
        origin["osm_feature_geom"] = c.geom_type
        origin["osm_feature_area_m2"] = round(c.area, 1)
        origin["osm_centroid_bng"] = [round(cen.x, 1), round(cen.y, 1)]
        origin["offset_from_origin_m"] = round(math.hypot(cen.x - e0, cen.y - n0), 1)
        origin["offset_local_xz"] = [round(v, 1) for v in to_local(cen.x, cen.y)]
        to_wgs = Transformer.from_crs(27700, 4326, always_xy=True)
        lon, lat = to_wgs.transform(cen.x, cen.y)
        origin["osm_centroid_latlon"] = [round(lat, 6), round(lon, 6)]
    report["origin"] = origin

    # ---------------- scale and orientation ----------------
    proj = Proj("EPSG:27700")
    f = proj.get_factors(o["longitude"], o["latitude"])
    geod = Geod(ellps="WGS84")
    # Far-apart pairs of named OSM landmarks: compare runtime distance with the geodesic on WGS84.
    lm = {d["n"]: d for d in landmarks["landmarks"]}
    to_wgs = Transformer.from_crs(27700, 4326, always_xy=True)
    pairs = []
    items = sorted(landmarks["landmarks"], key=lambda d: d["x"])
    for a, b in [(items[0], items[-1]), (min(items, key=lambda d: d["z"]), max(items, key=lambda d: d["z"]))]:
        la = to_wgs.transform(a["x"] + e0, n0 - a["z"])
        lb = to_wgs.transform(b["x"] + e0, n0 - b["z"])
        _, _, gd = geod.inv(la[0], la[1], lb[0], lb[1])
        rd = math.hypot(a["x"] - b["x"], a["z"] - b["z"])
        pairs.append({"a": a["n"], "b": b["n"], "runtime_m": round(rd, 2), "geodesic_ellipsoid_m": round(gd, 2),
                      "ratio": round(rd / gd, 6)})
    # Transform round trip: runtime outline centroids vs projected GPKG centroids.
    by_id = {f"{t}/{i}": g for t, i, g in zip(osm_b["osm_element_type"], osm_b["osm_id"], osm_b.geometry)}
    errs = []
    for b in buildings:
        if b["role"] != "outline" or "#" in b["id"]:
            continue
        g = by_id.get(b["id"])
        if g is None or len(getattr(g, "geoms", [g])) != 1:
            continue
        rc = ring_poly(b["p"]).centroid
        lx, lz = to_local(g.centroid.x, g.centroid.y)
        errs.append(math.hypot(rc.x - lx, rc.y - lz))
    report["scale_orientation"] = {
        "bng_point_scale_factor_at_origin": round(f.meridional_scale, 6),
        "grid_convergence_deg": round(f.meridian_convergence, 3),
        "note": "Runtime metres are BNG grid metres. Ground distance = grid / scale factor; heights are ODN.",
        "landmark_pairs": pairs,
        "outline_centroid_vs_gpkg_m": {"n": len(errs), "median": round(float(np.median(errs)), 3),
                                        "max": round(float(np.max(errs)), 3)},
        "axis_check": "x increases east, z increases south (z = N0 - N)",
    }

    # ---------------- boundary ----------------
    bb = cfg["bbox"]
    corners = [to_bng.transform(lon, lat) for lon, lat in
               [(bb["west"], bb["south"]), (bb["east"], bb["south"]), (bb["east"], bb["north"]), (bb["west"], bb["north"])]]
    bbox_local = Polygon([to_local(*c) for c in corners])
    t = manifest["terrain"]
    terrain_box = box(t["x0"], t["z0"], t["x0"] + (t["nx"] - 1) * t["spacing"], t["z0"] + (t["nz"] - 1) * t["spacing"])
    polys = [ring_poly(b["p"]) for b in buildings]
    outside_bbox = [b["id"] for b, p in zip(buildings, polys) if not bbox_local.contains(p)]
    outside_terrain = [b["id"] for b, p in zip(buildings, polys) if not terrain_box.contains(p)]
    report["boundary"] = {
        "bbox_local_bounds": [round(v, 1) for v in bbox_local.bounds],
        "terrain_bounds": [round(v, 1) for v in terrain_box.bounds],
        "terrain_covers_bbox": bool(terrain_box.buffer(1).contains(bbox_local)),
        "buildings_crossing_bbox_edge_kept_whole": len(outside_bbox),
        "buildings_outside_terrain": outside_terrain,
    }
    # Missing source buildings
    rendered_base = {b["id"].split("#")[0] for b in buildings}
    src_ids = set(by_id)
    missing = sorted(src_ids - rendered_base)
    report["boundary"]["source_outlines_not_rendered"] = len(missing)
    report["boundary"]["source_outlines_not_rendered_sample"] = missing[:15]

    # LiDAR evidence for missing blocks: compact raised areas (nDSM > 4 m, >= 150 m2) with no footprint.
    with rasterio.open(LIDAR / "dtm_1m.tif") as dtm_r, rasterio.open(LIDAR / "dsm_1m.tif") as dsm_r:
        dtm = dtm_r.read(1, masked=True).filled(np.nan)
        dsm = dsm_r.read(1, masked=True).filled(np.nan)
        transform = dsm_r.transform
    ndsm = dsm - dtm
    bng_polys = [shapely.affinity.affine_transform(p, [1, 0, 0, -1, e0, n0]) for p in polys]
    road_lines_bng = []
    for r in roads:
        if r.get("b"):
            road_lines_bng.append(shapely.affinity.affine_transform(line(r["p"]), [1, 0, 0, -1, e0, n0]).buffer(r["w"] / 2 + 2))
    water_bng = [shapely.affinity.affine_transform(ring_poly(w["p"]), [1, 0, 0, -1, e0, n0]) for w in water]
    covered = rasterio.features.rasterize([(p.buffer(2), 1) for p in bng_polys + road_lines_bng],
                                          out_shape=ndsm.shape, transform=transform, fill=0, dtype="uint8")
    raised = (np.nan_to_num(ndsm, nan=0) > 4) & (covered == 0)
    # Roughness: buildings have planar roofs; tree crowns are rough. Use 3x3 DSM range.
    from numpy.lib.stride_tricks import sliding_window_view
    pad = np.pad(np.nan_to_num(dsm, nan=0), 1, mode="edge")
    win = sliding_window_view(pad, (3, 3))
    rough = win.max(axis=(2, 3)) - win.min(axis=(2, 3))
    smooth_raised = raised & (rough < 1.0)
    cands = []
    bbox_bng = Polygon(corners)
    for geom, val in rasterio.features.shapes(smooth_raised.astype("uint8"), mask=smooth_raised, transform=transform):
        g = shape(geom)
        if g.area < 150 or not bbox_bng.contains(g.centroid):
            continue
        if any(w.contains(g.centroid) for w in water_bng):
            continue
        lx, lz = to_local(g.centroid.x, g.centroid.y)
        cands.append({"x": round(lx, 1), "z": round(lz, 1), "area_m2": round(g.area), "compactness":
                      round(4 * math.pi * g.area / g.length ** 2, 2)})
    cands.sort(key=lambda c: -c["area_m2"])
    report["boundary"]["lidar_unmapped_raised_smooth_areas"] = {
        "method": "DSM-DTM > 4 m, 3x3 DSM range < 1 m (planar), >= 150 m2, outside footprints+2 m, bridges and water",
        "count": len(cands), "total_area_m2": int(sum(c["area_m2"] for c in cands)), "largest": cands[:12],
    }

    # ---------------- duplicates ----------------
    tree = shapely.STRtree(polys)
    dup, overlap_same_height = [], []
    for i, p in enumerate(polys):
        for j in tree.query(p, predicate="intersects"):
            if j <= i:
                continue
            q = polys[j]
            inter = p.intersection(q).area
            if inter < 1:
                continue
            a, b = buildings[i], buildings[j]
            v_overlap = min(a["h"], b["h"]) - max(a["mh"], b["mh"])
            frac = inter / min(p.area, q.area)
            iou = inter / p.union(q).area
            rec = {"a": a["id"], "b": b["id"], "roles": [a["role"], b["role"]], "iou": round(iou, 2),
                   "overlap_of_smaller": round(frac, 2), "vertical_overlap_m": round(v_overlap, 1)}
            if v_overlap > 0.5 and frac > 0.5:
                dup.append(rec)
            elif v_overlap > 0.5 and inter > 5:
                overlap_same_height.append(rec)
    report["duplicates"] = {
        "pairs_overlap_gt50pct_same_height_band": len(dup), "pairs": dup[:20],
        "pairs_partial_overlap_gt5m2": len(overlap_same_height),
        "partial_sample": sorted(overlap_same_height, key=lambda r: -r["overlap_of_smaller"])[:10],
    }

    # ---------------- road / building alignment ----------------
    union_b = unary_union([p for p, b in zip(polys, buildings) if b["t"] not in {"roof", "bridge"} and b["mh"] < 2])
    rows = []
    for r in roads:
        if r["kind"] != "road" or r.get("b"):
            continue
        ln = line(r["p"])
        inside = ln.intersection(union_b).length
        ribbon = ln.buffer(r["w"] / 2, cap_style="flat")
        ov = ribbon.intersection(union_b).area
        rows.append((r, ln.length, inside, ribbon.area, ov))
    def agg(sel):
        L = sum(x[1] for x in sel); I = sum(x[2] for x in sel); A = sum(x[3] for x in sel); O = sum(x[4] for x in sel)
        return {"ways": len(sel), "length_m": round(L), "centreline_inside_buildings_m": round(I),
                "centreline_inside_pct": round(100 * I / L, 2) if L else 0,
                "ribbon_area_inside_buildings_pct": round(100 * O / A, 2) if A else 0}
    drive = [x for x in rows if x[0]["c"] in DRIVE]
    foot = [x for x in rows if x[0]["c"] not in DRIVE]
    worst = sorted([x for x in drive if x[2] > 3], key=lambda x: -x[2])[:12]
    osm_hw = gpd.read_file(GPKG, layer="highways")
    hw_tags = {f"{t}/{i}": (c, lv, ly) for t, i, c, lv, ly in zip(
        osm_hw["osm_element_type"], osm_hw["osm_id"], osm_hw.get("covered"), osm_hw.get("level"), osm_hw.get("layer"))}
    report["alignment"] = {
        "drive": agg(drive), "foot_cycle": agg(foot),
        "drive_ways_centreline_through_buildings_gt3m": len([x for x in drive if x[2] > 3]),
        "worst_drive": [{"id": x[0]["id"], "class": x[0]["c"], "name": x[0].get("n"), "inside_m": round(x[2], 1),
                         "x": round(line(x[0]["p"]).interpolate(0.5, normalized=True).x),
                         "z": round(line(x[0]["p"]).interpolate(0.5, normalized=True).y),
                         "osm_covered_level_layer": [None if (isinstance(v, float) and math.isnan(v)) else v
                                                     for v in hw_tags.get(x[0]["id"], (None, None, None))]}
                        for x in worst],
    }

    # ---------------- Tyne Bridge ----------------
    river = [w for w in water if w.get("k") == "river"]
    river_poly = unary_union([ring_poly(w["p"]) for w in river])
    tb = [r for r in roads if re.search("Tyne Bridge", r.get("n") or "")]
    bridge_ways = [r for r in tb if r.get("b")]
    merged = linemerge([line(r["p"]) for r in bridge_ways])
    parts = list(merged.geoms) if merged.geom_type == "MultiLineString" else [merged]
    water_y = max((w["y"] for w in river), default=0.0)
    tb_rep = {"named_ways": len(tb), "bridge_ways": len(bridge_ways), "merged_chains": len(parts), "chains": []}
    for ln in parts:
        crosses = ln.intersection(river_poly).length
        tb_rep["chains"].append({"length_m": round(ln.length, 1), "over_river_m": round(crosses, 1),
                                 "start": [round(c) for c in ln.coords[0]], "end": [round(c) for c in ln.coords[-1]],
                                 "both_ends_on_land": bool(not river_poly.contains(shapely.Point(ln.coords[0]))
                                                           and not river_poly.contains(shapely.Point(ln.coords[-1])))})
    deck_y = [y for r in bridge_ways for y in (r.get("y") or [])]
    if deck_y:
        tb_rep["deck_y_min_max_m_odn"] = [round(min(deck_y), 1), round(max(deck_y), 1)]
        over = [y for r in bridge_ways for (x, z), y in zip(zip(r["p"][0::2], r["p"][1::2]), r["y"] or [])
                if river_poly.contains(shapely.Point(x, z))]
        if over:
            tb_rep["deck_y_over_river_m_odn"] = [round(min(over), 1), round(max(over), 1)]
            tb_rep["clearance_above_lidar_water_m"] = round(min(over) - water_y, 1)
    tb_rep["hero"] = landmarks.get("heroes", {}).get("tyne_bridge")
    report["tyne_bridge"] = tb_rep
    # Other bridges crossing the river
    crossing = Counter()
    for r in roads:
        if r.get("b") and line(r["p"]).intersects(river_poly):
            crossing[(r["kind"], r.get("n") or r["c"])] += 1
    report["river_crossings"] = [{"kind": k, "name": n, "ways": c} for (k, n), c in sorted(crossing.items())]

    # ---------------- river continuity ----------------
    rp = river_poly
    comps = list(rp.geoms) if rp.geom_type == "MultiPolygon" else [rp]
    minx, miny, maxx, maxy = bbox_local.bounds
    report["river"] = {
        "river_polygons": len(river), "components": len(comps),
        "holes": sum(len(c.interiors) for c in comps),
        "hole_areas_m2": sorted([round(Polygon(h).area) for c in comps for h in c.interiors], reverse=True),
        "bounds": [round(v) for v in rp.bounds], "bbox_x_range": [round(minx), round(maxx)],
        "touches_west_and_east_bbox_edges": bool(rp.bounds[0] <= minx + 5 and rp.bounds[2] >= maxx - 5),
        "surface_y_m_odn": sorted({w["y"] for w in river}),
        "all_water": [{"id": w["id"], "k": w.get("k"), "area_m2": round(ring_poly(w["p"]).area)} for w in water],
    }

    # ---------------- heights ----------------
    hs = {}
    csv = ROOT / "data/processed/building_heights.csv"
    import pandas as pd
    hdf = pd.read_csv(csv)
    report["heights_csv_columns"] = list(hdf.columns)
    src = Counter(b["src"] for b in buildings)
    conf = Counter(b["conf"] for b in buildings)
    cross = Counter((b["src"], b["conf"]) for b in buildings)
    hs["source_counts"] = dict(src)
    hs["confidence_counts"] = dict(conf)
    hs["source_x_confidence"] = {f"{k[0]}|{k[1]}": v for k, v in sorted(cross.items())}
    areas = [p.area for p in polys]
    hs["by_floor_area_pct"] = {s: round(100 * sum(a for a, b in zip(areas, buildings) if b["src"] == s) / sum(areas), 1)
                               for s in src}
    out = []
    for b, p in zip(buildings, polys):
        h = b["h"]
        flags = []
        if h > 30 and p.area < 120:
            flags.append("tall_thin")
        if h > 3.0 and p.area < 6:
            flags.append("tiny_footprint")
        if b.get("lv") and b["lvs"] == "osm" and h / b["lv"] > 6.5:
            flags.append("high_storey_height")
        if b.get("lv") and b["lvs"] == "osm" and h / b["lv"] < 2.2:
            flags.append("low_storey_height")
        if flags:
            out.append({"id": b["id"], "name": b.get("n"), "t": b["t"], "h": h, "lv": b.get("lv"), "src": b["src"],
                        "area_m2": round(p.area), "flags": flags})
    hs["flagged"] = Counter(f for o_ in out for f in o_["flags"])
    hs["flagged_sample"] = out[:25]
    # Levels vs LiDAR disagreements from the CSV.
    if {"lidar_p90", "h", "src"}.issubset(hdf.columns):
        lv = hdf[(hdf["src"] == "osm_levels_estimate") & hdf["lidar_p90"].notna()].copy()
        lv["diff"] = lv["h"] - lv["lidar_p90"]
        big = lv[lv["diff"].abs() > 10].sort_values("diff", key=abs, ascending=False)
        hs["levels_vs_lidar_gt10m"] = int(len(big))
        hs["levels_vs_lidar_gt10m_sample"] = big.head(12)[[c for c in ["id", "n", "h", "lidar_p90", "diff"]
                                                          if c in big.columns]].round(1).to_dict("records")
    # Base elevation vs ground spread (floating / buried walls).
    hs["fallback_types"] = dict(Counter(b["t"] for b in buildings if b["src"] == "fallback_estimate").most_common(10))
    report["heights"] = hs

    # ---------------- roofs ----------------
    tags_roof = {k: v for k, v in zip(
        [f"{t}/{i}" for t, i in zip(osm_b["osm_element_type"], osm_b["osm_id"])], osm_b["roof:shape"]) if isinstance(v, str)}
    rendered_roof = {b["id"]: (b.get("roof") or {}).get("s", "flat") for b in buildings}
    miss = Counter()
    miss_ids = []
    for k, v in tags_roof.items():
        r = rendered_roof.get(k)
        if r is None:
            continue
        expect = {"gabled": "gabled", "hipped": "hipped", "pyramidal": "pyramidal", "flat": "flat"}.get(v)
        if expect != r:
            miss[f"{v}->{r}"] += 1
            miss_ids.append({"id": k, "tag": v, "rendered": r, "name": rendered_name(buildings, k)})
    report["roofs"] = {"rendered": dict(Counter(rendered_roof.values())), "tagged": dict(Counter(tags_roof.values())),
                       "tag_not_rendered": dict(miss), "tag_not_rendered_ids": miss_ids[:20],
                       "untagged_rendered_flat": sum(1 for b in buildings if not b.get("roof") and b["id"] not in tags_roof)}

    # ---------------- hero / custom modelling candidates ----------------
    want = ["Central Station", "Cathedral", "St Nicholas", "Castle", "Black Gate", "Theatre Royal", "Grainger Market",
            "St James", "Civic Centre", "Laing", "Discovery", "Baltic", "Sage", "Glasshouse", "Monument", "Gateshead Millennium",
            "Swing Bridge", "High Level", "Queen Elizabeth", "King Edward", "Redheugh", "Guildhall", "Earl Grey",
            "St Mary", "Lit & Phil", "Literary", "Northern Stage", "Eldon", "Tyne Bridge", "Bessie Surtees", "Custom House"]
    found: dict[str, list[str]] = {}
    for w_ in want:
        hits = sorted({f"building:{b.get('n')}" for b in buildings if w_.lower() in (b.get("n") or "").lower()} |
                      {f"way:{r.get('n')}" for r in roads if r.get("b") and w_.lower() in (r.get("n") or "").lower()})
        found[w_] = hits[:6]
    report["hero_candidates_found"] = found
    special = Counter(b["t"] for b in buildings if b["t"] in {"cathedral", "church", "train_station", "castle", "chapel",
                                                              "tower", "civic", "museum", "public", "stadium", "bridge"})
    report["special_types"] = dict(special)

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "phase1_audit.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=1, default=str))


def rendered_name(buildings: list[dict[str, Any]], key: str) -> str | None:
    for b in buildings:
        if b["id"] == key:
            return b.get("n")
    return None


if __name__ == "__main__":
    main()
