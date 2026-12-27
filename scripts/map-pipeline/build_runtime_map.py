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
import sys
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
from PIL import Image, ImageDraw, ImageFilter
from rasterio import features as rfeatures
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.strtree import STRtree

import approaches as approach_stage
import buildings as building_stage
import decks as deck_stage
import portals as portal_stage
import pedestrian as pedestrian_stage
import streets as street_stage
from heights import parse_length_m, parse_levels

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
    # Under water the DTM is noise. Carry the bank heights across instead: the game cuts the terrain away
    # along the mapped water edge (ground.png alpha), so quays keep their level right up to the edge.
    wet = np.zeros(dst.shape, bool)
    for poly, _ in water:
        wet |= rfeatures.rasterize([(poly, 1)], out_shape=dst.shape, transform=transform, fill=0, all_touched=True, dtype="uint8").astype(bool)
    known = ~wet
    while not known.all():
        total, count = np.zeros(dst.shape, "float64"), np.zeros(dst.shape)
        v = np.pad(np.where(known, dst, 0), 1)
        k = np.pad(known.astype(float), 1)
        for di, dj in ((0, 1), (2, 1), (1, 0), (1, 2), (0, 0), (0, 2), (2, 0), (2, 2)):
            total += v[di:di + dst.shape[0], dj:dj + dst.shape[1]]
            count += k[di:di + dst.shape[0], dj:dj + dst.shape[1]]
        ring = ~known & (count > 0)
        dst[ring] = (total[ring] / count[ring]).astype("float32")
        known |= ring
    x0, z0 = local.xz(west, north)
    meta = {"nx": nx_, "nz": nz_, "spacing": spacing, "x0": x0, "z0": z0,
            "min": round(float(dst.min()), 2), "max": round(float(dst.max()), 2),
            "source": "EA LiDAR Composite DTM 1m, cell-averaged; bank heights carried across water polygons, which the game cuts out"}
    return dst, meta


def settle_banks(terrain: np.ndarray, meta: dict[str, Any], local: Local, water: list[tuple[Polygon, float]]) -> int:
    """Correct bank heights near water: pier islands stand low, and no bank lies below its own water level.

    Land is never lowered to suit a bridge. An earlier version did that, and sank the quays beside every low deck."""
    s, x0, z0 = meta["spacing"], meta["x0"], meta["z0"]
    jj, ii = np.mgrid[0:meta["nz"], 0:meta["nx"]]
    E, N = x0 + ii * s + local.e0, local.n0 - (z0 + jj * s)
    changed = 0
    for poly, level in water:
        for hole in poly.interiors:
            m = shapely.contains_xy(Polygon(hole).buffer(s * 1.5), E, N) & (terrain > level + 2.0)
            if Polygon(hole).area < 6000:
                terrain[m] = level + 2.0
                changed += int(m.sum())
        low = shapely.contains_xy(poly.buffer(s * 1.5), E, N) & (terrain < level + 0.25)
        terrain[low] = level + 0.25
        changed += int(low.sum())
    return changed


def clear_roofs(terrain: np.ndarray, meta: dict[str, Any], buildings: list[dict[str, Any]], ways: list[LineString], clearance: float = 0.5) -> int:
    """Keep the ground mesh under the roofs of buildings cut into a slope.

    Grid nodes strictly inside such a footprint drop to just below its lowest roof. Nodes outside, which the visible
    ground is made of, keep their LiDAR height, and so does ground that a mapped way crosses (a podium people walk on).
    `ways` are in local metres."""
    s = meta["spacing"]
    tree = shapely.STRtree(ways)
    changed = 0
    for r in buildings:
        if r["mh"] > 0.5:
            continue
        outer = Polygon(np.reshape(r["p"][0], (-1, 2)))
        shape = outer.buffer(0).difference(shapely.union_all([Polygon(np.reshape(h, (-1, 2))).buffer(0) for h in r["p"][1:] if len(h) >= 6] or [Polygon()])).buffer(-0.3)
        if shape.is_empty:
            continue
        x0, z0, x1, z1 = shape.bounds
        i0, i1, j0, j1 = math.ceil((x0 - meta["x0"]) / s), math.floor((x1 - meta["x0"]) / s), math.ceil((z0 - meta["z0"]) / s), math.floor((z1 - meta["z0"]) / s)
        top = r["b"] + min(r["h"], r.get("ea") or r["h"]) - clearance
        for j in range(max(0, j0), min(meta["nz"] - 1, j1) + 1):
            for i in range(max(0, i0), min(meta["nx"] - 1, i1) + 1):
                p = Point(meta["x0"] + i * s, meta["z0"] + j * s)
                if terrain[j, i] > top and shape.contains(p) and not len(tree.query(p, predicate="dwithin", distance=6)):
                    terrain[j, i] = top
                    changed += 1
    return changed


def grid_sampler(terrain: np.ndarray, meta: dict[str, Any], local: Local):
    """Height of the terrain mesh at an easting and northing, on the same triangles the game draws."""
    s, x0, z0, nx_, nz_ = meta["spacing"], meta["x0"], meta["z0"], meta["nx"], meta["nz"]

    def at(e: float, n: float) -> float:
        u, v = (e - local.e0 - x0) / s, (local.n0 - n - z0) / s
        i, j = min(max(int(u), 0), nx_ - 2), min(max(int(v), 0), nz_ - 2)
        fx, fz = min(max(u - i, 0), 1), min(max(v - j, 0), 1)
        a, b, c, d = terrain[j, i], terrain[j, i + 1], terrain[j + 1, i], terrain[j + 1, i + 1]
        return float(a + (d - c) * fx + (c - a) * fz if fz >= fx else a + (b - a) * fx + (d - b) * fz)

    return at


def unmapped_ground(w: int, h: int, mpp: float, local: Local, terrain_meta: dict[str, Any], roads: list[dict[str, Any]],
                    water: list[tuple[Polygon, float]], buildings: list[dict[str, Any]]) -> Image.Image:
    """Colour where OSM maps no land cover (inferred): paved quays by the river, hard yards near streets and
    buildings, and rough grass over gravel on open sites further away."""
    x0, z0 = terrain_meta["x0"], terrain_meta["z0"]
    q = 4  # work at a quarter of the resolution; the result is soft anyway
    size = (w // q + 1, h // q + 1)
    scale = mpp * q

    def line(draw: ImageDraw.ImageDraw, p: list[float], reach: float, value: int = 255) -> None:
        draw.line([((x - x0) / scale, (z - z0) / scale) for x, z in zip(p[0::2], p[1::2])], fill=value, width=max(1, round(reach / scale)), joint="curve")

    built, quay = Image.new("L", size, 0), Image.new("L", size, 0)
    db, dq = ImageDraw.Draw(built), ImageDraw.Draw(quay)
    for r in roads:
        if r["kind"] == "road" and not r["b"] and r["c"] in street_stage.DRIVE:
            line(db, r["p"], r["w"] + 34)
    for b in buildings:
        ring = b["p"][0]
        db.polygon([((x - x0) / scale, (z - z0) / scale) for x, z in zip(ring[0::2], ring[1::2])], fill=255)
        line(db, [*ring, *ring[:2]], 36)
    for poly, _ in water:
        if poly.area > 20000:
            pts = [local.xz(*c[:2]) for c in poly.exterior.coords]
            line(dq, [v for p in pts for v in p], 26)
    hard = np.asarray(built.filter(ImageFilter.GaussianBlur(2.5)), dtype=float) / 255
    bank = np.asarray(quay.filter(ImageFilter.GaussianBlur(1.2)), dtype=float) / 255 * np.clip(hard * 1.6, 0, 1)
    rng = np.random.default_rng(1850)
    noise = np.zeros(hard.shape)
    for cells, gain in ((90, 0.5), (34, 0.3), (12, 0.2)):
        coarse = Image.fromarray((rng.random((size[1] // (cells // q) + 2, size[0] // (cells // q) + 2)) * 255).astype("uint8"))
        noise += np.asarray(coarse.resize(size, Image.BICUBIC), dtype=float) / 255 * gain
    grass = np.clip((noise - 0.36) * 4.5, 0, 1) * (1 - hard)
    yard, rough, turf, flags = (np.array(c, dtype=float) for c in ((126, 122, 115), (134, 126, 108), (110, 120, 82), (158, 151, 139)))
    rgb = yard * hard[..., None] + (rough * (1 - grass[..., None]) + turf * grass[..., None]) * (1 - hard[..., None])
    rgb = rgb * (1 - bank[..., None]) + flags * bank[..., None]
    rgb *= (0.94 + 0.12 * noise)[..., None]
    return Image.fromarray(np.clip(rgb, 0, 255).astype("uint8")).resize((size[0] * q, size[1] * q), Image.BICUBIC).crop((0, 0, w, h)).convert("RGBA")


def draw_ground(cfg: dict[str, Any], local: Local, terrain_meta: dict[str, Any], layers: dict[str, gpd.GeoDataFrame],
                out: Path, roads: list[dict[str, Any]], water: list[tuple[Polygon, float]], buildings: list[dict[str, Any]]) -> dict[str, Any]:
    mpp = float(cfg["ground_texture_m_per_px"])
    width_m = (terrain_meta["nx"] - 1) * terrain_meta["spacing"]
    depth_m = (terrain_meta["nz"] - 1) * terrain_meta["spacing"]
    w, h = int(math.ceil(width_m / mpp)), int(math.ceil(depth_m / mpp))
    base = unmapped_ground(w, h, mpp, local, terrain_meta, roads, water, buildings)
    img = base.copy()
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
                if poly.interiors:
                    hole = Image.new("L", img.size, 0)
                    pen = ImageDraw.Draw(hole)
                    for ring in poly.interiors:
                        pen.polygon([px(*c[:2]) for c in ring.coords], fill=255)
                    img.paste(base, (0, 0), hole)
                n += 1
        return n

    def col(frame: gpd.GeoDataFrame, name: str) -> pd.Series:
        return frame[name] if name in frame.columns else pd.Series(None, index=frame.index, dtype=object)

    parks = layers["parks"]
    counts: dict[str, int] = {}
    counts["railway_landuse"] = fill(parks, (112, 104, 94), col(parks, "landuse").isin(["railway"]))
    counts["cemetery"] = fill(parks, (104, 122, 84), col(parks, "landuse").isin(["cemetery"]))
    counts["green"] = fill(parks, (104, 122, 80), ~col(parks, "landuse").isin(["railway", "cemetery"])
                           & ~col(parks, "natural").isin(["wood", "scrub"]) & ~col(parks, "leisure").isin(["pitch", "stadium"]))
    counts["wood"] = fill(parks, (70, 98, 58), col(parks, "natural").isin(["wood", "scrub"]))
    counts["pitch"] = fill(parks, (98, 130, 78), col(parks, "leisure").isin(["pitch", "stadium"]))
    areas = layers["highway_areas"]
    counts["pedestrian_areas"] = fill(areas, (164, 156, 142))
    rails = layers["railways"]
    if not rails.empty:
        counts["platforms"] = fill(rails[rails.geometry.geom_type.isin(["Polygon", "MultiPolygon"])], (150, 146, 138))
    # Streets, for distant chunks that carry no street geometry.
    pave = cfg["streets"]["pavement_width_m"]
    drive = street_stage.DRIVE | {"pedestrian"}
    ways = [w for w in roads if w["kind"] == "road" and not w["b"] and w["c"] in drive]
    for colour, extra in (((150, 145, 135), 2), ((92, 93, 97), 0)):
        for w in ways:
            width = w["w"] + extra * pave.get(w["c"], 0)
            pts = [((x - x0) / mpp, (z - z0) / mpp) for x, z in zip(w["p"][0::2], w["p"][1::2])]
            c = (163, 152, 134) if w["c"] == "pedestrian" else colour
            draw.line(pts, fill=c, width=max(1, round(width / mpp)), joint="curve")
    # Alpha 0 marks water, where the game removes the terrain. Colour stays, so edges filter cleanly.
    alpha = Image.new("L", img.size, 255)
    cut = ImageDraw.Draw(alpha)
    for poly, _ in water:
        cut.polygon([px(*c[:2]) for c in poly.exterior.coords], fill=0)
        for hole in poly.interiors:
            cut.polygon([px(*c[:2]) for c in hole.coords], fill=255)
    img.putalpha(alpha)
    img.save(out, optimize=True)
    return {"width_px": img.size[0], "height_px": img.size[1], "m_per_px": mpp, "drawn": counts}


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

    Connected bridge ways form chains. Chain-end heights come from the measured surface where the
    ways beyond continue it, else from the ground beyond the end (see approaches.end_height).
    Interior nodes are interpolated by inverse graph distance to the ends, and
    vertices inside a way by distance along it. DSM is deliberately not used for
    interior points (arches, upper decks of double-deck bridges, vehicles).
    """
    graph = nx.Graph()
    key = lambda e, n: (round(e, 1), round(n, 1))  # noqa: E731
    bridge = [w for w in ways if w["_bridge"]]
    ground_nodes: dict[tuple[float, float], list[LineString]] = {}
    for w in ways:
        if not w["_bridge"]:
            for c, line in ((w["_coords"][0], w["_coords"]), (w["_coords"][-1], w["_coords"][::-1])):
                ground_nodes.setdefault(key(*c), []).append(LineString(line))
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
            height, source = approach_stage.end_height(n, ground_nodes.get(n, []), dtm.sample, dsm.sample)
            if math.isfinite(height):
                end_h[n] = height
                counts[f"chain_ends_from_{source}"] += 1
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


def add_deck_pavements(ways: list[dict[str, Any]], cfg: dict[str, Any]) -> None:
    """Give road decks the pavement width of their street class, unless OSM maps a separate path alongside."""
    pave = cfg["streets"]["pavement_width_m"]
    paths = [LineString(w["_coords"]) for w in ways if w["_bridge"] and w["kind"] == "road" and w["c"] in street_stage.FOOT]
    tree = STRtree(paths or [LineString([(0, 0), (1, 0)])])
    for w in ways:
        width = pave.get(w["c"], 0) if w["_bridge"] and w["kind"] == "road" else 0
        if width and not len(tree.query(LineString(w["_coords"]).interpolate(0.5, normalized=True), predicate="dwithin", distance=w["w"] / 2 + 5)):
            w["pw"] = width


def build_roads(cfg: dict[str, Any], local: Local, dtm: Raster, dsm: Raster, mesh: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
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
            ways.append({"_coords": coords, "_bridge": is_true(tags.get("bridge")), "kind": "road", **({"_pier": True} if clean(tags.get("man_made")) == "pier" and is_true(tags.get("mooring")) else {}),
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
    # Mooring pontoons are mapped as footways on the water. They float just above it and join nothing else.
    pontoons = [w for w in ways if w.get("_pier")]
    for w in pontoons:
        level = min(dtm.sample(*c) for c in w["_coords"]) + cfg["pontoon_freeboard_m"]
        w["_bridge"], w["y"] = True, [round(level, 2)] * len(w["_coords"])
    ways = [w for w in ways if not w.get("_pier")]
    qa["pontoons"] = len(pontoons)
    road_ways = [w for w in ways if w["kind"] == "road"]
    rail_ways = [w for w in ways if w["kind"] == "rail"]
    road_bridges = bridge_elevations(road_ways, dtm, dsm)
    rail_bridges = bridge_elevations(rail_ways, dtm, dsm)
    ways, approach_qa = approach_stage.raise_approaches(road_ways + rail_ways, mesh, dtm.sample, dsm.sample)
    ways += pontoons
    add_deck_pavements(ways, cfg)
    out = []
    for w in ways:
        rec = {k: v for k, v in w.items() if not k.startswith("_") and v is not None}
        rec["b"] = w["_bridge"]
        rec["p"] = [v for c in w["_coords"] for v in local.xz(*c)]
        out.append(rec)
    qa["road_ways"] = len(road_ways)
    qa["rail_ways"] = len(rail_ways)
    return out, {**dict(qa), "road_bridges": road_bridges, "rail_bridges": rail_bridges, "approaches": approach_qa}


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


def build_mouths(local: Local, roads: list[dict[str, Any]], buildings: list[dict[str, Any]], ground: Any, cfg: dict[str, Any]) -> tuple[list[Any], dict[str, Any], dict[str, Any]]:
    """Portals and archways where drawn ways disappear underground or into buildings."""
    drawn = [{"id": w["id"], "c": w["c"], "w": w["w"], "line": LineString(np.reshape(w["p"], (-1, 2)))} for w in roads if w["kind"] == "road" and not w.get("b") and len(w["p"]) >= 4]
    known = {w["id"].split("~")[0] for w in drawn}
    tunnels = []
    for _, row in read_layer("highways").iterrows():
        tags = row.drop(labels="geometry").to_dict()
        covered, cls = clean(tags.get("tunnel")), clean(tags.get("highway")) or "road"
        if (covered in (None, "no") and not str(tags.get("layer", "")).startswith("-")) or cls in ("corridor", "elevator", "platform") or clean(tags.get("indoor")) == "yes" or str(tags.get("osm_key")) in known:
            continue
        width, _src = road_width(tags, cls, cfg)
        for line in iter_lines(row.geometry):
            tunnels.append({"id": str(tags.get("osm_key")), "c": cls, "w": width or 2.0, "line": LineString([local.xz(*c[:2]) for c in line.coords])})
    through, arches = portal_stage.passages(drawn + tunnels, buildings)
    mouths, counts = portal_stage.portals(drawn, tunnels, buildings, ground)
    return mouths, through, {"tunnel_ways": len(tunnels), "building_passage_mouths": arches, "buildings_with_passages": len(through), **dict(counts)}


def build_streets(cfg, local, terrain_meta, roads, buildings, water_records, layers, mesh, deck_low):
    """Adapt pipeline layers to the local frame streets.py works in."""
    def loc(geom):
        return shapely.transform(geom, lambda c: np.column_stack([c[:, 0] - local.e0, local.n0 - c[:, 1]]))

    def union(frame, mask=None):
        sub = frame if mask is None else frame[mask]
        return shapely.union_all([shapely.make_valid(loc(g)) for g in sub.geometry]) if len(sub) else Polygon()

    rings = lambda rec: Polygon(*(lambda r: (r[0], r[1:]))([list(zip(q[0::2], q[1::2])) for q in rec["p"]]))  # noqa: E731
    parks = layers["parks"]
    natural = parks["natural"] if "natural" in parks else pd.Series(None, index=parks.index, dtype=object)
    landuse = parks["landuse"] if "landuse" in parks else pd.Series(None, index=parks.index, dtype=object)
    wood = natural.isin(["wood", "scrub"]) | landuse.isin(["forest"])
    return street_stage.build(cfg, (local.e0, local.n0), terrain_meta, roads, [rings(b).buffer(0) for b in buildings if b["mh"] < 2.2],
                              [rings(w).buffer(0) for w in water_records], union(parks, ~landuse.isin(["railway"])), union(layers["highway_areas"]), union(parks, wood),
                              lambda x, z: mesh(local.e0 + x, local.n0 - z), deck_low)


# ----------------------------------------------------------------------------- main

def write_json(path: Path, payload: Any) -> int:
    text = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    reuse_buildings = "--reuse-buildings" in sys.argv  # streets/ground tuning: keep the last building stage
    reuse_streets = "--reuse-streets" in sys.argv  # terrain/ground tuning: keep the last street stage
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

    processed = ROOT / "data" / "processed"
    if reuse_buildings:
        buildings = json.loads((out_dir / "buildings.json").read_text(encoding="utf-8"))
        provenance = json.loads((processed / "building_provenance.json").read_text(encoding="utf-8"))
        building_qa = json.loads((processed / "runtime_qa.json").read_text(encoding="utf-8"))["buildings"]
        sizes["buildings.json"] = (out_dir / "buildings.json").stat().st_size
    else:
        buildings, provenance, overlaps, building_qa = building_stage.build(
            cfg, local, dtm, dsm, read_layer("buildings"), read_layer("building_parts"), read_layer("highways"), read_layer("railways"),
            clean, stable_hash, parse_colour)
        (processed / "building_provenance.json").write_text(json.dumps(provenance, indent=1, default=str), encoding="utf-8")
        (processed / "overlap_audit.json").write_text(json.dumps(overlaps, indent=1, default=str), encoding="utf-8")
        sizes["buildings.json"] = write_json(out_dir / "buildings.json", buildings)

    terrain_meta["bank_nodes_settled"] = settle_banks(terrain, terrain_meta, local, water_polys)
    crossing = [shapely.transform(l, lambda c: np.column_stack([c[:, 0] - local.e0, local.n0 - c[:, 1]]))
                for g in read_layer("highways").geometry for l in iter_lines(g)]
    terrain_meta["roof_nodes_cleared"] = clear_roofs(terrain, terrain_meta, buildings, crossing)
    roads, road_qa = build_roads(cfg, local, dtm, dsm, grid_sampler(terrain, terrain_meta, local))
    sizes["roads.json"] = write_json(out_dir / "roads.json", roads)
    (out_dir / "terrain.bin").write_bytes(terrain.astype("<f4").tobytes())
    sizes["terrain.bin"] = (out_dir / "terrain.bin").stat().st_size
    layers = {name: read_layer(name) for name in ("parks", "highway_areas", "railways", "water")}
    ground_meta = draw_ground(cfg, local, terrain_meta, layers, out_dir / "ground.png", roads, water_polys, buildings)
    sizes["ground.png"] = (out_dir / "ground.png").stat().st_size

    # Bridges drawn by a landmark model bring their own decks.
    refs = processed / "landmark_refs.json"
    modelled = {i for r in json.loads(refs.read_text(encoding="utf-8")).values() for i in r["replaces"]} if refs.exists() else set()
    mesh_at = grid_sampler(terrain, terrain_meta, local)
    decks, deck_low, deck_qa = deck_stage.build(roads, modelled, lambda x, z: mesh_at(local.e0 + x, local.n0 - z), cfg["streets"]["junction_radius_m"])
    road_qa["decks"] = deck_qa
    decks["portals"], decks["passages"], road_qa["mouths"] = build_mouths(local, roads, buildings, lambda x, z: mesh_at(local.e0 + x, local.n0 - z), cfg)
    sizes["decks.json"] = write_json(out_dir / "decks.json", decks)
    if reuse_streets:
        street_data, props = (json.loads((out_dir / f).read_text(encoding="utf-8")) for f in ("streets.json", "props.json"))
        street_qa = json.loads((processed / "runtime_qa.json").read_text(encoding="utf-8"))["streets"]
    else:
        street_data, props, street_qa = build_streets(cfg, local, terrain_meta, roads, buildings, water_records, layers, mesh_at, deck_low)
    shore = street_stage.shoreline(terrain_meta, float(cfg["streets"]["chunk_m"]), water_records)
    sizes["shore.json"] = write_json(out_dir / "shore.json", shore)
    sizes["streets.json"] = write_json(out_dir / "streets.json", street_data)
    sizes["props.json"] = write_json(out_dir / "props.json", props)
    sizes["water.json"] = write_json(out_dir / "water.json", water_records)
    landmarks, landmark_qa = build_landmarks(cfg, local, dtm, roads, water_records)
    sizes["landmarks.json"] = write_json(out_dir / "landmarks.json", landmarks)

    qa = summarise_buildings(provenance, building_qa)
    qa.update({"streets": street_qa, "roads": road_qa, "water": water_qa, "landmarks": landmark_qa, "terrain": terrain_meta,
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
                  "roads": "roads.json", "water": "water.json", "landmarks": "landmarks.json",
                  "streets": "streets.json", "shore": "shore.json", "decks": "decks.json", "props": "props.json"},
        "counts": {"buildings": len(buildings), "roads": road_qa.get("road_ways", 0),
                   "rail": road_qa.get("rail_ways", 0), "water": len(water_records),
                   "landmarks": len(landmarks["landmarks"])},
        "height_sources": qa["height_source_counts"],
        "attribution": [
            "Map data © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)",
            "Contains LiDAR data © Environment Agency copyright and/or database right 2022. All rights reserved. "
            "Open Government Licence v3.0",
            "Listed building data © Historic England. Contains Ordnance Survey data © Crown copyright and database right. "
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
    qa["pedestrian"] = pedestrian_stage.write(out_dir)  # adds pedestrian.json and its manifest entry
    qa["file_sizes_bytes"] = sizes
    qa_dir = ROOT / "data" / "processed"
    (qa_dir / "runtime_qa.json").write_text(json.dumps(qa, indent=2, default=str), encoding="utf-8")
    write_markdown(qa, qa_dir / "runtime_qa.md")
    LOG.info("Runtime map built in %.1fs -> %s", time.perf_counter() - started, out_dir)
    LOG.info("Sizes: %s", {k: f"{v / 1e6:.2f} MB" for k, v in sizes.items()})
    return 0


def summarise_buildings(rows: list[dict[str, Any]], building_qa: dict[str, Any]) -> dict[str, Any]:
    frame = pd.DataFrame(rows)
    style = pd.DataFrame(list(frame["style"]))
    qa: dict[str, Any] = {"buildings": building_qa, "rendered_volumes": len(frame)}
    for key, series in {"height_source": frame["height_source"], "height_confidence": frame["height_confidence"], "material": frame["material"],
                        "material_source": frame["material_source"], "roof_shape": frame["roof_shape"], "roof_source": frame["roof_source"],
                        "profile": style["profile"], "profile_source": style["source"], "profile_confidence": style["confidence"]}.items():
        qa[f"{key}_counts"] = {str(k): int(v) for k, v in series.value_counts().items()}
    qa["height_reasons"] = {re.sub(r"[\d.]+ m$", "N m", k): 0 for k in frame["height_reason"].unique()}
    for reason in frame["height_reason"]:
        qa["height_reasons"][re.sub(r"[\d.]+ m$", "N m", reason)] += 1
    qa["height_stats_m"] = frame["height_m"].describe().round(2).to_dict()
    both = frame[frame["osm_height_m"].notna() & frame["lidar_part_m"].notna()]
    if len(both):
        diff = (both["lidar_part_m"] - both["osm_height_m"]).abs()
        qa["lidar_vs_osm_height"] = {"n": int(len(both)), "median_abs_diff_m": round(float(diff.median()), 2), "within_3m_percent": round(float((diff <= 3).mean() * 100), 1)}
    qa["steep_site_buildings_ground_range_gt_5m"] = int((frame["ground_range_m"] > 5).sum())
    qa["tallest"] = frame.sort_values("height_m", ascending=False).head(15)[["id", "name", "height_m", "height_source", "height_confidence", "height_reason"]].to_dict(orient="records")
    return qa


def write_markdown(qa: dict[str, Any], path: Path) -> None:
    lines = ["# Runtime map QA report", ""]
    for key, value in qa.items():
        if key != "tallest":
            lines += [f"## {key}", "", "```", json.dumps(value, indent=2, default=str), "```", ""]
    lines += ["## Tallest rendered volumes", "", "| id | name | height m | source | confidence | reason |", "|---|---|---:|---|---|---|"]
    for r in qa.get("tallest", []):
        lines.append(f"| {r['id']} | {r['name'] or ''} | {r['height_m']} | {r['height_source']} | {r['height_confidence']} | {r['height_reason']} |")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
