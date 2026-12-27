"""Geometry construction with bmesh, accumulated per material.

Conventions (Blender, Z-up, metres): X runs along the main façade (left to right seen from the
street), Y runs into the building (the street-facing façade is the plane y = 0 and faces -Y),
Z is height above pavement level. The glTF exporter converts to Y-up with -Y becoming +Z, so the
façade faces +Z in Three.js (south in TYNE CITY local coordinates); see docs/BLENDER_PIPELINE.md.

Every face is created with an explicit outward direction, so normals are correct by construction
(no recalc on open meshes). UVs are planar projections in metres divided by the material tile size,
which keeps texel density constant across the asset.
"""

from __future__ import annotations

import math
from typing import Iterable, Sequence

import bmesh
import bpy
from mathutils import Vector

Vec3 = tuple[float, float, float]


class MeshBuilder:
    def __init__(self, tiles: dict[str, float]):
        self.tiles = tiles
        self.bms: dict[str, bmesh.types.BMesh] = {}
        self.faces = 0

    # ------------------------------------------------------------------ core
    def _bm(self, mat: str) -> bmesh.types.BMesh:
        bm = self.bms.get(mat)
        if bm is None:
            bm = bmesh.new()
            bm.loops.layers.uv.new('UVMap')
            self.bms[mat] = bm
        return bm

    def face(self, mat: str, pts: Sequence[Vec3], outward: Vec3 | None = None, smooth: bool = False) -> None:
        """Polygon from points; reversed if needed so its normal points along `outward`."""
        vs: list[Vector] = []
        for p in pts:  # drop repeated points (e.g. a wedge tapering to an edge)
            v = Vector(p)
            if not vs or (v - vs[-1]).length > 1e-7:
                vs.append(v)
        if len(vs) > 1 and (vs[0] - vs[-1]).length <= 1e-7:
            vs.pop()
        if len(vs) < 3:
            return
        n = _newell(vs)
        if n.length < 1e-10:
            return  # degenerate
        if outward is not None and n.dot(Vector(outward)) < 0:
            vs.reverse()
            n = -n
        bm = self._bm(mat)
        verts = [bm.verts.new(v) for v in vs]
        try:
            f = bm.faces.new(verts)
        except ValueError:
            return
        f.smooth = smooth
        n.normalize()
        uv = bm.loops.layers.uv.active
        tile = self.tiles.get(mat, 1.0)
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x, co.y
            elif ax >= ay:
                u, v = co.y * (1 if n.x > 0 else -1), co.z
            else:
                u, v = co.x * (-1 if n.y > 0 else 1), co.z
            loop[uv].uv = (u / tile, v / tile)
        self.faces += 1

    def quad(self, mat: str, a: Vec3, b: Vec3, c: Vec3, d: Vec3, outward: Vec3, smooth: bool = False) -> None:
        self.face(mat, (a, b, c, d), outward, smooth)

    # ------------------------------------------------------------------ primitives
    def box(self, mat: str, x0: float, x1: float, y0: float, y1: float, z0: float, z1: float,
            skip: Iterable[str] = ()) -> None:
        """Axis-aligned box. `skip` may contain '-x', '+x', '-y', '+y', '-z', '+z'."""
        if x1 - x0 < 1e-5 or y1 - y0 < 1e-5 or z1 - z0 < 1e-5:
            return
        s = set(skip)
        if '-y' not in s:
            self.quad(mat, (x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (0, -1, 0))
        if '+y' not in s:
            self.quad(mat, (x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1), (0, 1, 0))
        if '-x' not in s:
            self.quad(mat, (x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1), (-1, 0, 0))
        if '+x' not in s:
            self.quad(mat, (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1), (1, 0, 0))
        if '-z' not in s:
            self.quad(mat, (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (0, 0, -1))
        if '+z' not in s:
            self.quad(mat, (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (0, 0, 1))

    def front_box(self, mat: str, x0: float, x1: float, z0: float, z1: float, out0: float, out1: float,
                  skip: Iterable[str] = ('+y',)) -> None:
        """Box projecting from the front façade: `out` is metres in front of y = 0 (toward -Y)."""
        self.box(mat, x0, x1, -out1, -out0, z0, z1, skip)

    def sweep(self, mat: str, path: Sequence[tuple[float, float]], profile: Sequence[tuple[float, float]],
              caps: bool = True, smooth: bool = False) -> None:
        """Sweep a moulding profile along a plan path with mitred corners.

        `path` is a polyline in plan (x, y). `profile` is a closed polygon of (out, z) points, where
        `out` is the offset to the right of the direction of travel (outward for a façade traversed
        left to right, i.e. toward -Y for a path along +X). Use for cornices, string courses,
        architraves and copings.
        """
        pts = [Vector((x, y)) for x, y in path]
        if len(pts) < 2:
            return
        rings: list[list[Vector]] = []
        for i, p in enumerate(pts):
            dirs = []
            if i > 0:
                dirs.append((p - pts[i - 1]).normalized())
            if i < len(pts) - 1:
                dirs.append((pts[i + 1] - p).normalized())
            normals = [Vector((d.y, -d.x)) for d in dirs]
            m = normals[0] if len(normals) == 1 else (normals[0] + normals[1])
            if m.length < 1e-8:
                m = normals[0]
            m.normalize()
            scale = 1.0 / max(0.2, m.dot(normals[0]))
            rings.append([Vector((p.x + m.x * o * scale, p.y + m.y * o * scale, z)) for o, z in profile])
        n = len(profile)
        # Profile winding decides which side of each strip is outside.
        area = sum(profile[k][0] * profile[(k + 1) % n][1] - profile[(k + 1) % n][0] * profile[k][1] for k in range(n))
        for i in range(len(rings) - 1):
            a, b = rings[i], rings[i + 1]
            travel = (pts[i + 1] - pts[i]).normalized()
            right = Vector((travel.y, -travel.x, 0))
            for k in range(n):
                k2 = (k + 1) % n
                # Outward normal of profile edge k->k2 in (out, z), mapped to 3D.
                e_out = profile[k2][0] - profile[k][0]
                e_z = profile[k2][1] - profile[k][1]
                nz, nout = (-e_out, e_z) if area > 0 else (e_out, -e_z)
                outward = right * nout + Vector((0, 0, nz))
                self.face(mat, (a[k], b[k], b[k2], a[k2]), tuple(outward), smooth)
        if caps:
            d0 = (pts[0] - pts[1]).normalized()
            d1 = (pts[-1] - pts[-2]).normalized()
            self.face(mat, [tuple(v) for v in rings[0]], (d0.x, d0.y, 0))
            self.face(mat, [tuple(v) for v in rings[-1]], (d1.x, d1.y, 0))

    def lathe(self, mat: str, cx: float, cy: float, z0: float, profile: Sequence[tuple[float, float]],
              segments: int = 12, caps: bool = True) -> None:
        """Surface of revolution (balusters, chimney pots). Profile is (radius, z) from bottom to top."""
        rings = []
        for r, z in profile:
            rings.append([(cx + r * math.cos(2 * math.pi * s / segments), cy + r * math.sin(2 * math.pi * s / segments), z0 + z)
                          for s in range(segments)])
        for i in range(len(rings) - 1):
            for s in range(segments):
                s2 = (s + 1) % segments
                a, b, c, d = rings[i][s], rings[i][s2], rings[i + 1][s2], rings[i + 1][s]
                mid = ((a[0] + c[0]) / 2 - cx, (a[1] + c[1]) / 2 - cy, 0)
                self.face(mat, (a, b, c, d), mid, smooth=True)
        if caps:
            self.face(mat, rings[0], (0, 0, -1))
            self.face(mat, rings[-1], (0, 0, 1))

    def front_wall(self, mat: str, x0: float, x1: float, z0: float, z1: float,
                   holes: Sequence[tuple[float, float, float, float]], y: float = 0.0, outward_y: float = -1.0) -> None:
        """Flat wall in the plane y = const with rectangular holes (x0, x1, z0, z1), merged into runs."""
        holes = [(max(a, x0), min(b, x1), max(c, z0), min(d, z1)) for a, b, c, d in holes]
        holes = [h for h in holes if h[1] - h[0] > 1e-4 and h[3] - h[2] > 1e-4]
        xs = _unique(sorted([x0, x1] + [v for h in holes for v in h[:2]]))
        zs = _unique(sorted([z0, z1] + [v for h in holes for v in h[2:]]))
        for j in range(len(zs) - 1):
            za, zb = zs[j], zs[j + 1]
            zm = (za + zb) / 2
            run = None
            for i in range(len(xs) - 1):
                xm = (xs[i] + xs[i + 1]) / 2
                solid = not any(h[0] < xm < h[1] and h[2] < zm < h[3] for h in holes)
                if solid and run is None:
                    run = xs[i]
                if run is not None and (not solid or i == len(xs) - 2):
                    end = xs[i + 1] if solid else xs[i]
                    self.quad(mat, (run, y, za), (end, y, za), (end, y, zb), (run, y, zb), (0, outward_y, 0))
                    run = None

    def reveals(self, mat: str, x0: float, x1: float, z0: float, z1: float, depth: float,
                y: float = 0.0, inward_y: float = 1.0, sill: bool = True) -> None:
        """Inner faces of an opening in a wall at y, recessed `depth` toward `inward_y`."""
        yb = y + inward_y * depth
        self.quad(mat, (x0, y, z0), (x0, yb, z0), (x0, yb, z1), (x0, y, z1), (1, 0, 0))
        self.quad(mat, (x1, y, z0), (x1, yb, z0), (x1, yb, z1), (x1, y, z1), (-1, 0, 0))
        self.quad(mat, (x0, y, z1), (x1, y, z1), (x1, yb, z1), (x0, yb, z1), (0, 0, -1))
        if sill:
            self.quad(mat, (x0, y, z0), (x1, y, z0), (x1, yb, z0), (x0, yb, z0), (0, 0, 1))

    def front_panel(self, mat: str, x0: float, x1: float, z0: float, z1: float, y: float, outward_y: float = -1.0) -> None:
        self.quad(mat, (x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1), (0, outward_y, 0))

    def frame(self, mat: str, x0: float, x1: float, z0: float, z1: float, section: Sequence[tuple[float, float]],
              bottom: bool = False) -> None:
        """Mitred moulded frame (architrave) around a front-façade opening.

        `section` is a closed polygon of (d, out): d = distance outward from the opening edge in the
        wall plane, out = projection in front of the wall (toward -Y). Edges lying on the wall (out = 0
        at both ends) are skipped. With bottom=False the jambs stop square at z0 with end caps (a sill
        sits below).
        """
        n = len(section)
        area = sum(section[k][0] * section[(k + 1) % n][1] - section[(k + 1) % n][0] * section[k][1] for k in range(n))

        def corner(cx: float, cz: float, sx: float, sz: float, d: float, o: float) -> Vec3:
            return (cx + sx * d, -o, cz + sz * d)

        # Sides: (start corner, end corner, outward in-plane direction (x, z), corner signs).
        sides = [
            ((x0, z0), (x0, z1), (-1, 0), (-1, -1 if bottom else 0), (-1, 1)),
            ((x0, z1), (x1, z1), (0, 1), (-1, 1), (1, 1)),
            ((x1, z1), (x1, z0), (1, 0), (1, 1), (1, -1 if bottom else 0)),
        ]
        if bottom:
            sides.append(((x1, z0), (x0, z0), (0, -1), (1, -1), (-1, -1)))
        for (sa, sb, out2d, ca, cb) in sides:
            for k in range(n):
                k2 = (k + 1) % n
                (d0, o0), (d1, o1) = section[k], section[k2]
                if abs(o0) < 1e-9 and abs(o1) < 1e-9:
                    continue  # against the wall
                ed, eo = d1 - d0, o1 - o0
                nd, no = (eo, -ed) if area > 0 else (-eo, ed)
                outward = (out2d[0] * nd, -no, out2d[1] * nd)
                p0 = corner(sa[0], sa[1], ca[0], ca[1], d0, o0)
                p1 = corner(sb[0], sb[1], cb[0], cb[1], d0, o0)
                p2 = corner(sb[0], sb[1], cb[0], cb[1], d1, o1)
                p3 = corner(sa[0], sa[1], ca[0], ca[1], d1, o1)
                self.face(mat, (p0, p1, p2, p3), outward)
        if not bottom:
            for cx, sx in ((x0, -1), (x1, 1)):
                pts = [(cx + sx * d, -o, z0) for d, o in section]
                self.face(mat, pts, (0, 0, -1))

    def wedge(self, mat: str, xc: float, z0: float, z1: float, w0: float, w1: float, out_back: float,
              out0: float, out1: float) -> None:
        """Tapered block in front of the façade (acanthus leaves, consoles): bottom w0 projecting to
        out0, top w1 projecting to out1, backed at out_back."""
        b = -out_back
        fl0, fr0 = (xc - w0 / 2, -out0, z0), (xc + w0 / 2, -out0, z0)
        fl1, fr1 = (xc - w1 / 2, -out1, z1), (xc + w1 / 2, -out1, z1)
        bl0, br0 = (xc - w0 / 2, b, z0), (xc + w0 / 2, b, z0)
        bl1, br1 = (xc - w1 / 2, b, z1), (xc + w1 / 2, b, z1)
        self.face(mat, (fl0, fr0, fr1, fl1), (0, -1, (out0 - out1) / max(1e-6, z1 - z0)))
        self.face(mat, (bl0, fl0, fl1, bl1), (-1, 0, 0))
        self.face(mat, (fr0, br0, br1, fr1), (1, 0, 0))
        self.face(mat, (fl1, fr1, br1, bl1), (0, 0, 1))
        self.face(mat, (fl0, bl0, br0, fr0), (0, 0, -1))

    def cylinder_y(self, mat: str, cx: float, cz: float, r: float, out0: float, out1: float, segments: int = 10) -> None:
        """Horizontal cylinder along Y in front of the façade (volutes, rolls), front cap only."""
        ring = [(cx + r * math.cos(2 * math.pi * s / segments), cz + r * math.sin(2 * math.pi * s / segments)) for s in range(segments)]
        for s in range(segments):
            (xa, za), (xb, zb) = ring[s], ring[(s + 1) % segments]
            mid = ((xa + xb) / 2 - cx, 0, (za + zb) / 2 - cz)
            self.face(mat, ((xa, -out0, za), (xb, -out0, zb), (xb, -out1, zb), (xa, -out1, za)), mid, smooth=True)
        self.face(mat, [(x, -out1, z) for x, z in ring], (0, -1, 0))

    def pediment(self, mat: str, x0: float, x1: float, z0: float, h: float, out0: float, out1: float) -> None:
        """Triangular pediment prism in front of the façade."""
        xm = (x0 + x1) / 2
        f = lambda x, z, o: (x, -o, z)  # noqa: E731
        self.face(mat, (f(x0, z0, out1), f(x1, z0, out1), f(xm, z0 + h, out1)), (0, -1, 0))
        half = (x1 - x0) / 2
        self.face(mat, (f(x0, z0, out0), f(x0, z0, out1), f(xm, z0 + h, out1), f(xm, z0 + h, out0)), (-h, 0, half))
        self.face(mat, (f(xm, z0 + h, out0), f(xm, z0 + h, out1), f(x1, z0, out1), f(x1, z0, out0)), (h, 0, half))
        self.face(mat, (f(x0, z0, out1), f(x0, z0, out0), f(x1, z0, out0), f(x1, z0, out1)), (0, 0, -1))

    # ------------------------------------------------------------------ output
    def to_objects(self, materials: dict[str, bpy.types.Material], collection: bpy.types.Collection,
                   prefix: str) -> list[bpy.types.Object]:
        """One object per material (one glTF primitive / Three.js draw call each)."""
        objs = []
        for name, bm in sorted(self.bms.items()):
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            mesh = bpy.data.meshes.new(f'{prefix}_{name}')
            bm.to_mesh(mesh)
            bm.free()
            mesh.materials.append(materials[name])
            obj = bpy.data.objects.new(f'{prefix}_{name}', mesh)
            collection.objects.link(obj)
            objs.append(obj)
        self.bms.clear()
        return objs


def _newell(vs: Sequence[Vector]) -> Vector:
    n = Vector((0.0, 0.0, 0.0))
    for i, a in enumerate(vs):
        b = vs[(i + 1) % len(vs)]
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n


def _unique(values: list[float]) -> list[float]:
    out: list[float] = []
    for v in values:
        if not out or v - out[-1] > 1e-5:
            out.append(v)
    return out
