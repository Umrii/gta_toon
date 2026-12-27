"""Building massing from OSM footprints and LiDAR evidence.

Pure functions (numpy + shapely), used by build_runtime_map.py and unit tests:

- resolve_overlaps: turn nested/overlapping outlines into non-overlapping volumes, with an audit row
  for every pair explaining what was done and why. Nothing is deleted silently.
- sample_grid: LiDAR height above base on a 1 m grid aligned with the building, so split lines and
  ridges follow its walls instead of the raster axes.
- split_tiers: divide one footprint where the roof surface has distinct levels (towers on podiums).
- fit_roof: least-squares gabled/hipped/mono-pitch planes against a flat roof.
- choose_height: OSM height, levels and LiDAR weighed with explicit reasons.

Split lines, roof planes and chosen heights are interpretations of 1 m LiDAR, not surveyed facts.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping

import numpy as np
import shapely
from affine import Affine
from rasterio import features as rfeatures
from shapely import affinity
from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union


def polygons(geom: Any) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    return [p for g in getattr(geom, "geoms", []) for p in polygons(g)]


# ----------------------------------------------------------------------------- overlaps

@dataclass
class Volume:
    key: str
    geom: Any
    tags: dict[str, Any]
    role: str = "outline"
    relation: str | None = None
    min_height_from: str | None = None  # rooftop structures start at this volume's roof
    notes: list[str] = field(default_factory=list)


def _layer(tags: Mapping[str, Any]) -> float:
    try:
        return float(str(tags.get("layer")))
    except ValueError:
        return 0.0


def resolve_overlaps(volumes: list[Volume], median_height, *, min_overlap_m2: float = 1.0) -> tuple[list[Volume], list[dict[str, Any]]]:
    """Make outline volumes disjoint. `median_height(geom)` gives the LiDAR median height above ground.

    Rules, by how much of the smaller outline lies inside the larger one:
    - children covering >= 80% of a container: the container is a site/complex outline; render the
      children (plus any remainder of the container as its own volume);
    - a `building=roof` whose surface is at or above the surrounding roof: a rooftop structure;
    - other contained outlines: cut them out of the container, both are kept;
    - partial overlaps: the higher OSM layer (then the smaller outline) keeps the shared area.
    """
    audit: list[dict[str, Any]] = []
    order = sorted(range(len(volumes)), key=lambda i: volumes[i].geom.area)
    tree = shapely.STRtree([v.geom for v in volumes])
    children: dict[int, list[int]] = {}
    original = [v.geom for v in volumes]
    dropped: set[int] = set()

    def row(a: int, b: int, fraction: float, kind: str, action: str, reason: str) -> None:
        audit.append({"smaller": volumes[a].key, "larger": volumes[b].key,
                      "smaller_name": volumes[a].tags.get("name"), "larger_name": volumes[b].tags.get("name"),
                      "overlap_m2": round(original[a].intersection(original[b]).area, 1), "fraction_of_smaller": round(fraction, 3),
                      "kind": kind, "action": action, "reason": reason})

    for i in order:
        g = original[i]
        for j in tree.query(g, predicate="intersects"):
            j = int(j)
            if j == i or (original[j].area, volumes[j].key) <= (g.area, volumes[i].key) or i in dropped:
                continue
            inter = g.intersection(original[j]).area
            if inter < min_overlap_m2:
                continue
            fraction = inter / g.area
            union = g.area + original[j].area - inter
            if inter / union >= 0.9:
                dropped.add(i)
                row(i, j, fraction, "duplicate", "smaller outline not rendered", "near-identical footprints describe one building")
                continue
            if fraction >= 0.9:
                if volumes[i].tags.get("building") == "roof":
                    rest = original[j].difference(g)
                    here, around = median_height(g), median_height(rest)
                    if math.isfinite(here) and math.isfinite(around) and around > 6 and here >= around - 1.5:
                        if here <= around + 1.0:
                            dropped.add(i)
                            row(i, j, fraction, "rooftop_structure", "merged into the building below",
                                f"roof outline is level with the surrounding roof (LiDAR {here:.1f} m vs {around:.1f} m)")
                        else:
                            volumes[i].min_height_from = volumes[j].key
                            volumes[i].relation = "rooftop_structure"
                            row(i, j, fraction, "rooftop_structure", "raised onto the roof of the larger building",
                                f"LiDAR {here:.1f} m above ground, {around:.1f} m around it")
                        continue
                children.setdefault(j, []).append(i)
                continue
            keep_small = (_layer(volumes[i].tags), 1) >= (_layer(volumes[j].tags), 0)
            loser, winner = (j, i) if keep_small else (i, j)
            volumes[loser].geom = volumes[loser].geom.difference(original[winner])
            volumes[loser].notes.append(f"shared area assigned to {volumes[winner].key}")
            row(i, j, fraction, "partial_overlap", f"shared area kept by {volumes[winner].key}, cut from {volumes[loser].key}",
                "higher OSM layer or more specific (smaller) outline keeps the shared area")

    for j, kids in children.items():
        kids = [k for k in kids if k not in dropped]
        if not kids:
            continue
        union = unary_union([original[k] for k in kids])
        cover = original[j].intersection(union).area / original[j].area
        volumes[j].geom = volumes[j].geom.difference(union.buffer(0.02, join_style="mitre"))
        volumes[j].relation = "container_remainder"
        kind = "site_outline" if cover >= 0.8 else "contained_building"
        for k in kids:
            volumes[k].relation = "inside_" + volumes[j].key
            row(k, j, original[k].intersection(original[j]).area / original[k].area, kind,
                "both kept; smaller outline cut out of the larger one",
                (f"contained outlines cover {cover:.0%} of the larger one, which is a site outline" if cover >= 0.8
                 else "separately mapped building inside a larger outline"))
    return [v for i, v in enumerate(volumes) if i not in dropped], audit


# ----------------------------------------------------------------------------- LiDAR sampling

def dominant_angle(poly: Polygon) -> float:
    """Length-weighted wall direction in radians, folded into [0, 90) degrees."""
    c = np.asarray(poly.exterior.coords)
    d = np.diff(c, axis=0)
    length = np.hypot(d[:, 0], d[:, 1])
    a = np.arctan2(d[:, 1], d[:, 0]) * 4  # 90-degree symmetry
    return float(np.arctan2((np.sin(a) * length).sum(), (np.cos(a) * length).sum()) / 4)


@dataclass
class Grid:
    """Height above base sampled on a building-aligned grid. u runs along columns, v along rows."""
    h: np.ndarray       # NaN outside the footprint
    u0: float
    v0: float
    res: float
    angle: float
    cx: float
    cy: float

    @property
    def mask(self) -> np.ndarray:
        return np.isfinite(self.h)

    def uv(self) -> tuple[np.ndarray, np.ndarray]:
        rows, cols = self.h.shape
        return np.meshgrid(self.u0 + (np.arange(cols) + 0.5) * self.res, self.v0 + (np.arange(rows) + 0.5) * self.res)

    def to_world(self, geom: Any) -> Any:
        return affinity.translate(affinity.rotate(geom, self.angle, origin=(0, 0), use_radians=True), self.cx, self.cy)


def sample_grid(poly: Polygon, sample, base: float, res: float = 1.0, inset: float = 0.6) -> Grid:
    """`sample(xs, ys)` returns DSM elevations. Cells within `inset` of a wall are ignored (edge mixing)."""
    angle = dominant_angle(poly)
    c = poly.centroid
    local = affinity.rotate(affinity.translate(poly, -c.x, -c.y), -angle, origin=(0, 0), use_radians=True)
    core = local.buffer(-inset)
    if core.is_empty or core.area < 0.35 * local.area:
        core = local
    u0, v0, u1, v1 = local.bounds
    cols, rows = max(1, math.ceil((u1 - u0) / res)), max(1, math.ceil((v1 - v0) / res))
    grid = Grid(np.empty((rows, cols)), u0, v0, res, angle, c.x, c.y)
    u, v = grid.uv()
    ca, sa = math.cos(angle), math.sin(angle)
    z = sample(c.x + ca * u - sa * v, c.y + sa * u + ca * v) - base
    grid.h = np.where(shapely.contains_xy(core, u, v), z, np.nan)
    return grid


def _median3(a: np.ndarray) -> np.ndarray:
    p = np.pad(a, 1, constant_values=np.nan)
    stack = np.stack([p[1 + i:p.shape[0] - 1 + i, 1 + j:p.shape[1] - 1 + j] for i in (-1, 0, 1) for j in (-1, 0, 1)])
    with np.errstate(all="ignore"):
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            m = np.nanmedian(stack, axis=0)
    return np.where(np.isfinite(a), m, np.nan)


def _box_count(mask: np.ndarray, r: int) -> np.ndarray:
    p = np.pad(mask.astype(np.int32), ((r + 1, r), (r + 1, r))).cumsum(0).cumsum(1)
    k = 2 * r + 1
    return p[k:, k:] - p[:-k, k:] - p[k:, :-k] + p[:-k, :-k]


# ----------------------------------------------------------------------------- tiers

def _best_split(values: np.ndarray, min_count: int, min_step: float) -> float | None:
    """Otsu threshold when it separates two populated levels at least `min_step` apart."""
    v = np.sort(values)
    n = len(v)
    if n < 2 * min_count:
        return None
    cs = np.cumsum(v)
    k = np.arange(min_count, n - min_count)
    if not len(k):
        return None
    m0, m1 = cs[k - 1] / k, (cs[-1] - cs[k - 1]) / (n - k)
    score = k * (n - k) * (m1 - m0) ** 2
    best = int(np.argmax(score))
    if m1[best] - m0[best] < min_step:
        return None
    t = float((v[k[best] - 1] + v[k[best]]) / 2)
    # Pitched roofs vary continuously; real steps leave a sparse band around the threshold.
    band = np.mean(np.abs(values - t) < 0.18 * (m1[best] - m0[best]))
    return t if band < 0.12 else None


def split_tiers(poly: Polygon, grid: Grid, cfg: Mapping[str, Any]) -> list[Polygon]:
    """Split a footprint into parts with distinct roof levels. Returns [poly] when it is uniform."""
    min_area, step = float(cfg["min_part_area_m2"]), float(cfg["min_step_m"])
    if poly.area < cfg["min_footprint_m2"] or grid.mask.sum() < 60:
        return [poly]
    s = _median3(_median3(grid.h))
    mask = np.isfinite(s)
    labels = np.zeros(s.shape, np.int32)
    labels[mask] = 1
    queue, nxt = [1], 2
    cell = grid.res ** 2
    while queue and nxt <= int(cfg["max_levels"]):
        lab = queue.pop(0)
        sel = labels == lab
        t = _best_split(s[sel], int(max(min_area, cfg["min_part_fraction"] * poly.area) / cell), step)
        if t is None:
            continue
        labels[sel & (s > t)] = nxt
        queue += [lab, nxt]
        nxt += 1
    if nxt == 2:
        return [poly]
    ids = list(range(1, nxt))
    # Majority smoothing, then grow labels past the wall line so the clip below decides the outline.
    for r in (2, 2, 1):
        counts = np.stack([_box_count(labels == i, r) for i in ids])
        best = np.asarray(ids)[counts.argmax(0)]
        labels = np.where(labels > 0, best, 0)
    labels = np.pad(labels, 4)
    for _ in range(12):
        if (labels > 0).all():
            break
        counts = np.stack([_box_count(labels == i, 1) for i in ids])
        labels = np.where((labels == 0) & (counts.max(0) > 0), np.asarray(ids)[counts.argmax(0)], labels)
    transform = Affine(grid.res, 0, grid.u0 - 4 * grid.res, 0, grid.res, grid.v0 - 4 * grid.res)
    shapes = [(shape(g), int(v)) for g, v in rfeatures.shapes(labels.astype(np.int32), mask=labels > 0, transform=transform)]
    geoms = shapely.coverage_simplify(np.array([g for g, _ in shapes], dtype=object), float(cfg["simplify_m"]))
    groups: dict[int, list[Polygon]] = {}
    for g, (_, v) in zip(geoms, shapes):
        clipped = grid.to_world(g).intersection(poly)
        groups.setdefault(v, []).extend(polygons(clipped))
    parts = [p for ps in groups.values() for p in ps]
    big = sorted((p for p in parts if p.area >= min_area), key=lambda p: -p.area)
    if len(big) < 2:
        return [poly]
    # Attach slivers to the neighbour with the longest shared wall so no area is lost.
    for sliver in polygons(poly.difference(unary_union(big).buffer(0.01))):
        if sliver.area < 0.5:
            continue
        touch = [sliver.buffer(0.05).intersection(b).area for b in big]
        k = int(np.argmax(touch))
        if touch[k] > 0:
            merged = polygons(unary_union([big[k], sliver.buffer(0.02, join_style="mitre")]).intersection(poly))
            if len(merged) == 1:
                big[k] = merged[0]
    # Slivers were buffered: re-cut so parts stay disjoint.
    done: list[Polygon] = []
    for b in big:
        rest = b.difference(unary_union(done)) if done else b
        done += [p for p in polygons(rest) if p.area >= min_area * 0.5]
    return done if len(done) >= 2 else [poly]


# ----------------------------------------------------------------------------- roofs

@dataclass
class RoofFit:
    shape: str            # gabled | hipped | skillion
    planes: list[tuple[float, float, float]]  # height above base = a*E + b*N + c (world, metres)
    r2: float
    rmse: float
    flat_rmse: float


def fit_roof(grid: Grid, cfg: Mapping[str, Any]) -> RoofFit | None:
    """Fit a two-plane envelope min(plane_left, plane_right) with a free ridge position on both axes."""
    s = _median3(grid.h)
    m = np.isfinite(s)
    n = int(m.sum())
    if n < cfg["min_pixels"]:
        return None
    u, v = grid.uv()
    z, u, v = s[m], u[m], v[m]
    lo, hi = np.percentile(z, [3, 99])
    keep = (z >= lo - 0.3) & (z <= hi + 0.3)  # chimneys and stray ground returns
    z, u, v = z[keep], u[keep], v[keep]
    flat_rmse = float(np.sqrt(np.mean((z - np.median(z)) ** 2)))
    if flat_rmse < cfg["min_relief_m"]:
        return None
    smin, smax = cfg["min_slope"], cfg["max_slope"]
    best: tuple[float, Any] | None = None
    for axis, w, along in (("v", v, u), ("u", u, v)):
        a, b = np.percentile(w, [2, 98])
        if b - a < 3 or b - a > cfg["max_span_m"]:
            continue
        for r in np.linspace(a, b, max(5, int((b - a) / 0.5) + 1)):
            left, right = np.clip(r - w, 0, None), np.clip(w - r, 0, None)
            A = np.stack([np.ones_like(w), -left, -right], 1)
            G = A.T @ A
            if abs(np.linalg.det(G)) < 1e-6:
                # Ridge on a wall line: a single slope.
                A = A[:, [0, 1 if left.any() else 2]]
                c = np.linalg.lstsq(A, z, rcond=None)[0]
                top, sl, sr = (c[0], c[1], 0.0) if left.any() else (c[0], 0.0, c[1])
            else:
                top, sl, sr = np.linalg.solve(G, A.T @ z)
            fitted = top - sl * left - sr * right
            rmse = float(np.sqrt(np.mean((z - fitted) ** 2)))
            slopes = [x for x, side in ((sl, r - a), (sr, b - r)) if side > 1.0]
            if not slopes or any(not smin <= x <= smax for x in slopes):
                continue
            if best is None or rmse < best[0]:
                best = (rmse, (axis, w, along, r, top, sl, sr, a, b))
    if best is None:
        return None
    rmse, (axis, w, along, r, top, sl, sr, a, b) = best
    r2 = 1 - rmse ** 2 / flat_rmse ** 2
    if r2 < cfg["min_r2"]:
        return None
    sides = [(sl, -1.0, r - a), (sr, 1.0, b - r)]
    planes = [(sgn * -sx, 0.0, top + sgn * sx * r) for sx, sgn, extent in sides if extent > 1.0]  # (slope_w, slope_along, c)
    kind = "gabled" if len(planes) == 2 else "skillion"
    if kind == "gabled":
        # Hipped ends: add end slopes of the same pitch if they explain the surface clearly better.
        p, q = np.percentile(along, [2, 98])
        pitch = (sl + sr) / 2
        if q - p > (b - a) * 0.8:
            eave = top - max(sl * (r - a), sr * (b - r))
            e0 = eave + pitch * (along - p)
            e1 = eave + pitch * (q - along)
            ridge = top - np.where(w < r, sl * (r - w), sr * (w - r))
            hip = np.minimum(ridge, np.minimum(e0, e1))
            hip_rmse = float(np.sqrt(np.mean((z - hip) ** 2)))
            if hip_rmse < rmse * 0.88:
                kind, rmse = "hipped", hip_rmse
                r2 = 1 - rmse ** 2 / flat_rmse ** 2
                planes += [(0.0, pitch, eave - pitch * p), (0.0, -pitch, eave + pitch * q)]
    ca, sa = math.cos(grid.angle), math.sin(grid.angle)
    world = []
    for kw, ka, c in planes:
        ku, kv = (ka, kw) if axis == "v" else (kw, ka)
        pe, pn = ku * ca - kv * sa, ku * sa + kv * ca  # rotate gradient into E/N
        world.append((pe, pn, c - pe * grid.cx - pn * grid.cy))
    return RoofFit(kind, world, round(r2, 3), round(rmse, 2), round(flat_rmse, 2))


def plane_height(planes: Iterable[tuple[float, float, float]], e: float, n: float) -> float:
    return min(a * e + b * n + c for a, b, c in planes)


# ----------------------------------------------------------------------------- heights

@dataclass(frozen=True)
class HeightChoice:
    height_m: float
    source: str
    confidence: str
    reason: str


def choose_height(*, osm_height: float | None, levels_estimate: float | None, lidar_height: float | None,
                  lidar_conf: str, lidar_reason: str, under_bridge: bool, area_m2: float, fallback: float,
                  cfg: Mapping[str, Any]) -> HeightChoice:
    """Weigh the evidence. The returned reason is stored with every building."""
    usable = lidar_height is not None and lidar_conf != "rejected"
    if osm_height is not None:
        return HeightChoice(osm_height, "osm_height", "high", "OSM height tag")
    if levels_estimate is not None:
        if under_bridge:
            return HeightChoice(levels_estimate, "osm_levels_estimate", "medium", "under a bridge: LiDAR measures the deck, not this roof")
        if usable:
            gap = levels_estimate - lidar_height
            limit = max(cfg["levels_conflict_m"], cfg["levels_conflict_fraction"] * lidar_height)
            if abs(gap) <= limit:
                if cfg["prefer_lidar_when_levels_agree"]:
                    return HeightChoice(lidar_height, "lidar_estimate", "high", "LiDAR roof surface, confirmed by OSM storeys")
                return HeightChoice(levels_estimate, "osm_levels_estimate", "medium", "OSM storeys agree with LiDAR")
            if levels_estimate > cfg["post_survey_ratio"] * lidar_height:
                return HeightChoice(levels_estimate, "osm_levels_estimate", "low",
                                    "OSM storeys far exceed LiDAR: likely built or raised after the 2000-2022 surveys")
            if area_m2 >= cfg["min_area_to_override_levels_m2"]:
                return HeightChoice(lidar_height, "lidar_estimate", "medium" if lidar_conf == "medium" else "low",
                                    f"LiDAR roof surface contradicts OSM storeys x assumed storey height by {abs(gap):.1f} m")
        return HeightChoice(levels_estimate, "osm_levels_estimate", "medium", "OSM storeys; LiDAR not usable: " + lidar_reason
                            if not usable else "OSM storeys; footprint too small for LiDAR to overrule")
    if under_bridge:
        return HeightChoice(fallback, "fallback_estimate", "low", "under a bridge: LiDAR measures the deck, no storeys tagged")
    if usable:
        return HeightChoice(lidar_height, "lidar_estimate", lidar_conf, "LiDAR roof surface; no OSM height or storeys")
    return HeightChoice(fallback, "fallback_estimate", "low", "building-type default; LiDAR not usable: " + lidar_reason)


def as_multipolygon(parts: list[Polygon]) -> Any:
    return parts[0] if len(parts) == 1 else MultiPolygon(parts)
