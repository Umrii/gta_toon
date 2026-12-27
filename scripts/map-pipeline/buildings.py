"""Turn OSM footprints + LiDAR into runtime building volumes with full provenance.

Returns runtime records (what the browser loads) and provenance rows (every input kept: OSM height and
levels, LiDAR percentiles, chosen height, source, confidence, reason, override). See massing.py and
classify.py for the rules.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

import massing
from classify import NATURAL_MATERIAL, classify
from heights import LidarEvidence, lidar_assessment, parse_length_m, parse_levels, resolve_min_height, storey_height

ROOT = Path(__file__).resolve().parents[2]
MATERIAL_TAGS = {"brick": "brick", "stone": "stone", "sandstone": "stone", "limestone": "stone", "granite": "stone", "glass": "glass",
                 "concrete": "concrete", "metal": "metal", "steel": "metal", "plaster": "render", "render": "render", "wood": "wood",
                 "timber_framing": "wood", "cement_block": "concrete"}
NOT_A_BUILDING = re.compile(r"\b(WALL|WALLS|GATE|GATES|RAILING|KIOSK|STATUE|STEPS|LAMP|TOMB|BOLLARD|FOUNTAIN|BRIDGE|VIADUCT|MEMORIAL|BOUNDARY|PIERS)\b")


def raster_sampler(raster) -> Any:
    """Vectorised nearest-cell sampling of a build_runtime_map.Raster."""
    t, data = raster.transform, raster.data
    rows, cols = data.shape

    def sample(xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
        c = np.clip(((xs - t.c) / t.a).astype(int), 0, cols - 1)
        r = np.clip(((ys - t.f) / t.e).astype(int), 0, rows - 1)
        return data[r, c].astype(float)
    return sample


class Context:
    """Street names, bridges and listings around a footprint."""

    def __init__(self, highways, railways, listed: list[dict[str, Any]], clean) -> None:
        self.clean = clean
        lines, names, bridges = [], [], []
        for frame, default in ((highways, 7.0), (railways, 5.0)):
            for _, r in frame.iterrows():
                if r.geometry is None or "Line" not in r.geometry.geom_type:
                    continue
                if clean(r.get("bridge")) not in (None, "no"):
                    bridges.append(r.geometry.buffer((parse_length_m(r.get("width")) or default) / 2 + 1.0))
                name = clean(r.get("name"))
                if name and default == 7.0 and clean(r.get("highway")) not in {"steps", "footway", "path", "cycleway"}:
                    lines.append(r.geometry)
                    names.append(name)
        self.lines, self.names = shapely.STRtree(lines), names
        self.bridges = unary_union(bridges) if bridges else Polygon()
        shapely.prepare(self.bridges)
        self.listed = [x for x in listed if not NOT_A_BUILDING.search(x["name"].upper()) or "BUILDING" in x["name"].upper()]
        self.listed_tree = shapely.STRtree([Point(x["e"], x["n"]) for x in self.listed])

    def street(self, geom) -> str | None:
        idx, dist = self.lines.query_nearest(geom, max_distance=30, return_distance=True, all_matches=False)
        return self.names[int(idx[0])] if len(idx) else None

    def listing(self, geom) -> dict[str, Any] | None:
        hits = self.listed_tree.query(geom.buffer(4), predicate="intersects")
        if not len(hits):
            return None
        order = {"I": 0, "II*": 1, "II": 2}
        return min((self.listed[int(i)] for i in hits), key=lambda x: (order.get(x["grade"], 3), x["entry"]))

    def under_bridge(self, geom) -> bool:
        return self.bridges.intersects(geom) and self.bridges.intersection(geom).area > 0.35 * geom.area


def planes_from_tag(tags: dict[str, Any], poly: Polygon, shape: str, rise: float) -> list[tuple[float, float, float]] | None:
    """Roof planes (relative to the ridge height 0) for a mapped roof:shape over the footprint's long axis."""
    rect = poly.minimum_rotated_rectangle
    c = np.asarray(rect.exterior.coords)[:4]
    d0, d1 = c[1] - c[0], c[2] - c[1]
    l0, l1 = np.hypot(*d0), np.hypot(*d1)
    along, across, L, W = (d0 / l0, d1 / l1, l0, l1) if l0 >= l1 else (d1 / l1, d0 / l0, l1, l0)
    if str(tags.get("roof:orientation", "")).lower() == "across":
        along, across, L, W = across, along, W, L
    m = c.mean(0)

    def plane(direction: np.ndarray, slope: float, offset: float = 0.0) -> tuple[float, float, float]:
        g = -direction * slope
        return float(g[0]), float(g[1]), float(-g @ m + offset)
    s = rise / (W / 2)
    if shape == "gabled":
        return [plane(across, s), plane(-across, s)]
    if shape == "hipped":
        extra = max(0.0, (L - W) / 2) * s
        return [plane(across, s), plane(-across, s), plane(along, s, extra), plane(-along, s, extra)]
    if shape == "pyramidal":
        t = rise / (L / 2)
        return [plane(across, s), plane(-across, s), plane(along, t), plane(-along, t)]
    return None


TAG_SHAPES = {"gabled": "gabled", "gambrel": "gabled", "saltbox": "gabled", "round": "gabled", "hipped": "hipped", "half-hipped": "hipped",
              "mansard": "hipped", "pyramidal": "pyramidal", "cone": "pyramidal"}


def build(cfg: dict[str, Any], local, dtm, dsm, outlines, parts, highways, railways, clean, stable_hash, parse_colour
          ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    mcfg, ccfg = cfg["massing"], cfg["classification"]
    dsm_at, dtm_at = raster_sampler(dsm), raster_sampler(dtm)
    listed_path = ROOT / "data/processed/extras/listed_buildings.json"
    listed = json.loads(listed_path.read_text(encoding="utf-8")) if listed_path.exists() else []
    overrides = json.loads((ROOT / "data/configs/building-overrides.json").read_text(encoding="utf-8"))["overrides"]
    ctx = Context(highways, railways, listed, clean)
    qa: dict[str, Any] = {"source_outlines": len(outlines), "source_parts": len(parts), "listed_records": len(listed)}
    stats: Counter[str] = Counter()

    def ground(geom, q: float = 5) -> float:
        a, b, c, d = geom.bounds
        xs, ys = np.meshgrid(np.arange(a + 0.5, c + 0.5), np.arange(b + 0.5, d + 0.5))
        inside = shapely.contains_xy(geom, xs, ys)
        v = dtm_at(xs[inside], ys[inside]) if inside.any() else dtm_at(*np.array([[geom.representative_point().x], [geom.representative_point().y]]))
        v = v[np.isfinite(v)]
        return float(np.percentile(v, q)) if len(v) else 0.0

    def median_height(geom) -> float:
        ps = [p for p in massing.polygons(geom) if p.area > 4]
        if not ps:
            return float("nan")
        g = massing.sample_grid(max(ps, key=lambda p: p.area), dsm_at, 0.0)
        vals = g.h[g.mask]
        return float(np.median(vals)) - ground(geom, 50) if len(vals) else float("nan")

    # --- 1. Simple 3D Buildings parts -------------------------------------------------------------
    volumes: list[massing.Volume] = []
    part_geoms = list(parts.geometry) if len(parts) else []
    part_tree = shapely.STRtree([p.representative_point() for p in part_geoms]) if part_geoms else None
    names: dict[str, str] = {}
    for _, row in outlines.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        geom, key, role = row.geometry, str(tags["osm_key"]), "outline"
        if part_tree is not None:
            inside = part_tree.query(geom, predicate="contains")
            if len(inside):
                union = unary_union([part_geoms[int(i)] for i in inside])
                cover = geom.intersection(union).area / geom.area
                for i in inside:
                    names[str(parts.iloc[int(i)]["osm_key"])] = clean(tags.get("name")) or ""
                if cover >= cfg["parts_cover_outline_fraction"]:
                    stats["outlines_replaced_by_parts"] += 1
                    continue
                geom, role = geom.difference(union), "outline_minus_parts"
                stats["outlines_minus_parts"] += 1
        volumes.append(massing.Volume(key, geom, tags, role))
    part_rows = [(r.drop(labels="geometry").to_dict(), r.geometry) for _, r in parts.iterrows()]

    # --- 2. Overlaps ------------------------------------------------------------------------------
    volumes, overlap_audit = massing.resolve_overlaps(volumes, median_height)
    for tags, geom in part_rows:
        volumes.append(massing.Volume(str(tags["osm_key"]), geom, tags, "part"))

    # --- 3. Heights, tiers, roofs, style ----------------------------------------------------------
    records: list[dict[str, Any]] = []
    provenance: list[dict[str, Any]] = []
    roof_top: dict[str, float] = {}
    order = sorted(volumes, key=lambda v: v.min_height_from is not None)
    neighbours = [v.geom for v in volumes]
    ntree = shapely.STRtree(neighbours)
    tol = cfg["footprint_simplify_tolerance_m"]
    core = cfg["materials"]["historic_core"]
    shop_zone = cfg["materials"]["shopfront_zone"]

    for vol in order:
        tags = vol.tags
        btype = clean(tags.get("building:part")) if vol.role == "part" else clean(tags.get("building"))
        if btype in (None, "yes", "part"):
            btype = clean(tags.get("building")) or "yes"
        name = clean(tags.get("name")) or names.get(vol.key) or None
        for pi, poly in enumerate(p for p in massing.polygons(vol.geom) if p.area >= (1 if vol.role == "part" else 4)):
            simple = poly.simplify(tol, preserve_topology=True)
            poly = orient(simple if simple.is_valid and not simple.is_empty else poly, 1.0)
            pid = vol.key if pi == 0 else f"{vol.key}#{pi}"
            override = whole_override = overrides.get(pid) or overrides.get(vol.key)
            base = ground(poly)
            grid = massing.sample_grid(poly, dsm_at, base)
            vals = grid.h[grid.mask]
            pct = [round(float(x), 2) for x in np.percentile(vals, [10, 25, 50, 75, 90, 99])] if len(vals) else None
            storey = storey_height(btype, cfg)
            levels, roof_levels = parse_levels(tags.get("building:levels")), parse_levels(tags.get("roof:levels")) or 0.0
            osm_h = parse_length_m(tags.get("height"))
            levels_h = levels * storey + (parse_length_m(tags.get("roof:height")) or roof_levels * storey) if levels else None
            bridge = ctx.under_bridge(poly)
            # LiDAR usability (share of the footprint standing above ground, plausible range).
            if len(vals):
                above = float(np.mean(vals > cfg["lidar"]["building_threshold_m"]))
                usable, conf = lidar_assessment(LidarEvidence(len(vals), above, pct[4], 0.0), cfg)
            else:
                above, usable, conf = 0.0, False, "insufficient_pixels"
            min_h, min_src = resolve_min_height(tags, btype, cfg)
            pitch_ok = usable and not bridge and min_h == 0 and btype not in {"roof", "bridge"}
            whole_fit = massing.fit_roof(grid, mcfg["roof"]) if pitch_ok and poly.area < mcfg["roof"]["max_area_m2"] else None

            pieces = [poly]
            if pitch_ok and whole_fit is None and osm_h is None and vol.role != "part":
                pieces = massing.split_tiers(poly, grid, mcfg["tiers"])
                if len(pieces) > 1:
                    stats["footprints_split_by_height"] += 1
                    stats["height_parts"] += len(pieces)
            # One architectural style per mapped building, judged on its tallest evidence, not per height part.
            c0 = local.xz(poly.centroid.x, poly.centroid.y)
            in_core = core["x_min"] <= c0[0] <= core["x_max"] and core["z_min"] <= c0[1] <= core["z_max"]
            street, listing = ctx.street(poly), ctx.listing(poly)
            tallest = osm_h or (pct[4] if usable and not bridge else levels_h) or 9.0
            style = classify(tags=tags, building_type=btype, area_m2=poly.area, height_m=tallest, in_core=in_core, street=street,
                             listed=listing, override=override, cfg=ccfg, roll=stable_hash(vol.key) % 100)
            for ti, piece in enumerate(pieces):
                rid = pid if len(pieces) == 1 else f"{pid}@{ti}"
                override = overrides.get(rid) or whole_override  # one height part may have its own correction
                piece = orient(piece, 1.0)
                g = grid if len(pieces) == 1 else massing.sample_grid(piece, dsm_at, base)
                pv = g.h[g.mask]
                fit = whole_fit if len(pieces) == 1 else (massing.fit_roof(g, mcfg["roof"]) if piece.area < mcfg["roof"]["max_area_m2"] else None)
                lidar_top = None
                if usable and len(pv):
                    lidar_top = float(np.percentile(pv, 97)) if fit else float(np.percentile(pv, mcfg["flat_percentile"]))
                    if lidar_top < cfg["lidar_min_height_m"]:
                        lidar_top = None  # courtyard or unbuilt area inside the outline
                fallback = float(cfg["fallback_height_m"].get(btype, cfg["fallback_height_m"]["default"]))
                if len(pieces) > 1 and lidar_top is None:
                    choice = massing.HeightChoice(cfg["massing"]["low_part_height_m"], "fallback_estimate", "low",
                                                  "LiDAR shows this part of the outline near ground level: courtyard or low link")
                else:
                    # Per-part LiDAR replaces storeys tagged for the whole outline.
                    choice = massing.choose_height(
                        osm_height=osm_h if osm_h and 0.5 <= osm_h <= 400 else None, levels_estimate=None if len(pieces) > 1 else levels_h,
                        lidar_height=lidar_top, lidar_conf=conf if usable else "rejected",
                        lidar_reason="mostly at ground level" if len(vals) and not usable else conf, under_bridge=bridge,
                        area_m2=piece.area, fallback=fallback, cfg=mcfg["heights"])
                    if len(pieces) > 1 and levels_h and choice.source == "lidar_estimate":
                        choice = replace(choice, reason="LiDAR roof surface of this part; OSM storeys describe the whole outline")
                if override and override.get("height_m") is not None:
                    choice = massing.HeightChoice(float(override["height_m"]), "manual_override", override.get("confidence", "medium"), override["reason"])
                height = choice.height_m
                lo = min_h
                if btype == "roof" and min_src == "default_ground":
                    lo, min_src = max(height - 0.6, 2.4), "building_roof_canopy_estimate"
                if vol.min_height_from:
                    lo = roof_top.get(vol.min_height_from, 0.0)
                    min_src = "rooftop_structure"
                height = max(height, lo + 0.5)

                # Roof: LiDAR fit, then OSM tag, then building-type context for houses.
                tag_shape = (clean(tags.get("roof:shape")) or "").lower()
                roof, roof_src, roof_conf, planes = None, "flat_default", "low", None
                if fit:
                    planes, roof_src = fit.planes, "lidar_fit"
                    shape, roof_conf = fit.shape, "medium" if fit.r2 >= 0.75 else "low"
                    shift = 0.0
                    if choice.source not in ("lidar_estimate",):
                        xs = np.asarray(piece.exterior.coords)
                        top = max(massing.plane_height(fit.planes, *p) for p in ridge_points(piece, fit.planes, xs))
                        shift = height - top
                    planes = [(a, b, c + shift) for a, b, c in planes]
                elif tag_shape in TAG_SHAPES and len(pieces) == 1:
                    shape, roof_src, roof_conf = TAG_SHAPES[tag_shape], "osm_roof_shape", "medium"
                    width = min(rect_sides(piece))
                    rise = parse_length_m(tags.get("roof:height")) or (width / 2) * math.tan(math.radians(cfg["roof"]["default_pitch_deg"]))
                    rise = min(rise, (height - lo) * 0.55)
                    planes = [(a, b, c + height) for a, b, c in planes_from_tag(tags, piece, shape, rise)]
                elif tag_shape == "flat":
                    roof_src, roof_conf = "osm_roof_shape", "high"
                elif btype in {"house", "terrace", "semidetached_house", "detached"} and piece.area < 260 and height > 4.5 and lo == 0:
                    shape, roof_src = "gabled", "building_type_context"
                    axis = party_axis(piece, ntree, neighbours)
                    planes = [(a, b, c + height) for a, b, c in ridge_planes(piece, axis, 36, (height - lo) * 0.45)]
                elif usable and len(pv):
                    roof_src, roof_conf = "lidar_no_pitch_found", "medium" if float(np.percentile(pv, 85) - np.percentile(pv, 15)) < 1.5 else "low"
                eave = height
                if planes:
                    corners = np.asarray(piece.exterior.coords)
                    zs = [massing.plane_height(planes, *p) for p in corners]
                    eave = min(zs)
                    top = max(massing.plane_height(planes, *p) for p in ridge_points(piece, planes, corners))
                    if eave < lo + 2.0 or top - eave > 14:
                        planes, eave = None, height
                        roof_src, roof_conf = "flat_default", "low"
                    else:
                        height = top
                        roof = {"s": shape, "h": round(top - eave, 2),
                                "pl": [[round(a, 4), round(-b, 4), round(c + a * local.e0 + b * local.n0, 2)] for a, b, c in planes]}
                if ti == 0 and pi == 0:
                    roof_top[vol.key] = height

                # Style.
                cen = piece.centroid
                cx, cz = local.xz(cen.x, cen.y)
                raw = (clean(tags.get("building:material")) or "").lower()
                if override and override.get("material"):
                    material, msrc = override["material"], "manual_override"
                elif raw in MATERIAL_TAGS:
                    material, msrc = MATERIAL_TAGS[raw], "osm_building_material"
                else:
                    material, msrc = NATURAL_MATERIAL[style.profile], f"profile:{style.source}"
                    if style.profile == "georgian" and in_core and stable_hash(vol.key) % 3:
                        material = "stone"
                    elif style.profile == "industrial" and height < 5:
                        material = "brick"
                shop = (lo == 0 and style.profile not in {"tyneside_terrace", "religious", "institutional", "industrial"} and btype != "parking"
                        and piece.area > 40 and (btype in {"retail", "supermarket"} or re.search(ccfg["shopping_streets"], street or "") is not None
                                                 or (shop_zone["x_min"] <= cx <= shop_zone["x_max"] and shop_zone["z_min"] <= cz <= shop_zone["z_max"])))
                lv = levels if levels and len(pieces) == 1 and 2.4 <= (eave - lo) / max(levels, 1) <= 6.5 else None
                rec: dict[str, Any] = {
                    "id": rid, "role": vol.role, "t": btype, "b": round(base, 2), "h": round(height, 2), "mh": round(lo, 2),
                    "src": choice.source, "conf": choice.confidence, "lv": lv or max(1, round((eave - lo) / storey)),
                    "lvs": "osm" if lv else "estimated_from_height", "m": material, "ms": msrc, "shop": bool(shop),
                    "pf": style.profile, "pc": style.confidence,
                    "p": [local.ring(piece.exterior.coords)] + [local.ring(orient(Polygon(r), 1.0).exterior.coords) for r in piece.interiors],
                }
                for k, v in (("n", name), ("c", parse_colour(tags.get("building:colour"))), ("rc", parse_colour(tags.get("roof:colour"))),
                             ("roof", roof), ("ea", round(eave, 2) if roof else None), ("li", listing["grade"] if listing else None), ("st", street)):
                    if v:
                        rec[k] = v
                records.append(rec)
                stats[f"roof:{roof['s'] if roof else 'flat'}"] += 1
                stats[f"roof_source:{roof_src}"] += 1
                provenance.append({
                    "id": rid, "name": name, "type": btype, "area_m2": round(piece.area, 1), "part_of": pid if len(pieces) > 1 else None,
                    "relation": vol.relation, "notes": vol.notes, "osm_height_m": osm_h, "osm_levels": levels,
                    "osm_levels_estimate_m": round(levels_h, 2) if levels_h else None, "lidar_percentiles_10_25_50_75_90_99": pct,
                    "lidar_part_m": round(lidar_top, 2) if lidar_top else None, "lidar_above_fraction": round(above, 2), "lidar_status": conf if usable else f"rejected:{conf}",
                    "under_bridge": bridge, "height_m": round(height, 2), "eave_m": round(eave, 2), "min_height_m": round(lo, 2), "min_height_source": min_src,
                    "height_source": choice.source, "height_confidence": choice.confidence, "height_reason": choice.reason,
                    "override": override or None, "ground_range_m": round(ground(poly, 99) - base, 2),
                    "roof_shape": roof["s"] if roof else "flat", "roof_source": roof_src, "roof_confidence": roof_conf,
                    "roof_fit_r2": fit.r2 if fit else None, "osm_roof_shape": tag_shape or None,
                    "style": style.as_dict(), "material": material, "material_source": msrc, "street": street, "listing": listing})
    qa.update({k: v for k, v in sorted(stats.items())})
    qa["overlap_pairs"] = dict(Counter(a["kind"] for a in overlap_audit))
    qa["volumes"] = len(records)
    return records, provenance, overlap_audit, qa


def rect_sides(poly: Polygon) -> tuple[float, float]:
    c = np.asarray(poly.minimum_rotated_rectangle.exterior.coords)
    return float(np.hypot(*(c[1] - c[0]))), float(np.hypot(*(c[2] - c[1])))


def ridge_points(poly: Polygon, planes, corners: np.ndarray) -> list[tuple[float, float]]:
    """Corners plus interior samples, enough to find the highest point of a plane envelope."""
    a, b, c, d = poly.bounds
    n = 14
    pts = [(float(x), float(y)) for x, y in corners]
    xs, ys = np.meshgrid(np.linspace(a, c, n), np.linspace(b, d, n))
    inside = shapely.contains_xy(poly, xs, ys)
    return pts + list(zip(xs[inside].tolist(), ys[inside].tolist()))


def party_axis(poly: Polygon, tree, geoms) -> np.ndarray:
    """Unit vector across the ridge: ridges of terraces run at right angles to their party walls."""
    c = np.asarray(poly.exterior.coords)
    score = np.zeros(2)
    ref = c[1] - c[0]
    ref = ref / (np.hypot(*ref) or 1)
    nrm = np.array([-ref[1], ref[0]])
    for p, q in zip(c[:-1], c[1:]):
        d = q - p
        length = float(np.hypot(*d))
        if length < 1.5:
            continue
        mid = LineString([p, q]).interpolate(0.5, normalized=True).buffer(0.4)
        shared = len(tree.query(mid, predicate="intersects")) > 1
        k = 0 if abs(d @ ref) > abs(d @ nrm) else 1
        score[k] += length * (3 if shared else 0.0)
    if score.max() == 0:  # detached: ridge along the longer side
        l0, l1 = rect_sides(poly)
        r = np.asarray(poly.minimum_rotated_rectangle.exterior.coords)
        d = (r[1] - r[0]) if l0 < l1 else (r[2] - r[1])
        return d / np.hypot(*d)
    return ref if score[0] >= score[1] else nrm


def ridge_planes(poly: Polygon, across: np.ndarray, pitch_deg: float, max_rise: float) -> list[tuple[float, float, float]]:
    w = np.asarray(poly.exterior.coords) @ across
    mid, half = (w.min() + w.max()) / 2, (w.max() - w.min()) / 2
    s = min(math.tan(math.radians(pitch_deg)), max_rise / max(half, 0.5))
    return [(float(-across[0] * s), float(-across[1] * s), float(mid * s)), (float(across[0] * s), float(across[1] * s), float(-mid * s))]
