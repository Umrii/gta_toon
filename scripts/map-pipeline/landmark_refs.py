"""Export measured references for the Blender landmark models: footprints, base level and LiDAR heights
in each model's own frame. Writes data/processed/landmark_refs.json (read by tools/blender).

Frame: origin at (x, z) in map metres, +X along `heading` in the x/z plane, +Y (Blender) to the left of
+X seen from above, Z = metres above the base level `y` (ODN).
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon

import build_runtime_map as B
import massing
from buildings import raster_sampler

ROOT = Path(__file__).resolve().parents[2]


def main() -> None:
    cfg = json.loads((ROOT / "data/configs/landmarks.json").read_text(encoding="utf-8"))["landmarks"]
    origin = json.loads((B.OSM_DIR / "manifest.json").read_text(encoding="utf-8"))["local_origin"]
    e0, n0 = origin["easting"], origin["northing"]
    dsm, dtm = raster_sampler(B.Raster(B.LIDAR_DIR / "dsm_1m.tif")), raster_sampler(B.Raster(B.LIDAR_DIR / "dtm_1m.tif"))
    src = {r["osm_key"]: r.geometry for _, r in B.read_layer("buildings").iterrows()} | {r["osm_key"]: r.geometry for _, r in B.read_layer("building_parts").iterrows()}
    hw = B.read_layer("highways")
    heroes = json.loads((ROOT / "public/maps/newcastle-core/landmarks.json").read_text(encoding="utf-8"))["heroes"]
    out = {}
    for name, c in cfg.items():
        geoms = [shapely.union_all(massing.polygons(src[k])) for k in c.get("osm", [])]
        ref: dict = {"name": name}
        if geoms:
            whole = shapely.union_all(geoms)
            main_poly = max(massing.polygons(geoms[0]), key=lambda p: p.area)
            if "facing_street" in c:  # +X runs along the facade nearest the street, street on the right (-Y)
                street = shapely.union_all([g for g, n in zip(hw.geometry, hw["name"]) if n == c["facing_street"]])
                ring = np.asarray(massing.polygons(whole)[0].exterior.coords)
                edges = [(LineString([a, b]), a, b) for a, b in zip(ring[:-1], ring[1:]) if math.dist(a, b) > c.get("min_facade_m", 10)]
                if "anchor" in c:  # a mapped point inside the building picks the facade and its centre line
                    at = Point(e0 + c["anchor"][0], n0 - c["anchor"][1])
                    line, a, b = min(edges, key=lambda e: e[0].distance(at))
                    mid = np.array(line.interpolate(line.project(at)).coords[0])
                else:
                    line, a, b = min(edges, key=lambda e: e[0].interpolate(0.5, normalized=True).distance(street))
                    mid = np.array(line.interpolate(0.5, normalized=True).coords[0])
                d = (b - a) / math.dist(a, b)
                if whole.contains(Point(mid + 1.0 * np.array([d[1], -d[0]]))):
                    d = -d  # keep the building on the left (+Y)
                ang, ox, oy = math.atan2(d[1], d[0]), *mid
                ref["facade_length_m"] = round(line.length, 2)
            else:
                rect = np.asarray(main_poly.minimum_rotated_rectangle.exterior.coords)
                s = [(math.dist(rect[i], rect[i + 1]), i) for i in range(2)]
                d = rect[max(s)[1] + 1] - rect[max(s)[1]]
                ang, (ox, oy) = math.atan2(d[1], d[0]), (main_poly.centroid.x, main_poly.centroid.y)
        elif "way_name" in c:
            g = shapely.line_merge(shapely.union_all([g for g, n, b in zip(hw.geometry, hw["name"], hw["bridge"]) if n and n in c["way_name"] and b]))
            line = max(getattr(g, "geoms", [g]), key=lambda q: q.length)
            p, q = np.array(line.coords[0]), np.array(line.coords[-1])
            ang, (ox, oy) = math.atan2(*(q - p)[::-1]), (p + q) / 2
            whole = line.buffer(12)
            ref["line"] = [[round(float(v), 2) for v in w] for w in ((np.asarray(line.coords) - (ox, oy)) @ np.array([[math.cos(ang), -math.sin(ang)], [math.sin(ang), math.cos(ang)]]))]
        else:
            h = heroes[c["hero"]]
            ox, oy, ang = e0 + h["x"], n0 - h["z"], -h.get("angle", 0.0)
            whole = Point(ox, oy).buffer(c.get("radius_m", 12))
            ref["hero"] = h
        ca, sa = math.cos(ang), math.sin(ang)
        R = np.array([[ca, -sa], [sa, ca]])
        base = c.get("base_y")
        gx = np.asarray(max(massing.polygons(whole), key=lambda p: p.area).exterior.coords)
        ground = dtm(gx[:, 0], gx[:, 1])
        base = float(np.percentile(ground, 20)) if base is None else base
        tolocal = lambda g: [[[round(float(v), 2) for v in p] for p in (np.asarray(r.coords)[:-1] - (ox, oy)) @ R] for q in massing.polygons(g) for r in [q.exterior, *q.interiors]]  # noqa: E731
        ref |= {"x": round(float(ox - e0), 2), "z": round(float(n0 - oy), 2), "y": round(base, 2), "heading": round(-ang, 5), "ground_min": round(float(ground.min() - base), 2),
                "ground_max": round(float(ground.max() - base), 2), "footprints": {k: tolocal(g) for k, g in zip(c.get("osm", []), geoms)}, "replaces": c.get("replaces", c.get("osm", []))}
        a, b, cc, d2 = shapely.affinity.rotate(shapely.affinity.translate(whole, -ox, -oy), -ang, origin=(0, 0), use_radians=True).bounds
        step = float(c.get("grid_m", 2))
        us, vs = np.arange(math.floor(a), cc + step, step), np.arange(math.floor(b), d2 + step, step)
        U, V = np.meshgrid(us, vs)
        E, N = ox + U * ca - V * sa, oy + U * sa + V * ca
        H = np.nanmedian(np.stack([dsm(E + i, N + j) for i in (-0.7, 0, 0.7) for j in (-0.7, 0, 0.7)]), axis=0) - base
        inside = shapely.contains_xy(whole, E, N)
        ref["grid"] = {"u0": float(us[0]), "v0": float(vs[0]), "step": step, "rows": [[round(float(h), 1) if i else None for h, i in zip(r, m)] for r, m in zip(H, inside)]}
        top = np.unravel_index(np.nanargmax(np.where(inside, H, -99)), H.shape)
        ref["lidar_max"] = {"u": float(us[top[1]]), "v": float(vs[top[0]]), "h": round(float(H[top]), 1)}
        out[name] = ref
        f = next(iter(ref["footprints"].values()), [[]])[0]
        print(name, {k: ref[k] for k in ("x", "z", "y", "heading", "ground_min", "ground_max", "lidar_max")}, "bounds", [round(float(v), 1) for v in (a, b, cc, d2)], len(f))
    (ROOT / "data/processed/landmark_refs.json").write_text(json.dumps(out), encoding="utf-8")


if __name__ == "__main__":
    main()
