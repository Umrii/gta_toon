"""Build browser runtime map assets from the processed OSM + LiDAR data.

    python scripts/map-pipeline/build_runtime_map.py

Inputs:
    data/processed/osm/newcastle-projected.gpkg, manifest.json   (extract_osm.py)
    data/processed/lidar/dtm_1m.tif, dsm_1m.tif                 (fetch_lidar.py)
    data/configs/city-build.json                                 (tuning)

Outputs (public/maps/newcastle-core/):
    manifest.json   origin, axes, extents, counts, attribution, file list
    terrain.bin     Float32 heights (m ODN), row-major, row 0 = northernmost
    ground.png      ground-cover texture over the terrain extent
    buildings.json  footprints (local metres) + heights with provenance
    roads.json      road/rail centrelines with widths and bridge elevations
    water.json      water polygons with surface level
    landmarks.json  named landmarks and hero-landmark placement
Also writes data/processed/runtime_qa.json and runtime_qa.md.
"""
from __future__ import annotations

import json
import logging
import math
import re
import time
import zlib
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable

import geopandas as gpd
import networkx as nx
import numpy as np
import pandas as pd
import rasterio
import shapely
from PIL import Image, ImageDraw
from rasterio import features as rfeatures
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject
from shapely.geometry import LineString, MultiPolygon, Polygon
from shapely.geometry.polygon import orient
from shapely.strtree import STRtree

from heights import (LidarEvidence, parse_direction_deg, parse_angle_deg, parse_length_m, parse_levels,
                     resolve_height, resolve_min_height, storey_height)

ROOT = Path(__file__).resolve().parents[2]
OSM_DIR = ROOT / "data" / "processed" / "osm"
LIDAR_DIR = ROOT / "data" / "processed" / "lidar"
BUILD_CFG = ROOT / "data" / "configs" / "city-build.json"
LOG = logging.getLogger("tyne_city.build_runtime_map")


# ----------------------------------------------------------------------------- helpers

def clean(value: Any) -> str | None:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    text = str(value).strip()
    return text or None


def stable_hash(text: str) -> int:
    return zlib.crc32(text.encode("utf-8"))


def read_layer(name: str) -> gpd.GeoDataFrame:
    path = OSM_DIR / "newcastle-projected.gpkg"
    try:
        return gpd.read_file(path, layer=name)
    except Exception:  # noqa: BLE001 - layer absent when empty
        LOG.warning("Layer %s missing; treating as empty", name)
        return gpd.GeoDataFrame(geometry=[], crs="EPSG:27700")


def iter_polygons(geom: Any) -> Iterable[Polygon]:
    if geom is None or geom.is_empty:
        return
    if isinstance(geom, Polygon):
        yield geom
    elif isinstance(geom, MultiPolygon):
        yield from geom.geoms
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            yield from iter_polygons(g)


def iter_lines(geom: Any) -> Iterable[LineString]:
    if geom is None or geom.is_empty:
        return
    if isinstance(geom, LineString):
        yield geom
    elif hasattr(geom, "geoms"):
        for g in geom.geoms:
            yield from iter_lines(g)


_COLOUR_NAMES = {
    "white": "#f2f0ea", "black": "#2a2a2a", "grey": "#8c8c8c", "gray": "#8c8c8c", "red": "#9b3b2f",
    "brown": "#7a5a43", "beige": "#d8c8a8", "yellow": "#d9c27a", "orange": "#c97a3d", "blue": "#4a6a8c",
    "green": "#5b7a4f", "cream": "#e8dcc0", "tan": "#c8a978", "sandstone": "#c9b48a", "silver": "#b8bcc0",
    "darkgrey": "#555555", "darkgray": "#555555", "lightgrey": "#c4c4c4", "lightgray": "#c4c4c4",
    "maroon": "#6b2a26", "pink": "#d9a3a0", "slate": "#4b5058", "gold": "#c8a24a",
}


def parse_colour(value: Any) -> str | None:
    text = clean(value)
    if text is None:
        return None
    text = text.lower().replace(" ", "")
    if re.fullmatch(r"#[0-9a-f]{6}", text):
        return text
    if re.fullmatch(r"#[0-9a-f]{3}", text):
        return "#" + "".join(c * 2 for c in text[1:])
    return _COLOUR_NAMES.get(text)


class Local:
    """EPSG:27700 -> game-local metres. X = east, Z = south, origin at Grey's Monument."""

    def __init__(self, easting: float, northing: float, decimals: int) -> None:
        self.e0, self.n0, self.decimals = easting, northing, decimals

    def xz(self, e: float, n: float) -> tuple[float, float]:
        return round(e - self.e0, self.decimals), round(self.n0 - n, self.decimals)

    def ring(self, coords: Iterable[tuple[float, ...]]) -> list[float]:
        pts = list(coords)
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts = pts[:-1]
        flat: list[float] = []
        for c in pts:
            x, z = self.xz(c[0], c[1])
            flat += [x, z]
        return flat


class Raster:
    """1 m LiDAR raster with point sampling in EPSG:27700."""

    def __init__(self, path: Path) -> None:
        with rasterio.open(path) as src:
            self.data = src.read(1).astype("float32")
            self.transform = src.transform
            self.shape = self.data.shape
            self.bounds = src.bounds

    def sample(self, e: float, n: float) -> float:
        col = int((e - self.transform.c) / self.transform.a)
        row = int((n - self.transform.f) / self.transform.e)
        row = min(max(row, 0), self.shape[0] - 1)
        col = min(max(col, 0), self.shape[1] - 1)
        value = float(self.data[row, col])
        return value if math.isfinite(value) else float("nan")


# ----------------------------------------------------------------------------- LiDAR evidence

def lidar_stats(polys: list[Polygon], dtm: Raster, dsm: Raster, cfg: dict[str, Any]) -> list[dict[str, float] | None]:
    """Per-footprint DTM base and DSM-derived height evidence.

    Footprints are eroded inward so wall edges/overhanging trees contribute less.
    Larger footprints are burned first so stacked smaller parts keep their own pixels.
    """
    erosion = cfg["lidar"]["footprint_erosion_m"]
    threshold = cfg["lidar"]["building_threshold_m"]
    order = sorted(range(len(polys)), key=lambda i: -polys[i].area)

    def burn(geoms: list[Any]) -> np.ndarray:
        shapes = ((geoms[i], i + 1) for i in order if geoms[i] is not None and not geoms[i].is_empty)
        return rfeatures.rasterize(shapes, out_shape=dtm.shape, transform=dtm.transform, fill=0, dtype="int32")

    eroded = []
    for p in polys:
        e = p.buffer(-erosion)
        eroded.append(e if (not e.is_empty and e.area >= 4) else p)
    ids_core = burn(eroded).ravel()
    ids_full = burn(polys).ravel()
    dtm_flat = dtm.data.ravel()
    dsm_flat = dsm.data.ravel()

    def grouped(ids: np.ndarray) -> dict[int, np.ndarray]:
        mask = ids > 0
        idx = np.nonzero(mask)[0]
        keys = ids[idx]
        order_ = np.argsort(keys, kind="stable")
        idx, keys = idx[order_], keys[order_]
        uniq, starts = np.unique(keys, return_index=True)
        ends = list(starts[1:]) + [len(keys)]
        return {int(k): idx[s:e] for k, s, e in zip(uniq, starts, ends)}

    core_groups = grouped(ids_core)
    full_groups = grouped(ids_full)
    results: list[dict[str, float] | None] = []
    for i in range(len(polys)):
        full_px = full_groups.get(i + 1)
        if full_px is None or len(full_px) == 0:
            # Footprint smaller than a pixel: sample the centroid.
            c = polys[i].representative_point()
            base = dtm.sample(c.x, c.y)
            results.append({"base": base, "pixels": 0} if math.isfinite(base) else None)
            continue
        dtm_vals = dtm_flat[full_px]
        dtm_vals = dtm_vals[np.isfinite(dtm_vals)]
        if dtm_vals.size == 0:
            results.append(None)
            continue
        base = float(np.percentile(dtm_vals, 5))
        core_px = core_groups.get(i + 1, full_px)
        dsm_vals = dsm_flat[core_px]
        dtm_core = dtm_flat[core_px]
        ok = np.isfinite(dsm_vals) & np.isfinite(dtm_core)
        if not ok.any():
            results.append({"base": base, "pixels": 0})
            continue
        dsm_vals, dtm_core = dsm_vals[ok], dtm_core[ok]
        above = (dsm_vals - dtm_core) > threshold
        results.append({
            "base": base,
            "pixels": int(dsm_vals.size),
            "above_fraction": float(above.mean()),
            "p90": float(np.percentile(dsm_vals, 90)) - base,
            "p50": float(np.percentile(dsm_vals, 50)) - base,
            "std": float(dsm_vals.std()),
            "ground_range": float(dtm_vals.max() - dtm_vals.min()),
        })
    return results


# ----------------------------------------------------------------------------- buildings

def classify_material(tags: dict[str, Any], building_type: str, height: float, local_centroid: tuple[float, float],
                      cfg: dict[str, Any], key: str) -> tuple[str, str]:
    raw = (clean(tags.get("building:material")) or "").lower()
    mapping = {"brick": "brick", "stone": "stone", "sandstone": "stone", "limestone": "stone", "granite": "stone",
               "glass": "glass", "concrete": "concrete", "metal": "metal", "steel": "metal", "plaster": "render",
               "render": "render", "wood": "wood", "timber_framing": "wood", "cement_block": "concrete"}
    if raw in mapping:
        return mapping[raw], "osm_building_material"
    x, z = local_centroid
    core = cfg["materials"]["historic_core"]
    in_core = core["x_min"] <= x <= core["x_max"] and core["z_min"] <= z <= core["z_max"]
    historic = bool(clean(tags.get("heritage")) or clean(tags.get("listed_status")) or clean(tags.get("historic")))
    if building_type in {"church", "cathedral", "chapel", "castle", "civic", "public", "townhall", "museum"} or historic:
        return "stone", "heuristic_building_type_or_heritage"
    if building_type in {"industrial", "warehouse", "garage", "garages", "shed", "service", "hangar", "roof",
                         "parking", "construction"}:
        return ("metal" if building_type in {"industrial", "warehouse", "hangar", "roof"} else "concrete"), \
            "heuristic_building_type"
    if height >= 35:
        return ("glass" if stable_hash(key) % 2 else "concrete"), "heuristic_tall_building"
    if in_core and height <= 30:
        return "stone", "heuristic_historic_core_zone"
    if building_type in {"house", "terrace", "semidetached_house", "detached", "residential", "apartments"}:
        return ("brick" if stable_hash(key) % 5 else "render"), "heuristic_residential"
    roll = stable_hash(key) % 100
    if roll < 45:
        return "brick", "heuristic_weighted_default"
    if roll < 65:
        return "stone", "heuristic_weighted_default"
    if roll < 80:
        return "render", "heuristic_weighted_default"
    return "concrete", "heuristic_weighted_default"


def roof_spec(tags: dict[str, Any], poly: Polygon, wall_top: float, total: float, min_h: float,
              cfg: dict[str, Any], local: Local) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    """Return (roof geometry spec for the renderer, provenance record)."""
    shape = (clean(tags.get("roof:shape")) or "flat").lower()
    info: dict[str, Any] = {"shape_tag": clean(tags.get("roof:shape"))}
    if shape == "flat":
        return None, {**info, "rendered": "flat"}
    rcfg = cfg["roof"]
    rect = poly.minimum_rotated_rectangle
    if not isinstance(rect, Polygon):
        return None, {**info, "rendered": "flat", "reason": "degenerate_footprint"}
    coords = list(rect.exterior.coords)[:4]
    edges = [(coords[i], coords[(i + 1) % 4]) for i in range(4)]
    lengths = [math.dist(a, b) for a, b in edges]
    long_i = 0 if lengths[0] >= lengths[1] else 1
    (ax, ay), (bx, by) = edges[long_i]
    angle_en = math.atan2(by - ay, bx - ax)  # long-axis bearing in E/N space
    length, width = lengths[long_i], lengths[1 - long_i]
    rectangularity = poly.area / rect.area if rect.area else 0
    convexity = poly.area / poly.convex_hull.area if poly.convex_hull.area else 0
    across = (clean(tags.get("roof:orientation")) or "").lower() == "across"

    pitch = parse_angle_deg(tags.get("roof:angle")) or rcfg["default_pitch_deg"]
    explicit = parse_length_m(tags.get("roof:height"))
    roof_levels = parse_levels(tags.get("roof:levels"))
    available = max(total - min_h, 0.5)
    if explicit is not None:
        rh, rh_src = explicit, "osm_roof_height"
    elif roof_levels:
        rh, rh_src = roof_levels * storey_height(clean(tags.get("building")), cfg), "osm_roof_levels_estimate"
    else:
        span = (min(length, width) if shape in ("pyramidal", "dome", "onion", "round", "half-hipped", "hipped",
                                                 "gabled", "gambrel", "mansard") else width)
        rh = (span / 2) * math.tan(math.radians(pitch)) if shape not in ("dome", "onion") else span / 2
        rh_src = "pitch_estimate"
    rh = min(rh, available * rcfg["max_roof_fraction_of_height"])

    ridge_shapes = {"gabled", "hipped", "half-hipped", "gambrel", "mansard", "saltbox", "skillion", "round"}
    centre = rect.centroid
    cx, cz = local.xz(centre.x, centre.y)
    # Angle in the local x/z plane (z = south): flip the northing component.
    angle_xz = math.atan2(-math.sin(angle_en), math.cos(angle_en))
    obb = [cx, cz, round(angle_xz, 4), round(length, 2), round(width, 2)]
    if shape in ridge_shapes and rectangularity >= rcfg["rectangularity_for_ridge_roofs"]:
        rendered = {"gambrel": "gabled", "saltbox": "gabled", "round": "gabled", "mansard": "hipped",
                    "half-hipped": "hipped"}.get(shape, shape)
        spec = {"s": rendered, "h": round(rh, 2), "obb": obb, "across": across}
        if rendered == "skillion":
            direction = parse_direction_deg(tags.get("roof:direction"))
            if direction is not None:
                spec["dir"] = round(math.radians(direction), 4)
        return spec, {**info, "rendered": rendered, "height_source": rh_src, "rectangularity": round(rectangularity, 2)}
    if shape in ridge_shapes | {"pyramidal", "dome", "onion"} and convexity >= rcfg["convexity_for_pyramidal_roofs"]:
        rendered = "dome" if shape in ("dome", "onion") else "pyramidal"
        return ({"s": rendered, "h": round(rh, 2), "obb": obb},
                {**info, "rendered": rendered, "height_source": rh_src, "fallback": shape != rendered})
    return None, {**info, "rendered": "flat", "reason": "footprint_not_suitable_for_shape"}


def build_buildings(cfg: dict[str, Any], local: Local, dtm: Raster, dsm: Raster) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    outlines = read_layer("buildings")
    parts = read_layer("building_parts")
    qa: dict[str, Any] = {"source_outlines": len(outlines), "source_parts": len(parts)}

    # --- associate parts with outlines (S3DB): outline hidden when parts cover it ---
    outline_has_parts: dict[int, list[int]] = defaultdict(list)
    if not outlines.empty and not parts.empty:
        pts = gpd.GeoDataFrame(geometry=parts.representative_point(), crs=parts.crs)
        joined = gpd.sjoin(pts, outlines[["geometry"]], predicate="within", how="inner")
        for part_idx, outline_idx in zip(joined.index, joined["index_right"]):
            outline_has_parts[int(outline_idx)].append(int(part_idx))

    candidates: list[tuple[Polygon, dict[str, Any], str, str]] = []  # (poly, tags, key, role)
    hidden = partial = 0
    for idx, row in outlines.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        geom = row.geometry
        key = str(tags.get("osm_key"))
        part_ids = outline_has_parts.get(int(idx), [])
        role = "outline"
        if part_ids:
            union = shapely.union_all([parts.geometry.iloc[p] for p in part_ids])
            covered = geom.intersection(union).area / geom.area if geom.area else 1
            if covered >= cfg["parts_cover_outline_fraction"]:
                hidden += 1
                continue
            geom = geom.difference(union)
            role = "outline_minus_parts"
            partial += 1
        for k, poly in enumerate(iter_polygons(geom)):
            if poly.area >= 2:
                candidates.append((poly, tags, key if k == 0 else f"{key}#{k}", role))
    for _, row in parts.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        key = str(tags.get("osm_key"))
        for k, poly in enumerate(iter_polygons(row.geometry)):
            if poly.area >= 1:
                candidates.append((poly, tags, key if k == 0 else f"{key}#{k}", "part"))
    qa["outlines_hidden_by_parts"] = hidden
    qa["outlines_rendered_minus_parts"] = partial

    tol = cfg["footprint_simplify_tolerance_m"]
    polys = [orient(p.simplify(tol, preserve_topology=True), sign=1.0) for p, *_ in candidates]
    polys = [p if p.is_valid and not p.is_empty else orient(candidates[i][0], sign=1.0) for i, p in enumerate(polys)]
    LOG.info("Computing LiDAR evidence for %d footprints...", len(polys))
    evidence = lidar_stats(polys, dtm, dsm, cfg)

    records: list[dict[str, Any]] = []
    for i, ((_, tags, key, role), poly) in enumerate(zip(candidates, polys)):
        ev = evidence[i]
        lidar = None
        if ev and ev.get("pixels", 0) > 0:
            lidar = LidarEvidence(ev["pixels"], ev["above_fraction"], ev["p90"], ev["std"])
        resolved = resolve_height(tags, lidar, cfg)
        btype = clean(tags.get("building:part")) if role == "part" else clean(tags.get("building"))
        if btype in (None, "yes", "part"):
            btype = clean(tags.get("building")) or "yes"
        min_h, min_src = resolve_min_height(tags, btype, cfg)
        if btype == "roof" and min_src == "default_ground":
            min_h, min_src = max(resolved.height_m - 1.0, 2.5), "building_roof_canopy_estimate"
        total = max(resolved.height_m, min_h + 0.5)
        base = ev["base"] if ev and math.isfinite(ev.get("base", float("nan"))) else dtm.sample(*poly.representative_point().coords[0])
        roof, roof_info = roof_spec(tags, poly, total, total, min_h, cfg, local)
        c = poly.centroid
        cx, cz = local.xz(c.x, c.y)
        material, material_src = classify_material(tags, btype, total, (cx, cz), cfg, key)
        shop_zone = cfg["materials"]["shopfront_zone"]
        shopfront = (min_h == 0 and btype in {"retail", "commercial", "yes", "office", "mixed_use", "hotel"}
                     and shop_zone["x_min"] <= cx <= shop_zone["x_max"]
                     and shop_zone["z_min"] <= cz <= shop_zone["z_max"] and poly.area > 40)
        rings = [local.ring(poly.exterior.coords)] + [local.ring(r.coords) for r in poly.interiors]
        lidar_h = round(ev["p90"], 2) if ev and ev.get("pixels", 0) > 0 else None
        record: dict[str, Any] = {
            "id": key, "role": role, "t": btype,
            "b": round(base, 2), "h": round(total, 2), "mh": round(min_h, 2),
            "src": resolved.source, "conf": resolved.confidence,
            "lv": resolved.levels, "lvs": resolved.levels_source,
            "m": material, "ms": material_src,
            "shop": shopfront,
            "p": rings,
        }
        name = clean(tags.get("name"))
        if name:
            record["n"] = name
        colour = parse_colour(tags.get("building:colour"))
        if colour:
            record["c"] = colour
        roof_colour = parse_colour(tags.get("roof:colour"))
        if roof_colour:
            record["rc"] = roof_colour
        if roof:
            record["roof"] = roof
        record["_qa"] = {"lidar_p90": lidar_h, "lidar_above": round(ev["above_fraction"], 2) if ev and "above_fraction" in ev else None,
                         "roof": roof_info, "min_src": min_src, "area": round(poly.area, 1),
                         "ground_range": round(ev["ground_range"], 2) if ev and "ground_range" in ev else None,
                         "osm_height": parse_length_m(tags.get("height"))}
        records.append(record)

    # --- duplicate volumes: near-identical footprints with overlapping vertical ranges ---
    tree = STRtree(polys)
    drop: set[int] = set()
    rank = {"osm_height": 0, "osm_levels_estimate": 1, "lidar_estimate": 2, "fallback_estimate": 3}
    for i, poly in enumerate(polys):
        if i in drop:
            continue
        for j in tree.query(poly, predicate="intersects"):
            j = int(j)
            if j <= i or j in drop:
                continue
            inter = poly.intersection(polys[j]).area
            union = poly.area + polys[j].area - inter
            if union <= 0 or inter / union < cfg["duplicate_iou_threshold"]:
                continue
            a, b = records[i], records[j]
            v_overlap = min(a["h"], b["h"]) - max(a["mh"], b["mh"])
            if v_overlap <= 0.5 * min(a["h"] - a["mh"], b["h"] - b["mh"]):
                continue  # stacked parts: same plan, different vertical ranges
            loser = j if (rank[a["src"]], -a["h"]) <= (rank[b["src"]], -b["h"]) else i
            drop.add(loser)
    qa["duplicates_removed"] = len(drop)
    records = [r for k, r in enumerate(records) if k not in drop]
    return records, qa


# ----------------------------------------------------------------------------- terrain + ground

def build_terrain(cfg: dict[str, Any], dtm_path: Path, local: Local, envelope: dict[str, float],
                  water: list[tuple[Polygon, float]]) -> tuple[np.ndarray, dict[str, Any]]:
    spacing = float(cfg["terrain_grid_spacing_m"])
    west, north = envelope["west"], envelope["north"]
    nx_ = int((envelope["east"] - west) // spacing) + 1
    nz_ = int((north - envelope["south"]) // spacing) + 1
    dst = np.full((nz_, nx_), np.nan, dtype="float32")
    # Node (i, j) sits at (west + i*s, north - j*s); each node averages its surrounding s x s cell.
    transform = from_origin(west - spacing / 2, north + spacing / 2, spacing, spacing)
    with rasterio.open(dtm_path) as src:
        reproject(source=rasterio.band(src, 1), destination=dst, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=transform, dst_crs="EPSG:27700", resampling=Resampling.average,
                  src_nodata=np.nan, dst_nodata=np.nan)
    if np.isnan(dst).any():
        dst = np.where(np.isnan(dst), np.nanmean(dst), dst)
    # Depress terrain under water polygons so the water surface sits above the bed.
    for poly, level in water:
        mask = rfeatures.rasterize([(poly, 1)], out_shape=dst.shape, transform=transform, fill=0,
                                   all_touched=False, dtype="uint8").astype(bool)
        dst[mask] = np.minimum(dst[mask], level - 3.0)
    x0, z0 = local.xz(west, north)
    meta = {"nx": nx_, "nz": nz_, "spacing": spacing, "x0": x0, "z0": z0,
            "min": round(float(dst.min()), 2), "max": round(float(dst.max()), 2),
            "source": "EA LiDAR Composite DTM 1m, cell-averaged; depressed 3 m below water level under water polygons"}
    return dst, meta


def draw_ground(cfg: dict[str, Any], local: Local, terrain_meta: dict[str, Any], layers: dict[str, gpd.GeoDataFrame],
                out: Path) -> dict[str, Any]:
    mpp = float(cfg["ground_texture_m_per_px"])
    width_m = (terrain_meta["nx"] - 1) * terrain_meta["spacing"]
    depth_m = (terrain_meta["nz"] - 1) * terrain_meta["spacing"]
    w, h = int(math.ceil(width_m / mpp)), int(math.ceil(depth_m / mpp))
    img = Image.new("RGB", (w, h), (104, 101, 96))
    draw = ImageDraw.Draw(img)
    x0, z0 = terrain_meta["x0"], terrain_meta["z0"]

    def px(e: float, n: float) -> tuple[float, float]:
        x, z = local.xz(e, n)
        return ((x - x0) / mpp, (z - z0) / mpp)

    def fill(frame: gpd.GeoDataFrame, colour: tuple[int, int, int], mask: pd.Series | None = None) -> int:
        if frame.empty:
            return 0
        sub = frame if mask is None else frame[mask]
        n = 0
        for geom in sub.geometry:
            for poly in iter_polygons(geom):
                draw.polygon([px(*c[:2]) for c in poly.exterior.coords], fill=colour)
                for hole in poly.interiors:
                    draw.polygon([px(*c[:2]) for c in hole.coords], fill=(104, 101, 96))
                n += 1
        return n

    def col(frame: gpd.GeoDataFrame, name: str) -> pd.Series:
        return frame[name] if name in frame.columns else pd.Series(None, index=frame.index, dtype=object)

    parks = layers["parks"]
    counts: dict[str, int] = {}
    counts["railway_landuse"] = fill(parks, (112, 104, 94), col(parks, "landuse").isin(["railway"]))
    counts["cemetery"] = fill(parks, (104, 122, 84), col(parks, "landuse").isin(["cemetery"]))
    counts["green"] = fill(parks, (96, 128, 72), ~col(parks, "landuse").isin(["railway", "cemetery"])
                           & ~col(parks, "natural").isin(["wood", "scrub"]) & ~col(parks, "leisure").isin(["pitch", "stadium"]))
    counts["wood"] = fill(parks, (70, 98, 58), col(parks, "natural").isin(["wood", "scrub"]))
    counts["pitch"] = fill(parks, (88, 140, 70), col(parks, "leisure").isin(["pitch", "stadium"]))
    areas = layers["highway_areas"]
    counts["pedestrian_areas"] = fill(areas, (164, 156, 142))
    rails = layers["railways"]
    if not rails.empty:
        counts["platforms"] = fill(rails[rails.geometry.geom_type.isin(["Polygon", "MultiPolygon"])], (150, 146, 138))
    counts["water"] = fill(layers["water"], (52, 72, 84))
    img.save(out, optimize=True)
    return {"width_px": w, "height_px": h, "m_per_px": mpp, "drawn": counts}


# ----------------------------------------------------------------------------- roads + rail

def road_width(tags: dict[str, Any], cls: str, cfg: dict[str, Any]) -> tuple[float, str]:
    width = parse_length_m(tags.get("width"))
    if width is not None and 1 <= width <= 40:
        return width, "osm_width"
    lanes = parse_levels(tags.get("lanes"))
    if lanes and 1 <= lanes <= 10:
        return round(lanes * cfg["lane_width_m"], 2), "osm_lanes_estimate"
    return float(cfg["road_width_estimate_m"].get(cls, 6)), "class_estimate"


def bridge_elevations(ways: list[dict[str, Any]], dtm: Raster, dsm: Raster) -> dict[str, int]:
    """Assign per-vertex elevations to bridge ways.

    Connected bridge ways form chains. Chain-end heights come from the DTM, unless the
    DSM shows a structure there (DSM 4-15 m above DTM: the OSM bridge way ends on a
    viaduct over lower ground), in which case the 3x3-median DSM deck surface is used.
    Interior nodes are interpolated by inverse graph distance to the ends, and
    vertices inside a way by distance along it. DSM is deliberately not used for
    interior points (arches, upper decks of double-deck bridges, vehicles).
    """
    graph = nx.Graph()
    key = lambda e, n: (round(e, 1), round(n, 1))  # noqa: E731
    bridge = [w for w in ways if w["_bridge"]]
    ground_nodes: set[tuple[float, float]] = set()
    for w in ways:
        if not w["_bridge"]:
            for c in (w["_coords"][0], w["_coords"][-1]):
                ground_nodes.add(key(*c))
    for w in bridge:
        a, b = key(*w["_coords"][0]), key(*w["_coords"][-1])
        graph.add_edge(a, b, weight=LineString(w["_coords"]).length)
    node_height: dict[tuple[float, float], float] = {}
    counts: Counter[str] = Counter()
    for component in nx.connected_components(graph):
        sub = graph.subgraph(component)
        ends = [n for n in component if sub.degree(n) == 1 or n in ground_nodes]
        if not ends:
            ends = list(component)
        end_h: dict[tuple[float, float], float] = {}
        for n in ends:
            ground = dtm.sample(*n)
            surface = float(np.nanmedian([dsm.sample(n[0] + dx, n[1] + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]))
            if math.isfinite(surface) and math.isfinite(ground) and 4.0 <= surface - ground <= 15.0:
                end_h[n] = surface
                counts["chain_ends_from_dsm"] += 1
            elif math.isfinite(ground):
                end_h[n] = ground
                counts["chain_ends_from_dtm"] += 1
        dists = {n: nx.single_source_dijkstra_path_length(sub, n, weight="weight") for n in end_h}
        for n in component:
            if n in end_h:
                node_height[n] = end_h[n]
                continue
            weights = [(1 / max(dists[e].get(n, math.inf), 1e-3), end_h[e]) for e in end_h if n in dists[e]]
            total = sum(wt for wt, _ in weights)
            node_height[n] = sum(wt * h for wt, h in weights) / total if total else float("nan")
    for w in bridge:
        coords = w["_coords"]
        ha, hb = node_height.get(key(*coords[0])), node_height.get(key(*coords[-1]))
        if ha is None or hb is None or not (math.isfinite(ha) and math.isfinite(hb)):
            continue
        line = LineString(coords)
        length = line.length or 1
        ys, travelled = [], 0.0
        for k, c in enumerate(coords):
            if k:
                travelled += math.dist(coords[k - 1], c)
            ys.append(round(ha + (hb - ha) * travelled / length, 2))
        w["y"] = ys
    counts["bridge_ways"] = len(bridge)
    return dict(counts)


def build_roads(cfg: dict[str, Any], local: Local, dtm: Raster, dsm: Raster) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    highways = read_layer("highways")
    railways = read_layer("railways")
    skip = set(cfg["skip_highways"])
    ways: list[dict[str, Any]] = []
    qa: Counter[str] = Counter()

    def is_true(v: Any) -> bool:
        return clean(v) not in (None, "no", "0", "false")

    for _, row in highways.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        cls = clean(tags.get("highway")) or "road"
        if cls in skip or clean(tags.get("area")) == "yes" or clean(tags.get("indoor")) == "yes":
            qa["skipped_class_or_area"] += 1
            continue
        layer = parse_levels(tags.get("layer"))
        if is_true(tags.get("tunnel")):
            qa["skipped_tunnel"] += 1
            continue
        if str(tags.get("layer", "")).startswith("-"):
            qa["skipped_negative_layer"] += 1
            continue
        width, width_src = road_width(tags, cls, cfg)
        if width <= 0:
            continue
        qa[f"width_{width_src}"] += 1
        for line in iter_lines(row.geometry):
            coords = [c[:2] for c in line.coords]
            if len(coords) < 2:
                continue
            ways.append({"_coords": coords, "_bridge": is_true(tags.get("bridge")), "kind": "road",
                         "id": str(tags.get("osm_key")), "c": cls, "w": width, "ws": width_src,
                         "n": clean(tags.get("name")), "o": clean(tags.get("oneway")) in ("yes", "-1"),
                         "ly": layer or 0})
    for _, row in railways.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        cls = clean(tags.get("railway"))
        if cls not in {"rail", "light_rail", "tram", "narrow_gauge", "subway"}:
            continue
        if is_true(tags.get("tunnel")) or str(tags.get("layer", "")).startswith("-"):
            qa["rail_skipped_tunnel"] += 1
            continue
        if cls == "subway":
            qa["rail_skipped_subway"] += 1
            continue
        for line in iter_lines(row.geometry):
            coords = [c[:2] for c in line.coords]
            if len(coords) >= 2:
                ways.append({"_coords": coords, "_bridge": is_true(tags.get("bridge")), "kind": "rail",
                             "id": str(tags.get("osm_key")), "c": cls, "w": cfg["rail_width_m"],
                             "ws": "class_estimate", "n": clean(tags.get("name")), "o": False,
                             "ly": parse_levels(tags.get("layer")) or 0})
    road_ways = [w for w in ways if w["kind"] == "road"]
    rail_ways = [w for w in ways if w["kind"] == "rail"]
    road_bridges = bridge_elevations(road_ways, dtm, dsm)
    rail_bridges = bridge_elevations(rail_ways, dtm, dsm)
    out = []
    for w in ways:
        rec = {k: v for k, v in w.items() if not k.startswith("_") and v is not None}
        rec["b"] = w["_bridge"]
        rec["p"] = [v for c in w["_coords"] for v in local.xz(*c)]
        out.append(rec)
    qa["road_ways"] = len(road_ways)
    qa["rail_ways"] = len(rail_ways)
    return out, {**dict(qa), "road_bridges": road_bridges, "rail_bridges": rail_bridges}


# ----------------------------------------------------------------------------- water + landmarks

def build_water(local: Local, dtm: Raster) -> tuple[list[dict[str, Any]], list[tuple[Polygon, float]], dict[str, Any]]:
    water = read_layer("water")
    records, polys = [], []
    for _, row in water.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        for poly in iter_polygons(row.geometry):
            if poly.area < 20:
                continue
            # Surface level: low percentile of DTM samples inside (water returns are sparse/interpolated).
            sample_pts = [poly.representative_point()] + [shapely.Point(c) for c in list(poly.exterior.coords)[::5]]
            values = [dtm.sample(p.x, p.y) for p in sample_pts]
            values = [v for v in values if math.isfinite(v)]
            level = float(np.percentile(values, 20)) if values else 0.0
            if (clean(tags.get("water")) or "") == "river" or (clean(tags.get("name")) or "").startswith("River"):
                level = min(level, float(np.percentile(values, 10)) if values else level)
            poly = orient(poly, sign=1.0)
            records.append({"id": str(tags.get("osm_key")), "n": clean(tags.get("name")),
                            "k": clean(tags.get("water")) or clean(tags.get("natural")) or clean(tags.get("waterway")),
                            "y": round(level + 0.2, 2),
                            "p": [local.ring(poly.exterior.coords)] + [local.ring(r.coords) for r in poly.interiors]})
            polys.append((poly, level + 0.2))
    return records, polys, {"water_polygons": len(records)}


LANDMARK_PRIORITY = [
    ("historic", {"monument", "castle", "memorial", "city_gate", "church", "building", "archaeological_site"}),
    ("railway", {"station"}),
    ("leisure", {"stadium"}),
    ("tourism", {"museum", "gallery", "attraction", "viewpoint"}),
    ("amenity", {"theatre", "townhall", "university", "library", "arts_centre", "place_of_worship"}),
]


def build_landmarks(cfg: dict[str, Any], local: Local, dtm: Raster, roads: list[dict[str, Any]],
                    water_records: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    lm = read_layer("landmarks")
    items = []
    seen: set[str] = set()
    for _, row in lm.iterrows():
        tags = row.drop(labels="geometry").to_dict()
        name = clean(tags.get("name"))
        if not name or name in seen:
            continue
        category, priority = None, 99
        for p, (key, values) in enumerate(LANDMARK_PRIORITY):
            v = clean(tags.get(key))
            if v and (v in values or (key == "historic" and v)):
                category, priority = f"{key}={v}", p
                break
        if category is None:
            continue
        point = row.geometry.representative_point()
        x, z = local.xz(point.x, point.y)
        y = dtm.sample(point.x, point.y)
        items.append({"n": name, "cat": category, "pr": priority, "x": x, "z": z,
                      "y": round(y, 2) if math.isfinite(y) else 0, "id": str(tags.get("osm_key"))})
        seen.add(name)
    items.sort(key=lambda it: (it["pr"], it["n"]))

    heroes: dict[str, Any] = {}
    hcfg = cfg["heroes"]
    # Grey's Monument: OSM position if found, else the configured local origin.
    gm = next((it for it in items if re.search(hcfg["greys_monument"]["name_pattern"], it["n"])), None)
    gx, gz = (gm["x"], gm["z"]) if gm else (0.0, 0.0)
    gy = dtm.sample(local.e0 + gx, local.n0 - gz)
    heroes["greys_monument"] = {**{k: v for k, v in hcfg["greys_monument"].items() if k != "name_pattern"},
                                "x": gx, "z": gz, "y": round(gy, 2),
                                "placement_source": f"OSM {gm['id']}" if gm else "config local origin"}

    tb = hcfg["tyne_bridge"]
    deck = [r for r in roads if r.get("kind") == "road" and r.get("b") and re.search(tb["name_pattern"], r.get("n") or "")
            and "y" in r]
    if deck and water_records:
        river = max(water_records, key=lambda w: len(w["p"][0]))
        river_poly = Polygon(list(zip(river["p"][0][0::2], river["p"][0][1::2])))
        best = None
        for r in deck:
            pts = list(zip(r["p"][0::2], r["p"][1::2]))
            line = LineString(pts)
            crossing = line.intersection(river_poly)
            if crossing.is_empty:
                continue
            seg = max(iter_lines(crossing), key=lambda g: g.length, default=None)
            if seg is None:
                continue
            if best is None or seg.length > best[0].length:
                best = (seg, r, line)
        if best:
            seg, r, line = best
            mid = seg.interpolate(0.5, normalized=True)
            (ax, az), (bx, bz) = seg.coords[0], seg.coords[-1]
            along = line.project(mid) / (line.length or 1)
            ys = r["y"]
            # Deck elevation at the crossing midpoint from the interpolated bridge chain.
            idx = min(int(along * (len(ys) - 1)), len(ys) - 2)
            deck_y = ys[idx] + (ys[idx + 1] - ys[idx]) * (along * (len(ys) - 1) - idx)
            heroes["tyne_bridge"] = {**{k: v for k, v in tb.items() if k != "name_pattern"},
                                     "x": round(mid.x, 2), "z": round(mid.y, 2),
                                     "angle": round(math.atan2(bz - az, bx - ax), 4),
                                     "deck_y": round(deck_y, 2), "water_y": river["y"],
                                     "river_width_on_axis_m": round(seg.length, 1),
                                     "placement_source": f"OSM {r['id']} crossing {river['id']}"}
    qa = {"landmarks": len(items), "heroes_placed": sorted(heroes)}
    return {"landmarks": items[:200], "heroes": heroes}, qa


# ----------------------------------------------------------------------------- main

def write_json(path: Path, payload: Any) -> int:
    text = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    started = time.perf_counter()
    cfg = json.loads(BUILD_CFG.read_text(encoding="utf-8"))
    osm_manifest = json.loads((OSM_DIR / "manifest.json").read_text(encoding="utf-8"))
    lidar_manifest = json.loads((LIDAR_DIR / "lidar_manifest.json").read_text(encoding="utf-8"))
    origin = osm_manifest["local_origin"]
    local = Local(origin["easting"], origin["northing"], int(cfg["coordinate_decimals"]))
    out_dir = ROOT / cfg["output_dir"]
    out_dir.mkdir(parents=True, exist_ok=True)

    dtm = Raster(LIDAR_DIR / "dtm_1m.tif")
    dsm = Raster(LIDAR_DIR / "dsm_1m.tif")
    envelope = lidar_manifest["envelope_27700"]
    sizes: dict[str, int] = {}

    water_records, water_polys, water_qa = build_water(local, dtm)
    terrain, terrain_meta = build_terrain(cfg, LIDAR_DIR / "dtm_1m.tif", local, envelope, water_polys)
    (out_dir / "terrain.bin").write_bytes(terrain.astype("<f4").tobytes())
    sizes["terrain.bin"] = (out_dir / "terrain.bin").stat().st_size

    layers = {name: read_layer(name) for name in ("parks", "highway_areas", "railways", "water")}
    ground_meta = draw_ground(cfg, local, terrain_meta, layers, out_dir / "ground.png")
    sizes["ground.png"] = (out_dir / "ground.png").stat().st_size

    buildings, building_qa = build_buildings(cfg, local, dtm, dsm)
    building_qa_rows = [{**{k: b[k] for k in ("id", "role", "t", "h", "mh", "src", "conf", "m", "ms")}, **b["_qa"],
                         "n": b.get("n")} for b in buildings]
    for b in buildings:
        b.pop("_qa", None)
    sizes["buildings.json"] = write_json(out_dir / "buildings.json", buildings)

    roads, road_qa = build_roads(cfg, local, dtm, dsm)
    sizes["roads.json"] = write_json(out_dir / "roads.json", roads)
    sizes["water.json"] = write_json(out_dir / "water.json", water_records)
    landmarks, landmark_qa = build_landmarks(cfg, local, dtm, roads, water_records)
    sizes["landmarks.json"] = write_json(out_dir / "landmarks.json", landmarks)

    qa = summarise_buildings(building_qa_rows, building_qa)
    qa.update({"roads": road_qa, "water": water_qa, "landmarks": landmark_qa, "terrain": terrain_meta,
               "ground": ground_meta, "file_sizes_bytes": sizes,
               "seconds": round(time.perf_counter() - started, 1)})

    manifest = {
        "name": "newcastle-core",
        "version": 1,
        "generated_at": pd.Timestamp.now("UTC").isoformat(),
        "units": "metres",
        "axes": {"x": "east", "y": "elevation above Ordnance Datum Newlyn", "z": "south"},
        "origin": {"name": origin["name"], "crs": osm_manifest["projected_crs"],
                   "easting": origin["easting"], "northing": origin["northing"],
                   "latitude": origin["latitude"], "longitude": origin["longitude"]},
        "terrain": terrain_meta,
        "ground": {"file": "ground.png", **ground_meta},
        "files": {"terrain": "terrain.bin", "ground": "ground.png", "buildings": "buildings.json",
                  "roads": "roads.json", "water": "water.json", "landmarks": "landmarks.json"},
        "counts": {"buildings": len(buildings), "roads": road_qa.get("road_ways", 0),
                   "rail": road_qa.get("rail_ways", 0), "water": len(water_records),
                   "landmarks": len(landmarks["landmarks"])},
        "height_sources": qa["height_source_counts"],
        "attribution": [
            "Map data © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)",
            "Contains LiDAR data © Environment Agency copyright and/or database right 2022. All rights reserved. "
            "Open Government Licence v3.0",
        ],
        "osm_retrieved_at": osm_manifest["retrieved_at"],
        "lidar_retrieved_at": lidar_manifest["retrieved_at"],
        "notes": [
            "Building geometry is procedural extrusion of OSM footprints; not photogrammetry.",
            "Each building carries src/conf: osm_height (mapped value), osm_levels_estimate, lidar_estimate, fallback_estimate.",
            "Facade materials marked ms=heuristic_* are estimates, not surveyed facts.",
        ],
    }
    sizes["manifest.json"] = write_json(out_dir / "manifest.json", manifest)
    qa["file_sizes_bytes"] = sizes
    qa_dir = ROOT / "data" / "processed"
    (qa_dir / "runtime_qa.json").write_text(json.dumps(qa, indent=2, default=str), encoding="utf-8")
    (qa_dir / "building_heights.csv").write_text(pd.DataFrame(building_qa_rows).to_csv(index=False), encoding="utf-8")
    write_markdown(qa, qa_dir / "runtime_qa.md")
    LOG.info("Runtime map built in %.1fs -> %s", time.perf_counter() - started, out_dir)
    LOG.info("Sizes: %s", {k: f"{v / 1e6:.2f} MB" for k, v in sizes.items()})
    return 0


def summarise_buildings(rows: list[dict[str, Any]], building_qa: dict[str, Any]) -> dict[str, Any]:
    frame = pd.DataFrame(rows)
    qa: dict[str, Any] = {"buildings": building_qa}
    qa["rendered_volumes"] = len(frame)
    qa["height_source_counts"] = frame["src"].value_counts().to_dict()
    qa["height_source_percent"] = (frame["src"].value_counts(normalize=True) * 100).round(1).to_dict()
    qa["height_confidence_counts"] = frame["conf"].value_counts().to_dict()
    qa["material_source_counts"] = frame["ms"].value_counts().to_dict()
    qa["material_counts"] = frame["m"].value_counts().to_dict()
    qa["roof_rendered_counts"] = frame["roof"].map(lambda r: r.get("rendered")).value_counts().to_dict()
    qa["roof_shape_tag_counts"] = frame["roof"].map(lambda r: r.get("shape_tag")).value_counts().to_dict()
    qa["height_stats_m"] = frame["h"].describe().round(2).to_dict()
    # Validate the LiDAR method against buildings that carry an explicit OSM height.
    both = frame[frame["osm_height"].notna() & frame["lidar_p90"].notna() & (frame["lidar_above"].fillna(0) >= 0.5)]
    if not both.empty:
        diff = both["lidar_p90"] - both["osm_height"]
        qa["lidar_vs_osm_height"] = {
            "n": int(len(both)), "median_diff_m": round(float(diff.median()), 2),
            "median_abs_diff_m": round(float(diff.abs().median()), 2),
            "p90_abs_diff_m": round(float(diff.abs().quantile(0.9)), 2),
            "within_3m_percent": round(float((diff.abs() <= 3).mean() * 100), 1),
        }
    levels = frame[frame["src"] == "osm_levels_estimate"]
    levels = levels[levels["lidar_p90"].notna() & (levels["lidar_above"].fillna(0) >= 0.5)]
    if not levels.empty:
        diff = levels["lidar_p90"] - levels["h"]
        qa["lidar_vs_levels_estimate"] = {
            "n": int(len(levels)), "median_diff_m": round(float(diff.median()), 2),
            "median_abs_diff_m": round(float(diff.abs().median()), 2),
            "within_3m_percent": round(float((diff.abs() <= 3).mean() * 100), 1),
        }
    rejected = frame[frame["src"] == "fallback_estimate"]
    qa["fallback_with_lidar_rejected"] = int(rejected["lidar_p90"].notna().sum())
    qa["steep_site_buildings_ground_range_gt_5m"] = int((frame["ground_range"].fillna(0) > 5).sum())
    tallest = frame.sort_values("h", ascending=False).head(15)
    qa["tallest"] = tallest[["id", "n", "h", "src", "conf", "lidar_p90", "osm_height"]].to_dict(orient="records")
    return qa


def write_markdown(qa: dict[str, Any], path: Path) -> None:
    lines = ["# Runtime map QA report", ""]
    for key in ("buildings", "rendered_volumes", "height_source_counts", "height_source_percent",
                "height_confidence_counts", "lidar_vs_osm_height", "lidar_vs_levels_estimate",
                "fallback_with_lidar_rejected", "steep_site_buildings_ground_range_gt_5m", "material_counts",
                "material_source_counts", "roof_rendered_counts", "roof_shape_tag_counts", "height_stats_m",
                "roads", "water", "landmarks", "terrain", "ground", "file_sizes_bytes", "seconds"):
        if key in qa:
            lines += [f"## {key}", "", "```", json.dumps(qa[key], indent=2, default=str), "```", ""]
    lines += ["## Tallest rendered volumes", "", "| id | name | h | source | conf | LiDAR p90 | OSM height |",
              "|---|---|---:|---|---|---:|---:|"]
    for row in qa.get("tallest", []):
        lines.append(f"| {row['id']} | {row.get('n') or ''} | {row['h']} | {row['src']} | {row['conf']} | "
                     f"{row.get('lidar_p90')} | {row.get('osm_height')} |")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
