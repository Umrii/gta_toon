"""Shared modelling kit for landmarks, street furniture and the character.

Two colouring schemes:
* `Kit` names materials `<Layer>_<hex>`: the game swaps each for a layer of its texture array, tinted
  with the hex colour, and merges the landmark into one draw call. UVs are in metres (sprites 0..1).
* `VertexKit` writes linear vertex colours into a single material.
"""
from __future__ import annotations

import math
from typing import Sequence

import bmesh
import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

from .mesh import MeshBuilder, Vec3, _newell


def linear(hex_colour: str) -> tuple[float, float, float]:
    c = [int(hex_colour[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)  # type: ignore[return-value]


def mat(layer: str, colour: str) -> str:
    return f'{layer}_{colour}'


class Shapes(MeshBuilder):
    """Primitives between arbitrary points, on top of MeshBuilder's façade helpers."""

    def beam(self, m: str, a: Vec3, b: Vec3, r: float, sides: int = 6, r1: float | None = None, caps: bool = False) -> None:
        a_, b_ = Vector(a), Vector(b)
        d = b_ - a_
        if d.length < 1e-4:
            return
        d.normalize()
        u = d.cross(Vector((0, 0, 1)) if abs(d.z) < 0.95 else Vector((1, 0, 0))).normalized()
        v = d.cross(u)
        r1 = r if r1 is None else r1
        off = math.pi / sides
        ring = [u * math.cos(off + 2 * math.pi * k / sides) + v * math.sin(off + 2 * math.pi * k / sides) for k in range(sides)]
        for k in range(sides):
            p, q = ring[k], ring[(k + 1) % sides]
            self.face(m, (a_ + p * r, a_ + q * r, b_ + q * r1, b_ + p * r1), tuple(p + q), smooth=sides > 5)
        if caps:
            self.face(m, [a_ + p * r for p in ring], tuple(-d))
            self.face(m, [b_ + p * r1 for p in ring], tuple(d))

    def tube(self, m: str, pts: Sequence[Vec3], r: float, sides: int = 8) -> None:
        for a, b in zip(pts[:-1], pts[1:]):
            self.beam(m, a, b, r, sides)

    def slab(self, m: str, poly: Sequence[tuple[float, float]], z0: float, z1: float, top: str | None = None, walls: bool = True, bottom: bool = False) -> None:
        """Vertical prism over a plan polygon (any winding, may be concave)."""
        p = ccw(poly)
        if walls:
            for (ax, ay), (bx, by) in zip(p, p[1:] + p[:1]):
                self.wall(m, (ax, ay), (bx, by), z0, z1)
        for z, o, mm in ((z1, 1, top or m), *(((z0, -1, m),) if bottom else ())):
            flat = [Vector((x, y, z)) for x, y in p]
            for t in tessellate_polygon([flat]):
                self.face(mm, [flat[i] for i in t], (0, 0, o))

    def wall(self, m: str, a, b, z0: float, z1: float, out: float = 0.0) -> None:
        """Vertical quad; outward is to the right of a->b. UVs run along the wall."""
        f = Frame(a, b)
        self.uvquad(m, [f(0, out, z0), f(f.length, out, z0), f(f.length, out, z1), f(0, out, z1)], [(0, z0), (f.length, z0), (f.length, z1), (0, z1)])

    def uvquad(self, m: str, pts: Sequence[Vec3], uvs: Sequence[tuple[float, float]], smooth: bool = False) -> None:
        """Quad or triangle with explicit UVs; winding must already face outward."""
        if _newell([Vector(p) for p in pts]).length < 1e-9:
            return
        bm = self._bm(m)
        try:
            f = bm.faces.new([bm.verts.new(p) for p in pts])
        except ValueError:
            return
        f.smooth = smooth
        layer = bm.loops.layers.uv.active
        for loop, uv in zip(f.loops, uvs):
            loop[layer].uv = uv
        self.faces += 1

    def ellipsoid(self, m: str, c: Vec3, r: Vec3, seg: int = 10, rings: int = 6, z_from: float = -1.0) -> None:
        a0 = math.asin(max(-1, z_from))
        ang = [a0 + (math.pi / 2 - a0) * i / rings for i in range(rings + 1)]
        P = lambda i, k: (c[0] + r[0] * math.cos(ang[i]) * math.cos(2 * math.pi * k / seg), c[1] + r[1] * math.cos(ang[i]) * math.sin(2 * math.pi * k / seg), c[2] + r[2] * math.sin(ang[i]))  # noqa: E731
        for i in range(rings):
            for k in range(seg):
                q = [P(i, k), P(i, k + 1), P(i + 1, k + 1), P(i + 1, k)]
                self.face(m, q, tuple(sum(p[j] for p in q) / 4 - c[j] for j in range(3)), smooth=True)

    def obox(self, m: str, centre: Vec3, size: Vec3, angle: float = 0.0) -> None:
        """Box rotated about z."""
        (cx, cy, cz), (sx, sy, sz) = centre, size
        ca, sa = math.cos(angle), math.sin(angle)
        P = lambda x, y, z: (cx + x * ca - y * sa, cy + x * sa + y * ca, cz + z)  # noqa: E731
        for ax in range(3):
            for s in (-1, 1):
                h = [sx / 2, sy / 2, sz / 2]
                o = [0.0, 0.0, 0.0]
                o[ax] = s
                i, j = [k for k in range(3) if k != ax]
                pts = []
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    v = [0.0, 0.0, 0.0]
                    v[ax], v[i], v[j] = s * h[ax], a * h[i], b * h[j]
                    pts.append(P(*v))
                self.face(m, pts, (o[0] * ca - o[1] * sa, o[0] * sa + o[1] * ca, o[2]))


class Frame:
    """Coordinates on a vertical wall: s along a->b, d outward (right of travel), z up."""

    def __init__(self, a, b):
        self.a, self.length = a, math.dist(a, b)
        self.t = ((b[0] - a[0]) / self.length, (b[1] - a[1]) / self.length)

    def __call__(self, s: float, d: float, z: float) -> Vec3:
        return (self.a[0] + self.t[0] * s + self.t[1] * d, self.a[1] + self.t[1] * s - self.t[0] * d, z)

    def out(self, s: float, d: float, z: float) -> Vec3:
        return (self.t[0] * s + self.t[1] * d, self.t[1] * s - self.t[0] * d, z)


class Kit(Shapes):
    def __init__(self) -> None:
        super().__init__({})

    def sprite(self, m: str, f: Frame, s0: float, s1: float, z0: float, z1: float, d: float) -> None:
        self.uvquad(m, [f(s0, d, z0), f(s1, d, z0), f(s1, d, z1), f(s0, d, z1)], [(0, 0), (1, 0), (1, 1), (0, 1)])

    def fbox(self, m: str, f: Frame, s0: float, s1: float, z0: float, z1: float, d0: float, d1: float) -> None:
        """Box standing on a wall frame."""
        if d0 > d1:
            d0, d1 = d1, d0
        P = f
        for pts, o in ((((s0, d1, z0), (s1, d1, z0), (s1, d1, z1), (s0, d1, z1)), (0, 1, 0)), (((s0, d0, z0), (s0, d1, z0), (s0, d1, z1), (s0, d0, z1)), (-1, 0, 0)),
                       (((s1, d0, z0), (s1, d1, z0), (s1, d1, z1), (s1, d0, z1)), (1, 0, 0)), (((s0, d0, z1), (s1, d0, z1), (s1, d1, z1), (s0, d1, z1)), (0, 0, 1)),
                       (((s0, d0, z0), (s1, d0, z0), (s1, d1, z0), (s0, d1, z0)), (0, 0, -1))):
            self.face(m, [P(*p) for p in pts], f.out(*o))

    def window(self, f: Frame, c: float, w: float, z0: float, z1: float, sprite: str, trim: str | None, hood: str | None = None) -> None:
        self.sprite(sprite, f, c - w / 2, c + w / 2, z0, z1, 0.03)
        if not trim:
            return
        self.fbox(trim, f, c - w / 2 - 0.18, c - w / 2, z0, z1 + 0.2, 0, 0.13)
        self.fbox(trim, f, c + w / 2, c + w / 2 + 0.18, z0, z1 + 0.2, 0, 0.13)
        self.fbox(trim, f, c - w / 2, c + w / 2, z1, z1 + 0.2, 0, 0.13)
        self.fbox(trim, f, c - w / 2 - 0.24, c + w / 2 + 0.24, z0 - 0.18, z0, 0, 0.24)
        if hood:
            self.fbox(trim, f, c - w / 2 - 0.3, c + w / 2 + 0.3, z1 + 0.36, z1 + 0.54, 0, 0.36)
            if hood == 'pediment':
                a, b, t = (c - w / 2 - 0.3, z1 + 0.54), (c + w / 2 + 0.3, z1 + 0.54), (c, z1 + 0.54 + w * 0.26)
                self.face(trim, [f(a[0], 0.34, a[1]), f(b[0], 0.34, b[1]), f(t[0], 0.34, t[1])], f.out(0, 1, 0))
                self.face(trim, [f(a[0], 0, a[1]), f(a[0], 0.34, a[1]), f(t[0], 0.34, t[1]), f(t[0], 0, t[1])], f.out(-1, 0, 1))
                self.face(trim, [f(b[0], 0, b[1]), f(b[0], 0.34, b[1]), f(t[0], 0.34, t[1]), f(t[0], 0, t[1])], f.out(1, 0, 1))

    def windows(self, f: Frame, rows: Sequence[tuple[float, float]], bay: float, w: float, sprite: str, trim: str | None, margin: float = 1.0, hood=None, skip=lambda s: False) -> None:
        n = int((f.length - 2 * margin) // bay)
        for k in range(n):
            s = f.length / 2 + (k - (n - 1) / 2) * bay
            if skip(s):
                continue
            for i, (z0, z1) in enumerate(rows):
                self.window(f, s, w, z0, z1, sprite, trim, hood if i == 0 else None)

    def band(self, m: str, poly, z0: float, z1: float, out: float) -> None:
        """Projecting course right round a polygon."""
        p = ccw(poly)
        n = len(p)
        ring = []
        for i in range(n):
            a, b, c = Vector(p[i - 1]), Vector(p[i]), Vector(p[(i + 1) % n])
            d0, d1 = (b - a).normalized(), (c - b).normalized()
            n0, n1 = Vector((d0.y, -d0.x)), Vector((d1.y, -d1.x))
            mm = n0 + n1
            mm = n0 if mm.length < 1e-6 else mm.normalized()
            ring.append(b + mm * out / max(0.4, mm.dot(n0)))
        for i in range(n):
            j = (i + 1) % n
            a, b, A, B = p[i], p[j], ring[i], ring[j]
            o = (B.y - A.y, A.x - B.x, 0)
            self.face(m, [(A.x, A.y, z0), (B.x, B.y, z0), (B.x, B.y, z1), (A.x, A.y, z1)], o)
            self.face(m, [(a[0], a[1], z1), (b[0], b[1], z1), (B.x, B.y, z1), (A.x, A.y, z1)], (0, 0, 1))
            self.face(m, [(a[0], a[1], z0), (b[0], b[1], z0), (B.x, B.y, z0), (A.x, A.y, z0)], (0, 0, -1))

    def arcade(self, m: str, f: Frame, z0: float, z1: float, arches: Sequence[tuple[float, float, float]], depth: float, seg: int = 10, soffit: str | None = None) -> None:
        """Wall `depth` thick (behind d = 0) pierced by round arches (centre, width, springing height)."""
        arches = sorted(arches)
        edges = [0.0] + [v for c, w, _ in arches for v in (c - w / 2, c + w / 2)] + [f.length]
        for face_d, o in ((0.0, 1), (-depth, -1)):
            for s0, s1 in zip(edges[0::2], edges[1::2]):
                self._panel(m, f, [(s0, z0), (s1, z0), (s1, z1), (s0, z1)], face_d, o)
            for c, w, sp in arches:
                pts = [(c - w / 2 * math.cos(math.pi * k / seg), sp + w / 2 * math.sin(math.pi * k / seg)) for k in range(seg + 1)]
                for (sa, za), (sb, zb) in zip(pts[:-1], pts[1:]):
                    self._panel(m, f, [(sa, za), (sb, zb), (sb, z1), (sa, z1)], face_d, o)
        for c, w, sp in arches:
            pts = [(c - w / 2, z0)] + [(c - w / 2 * math.cos(math.pi * k / seg), sp + w / 2 * math.sin(math.pi * k / seg)) for k in range(seg + 1)] + [(c + w / 2, z0)]
            for (sa, za), (sb, zb) in zip(pts[:-1], pts[1:]):
                self.face(soffit or m, [f(sa, 0, za), f(sb, 0, zb), f(sb, -depth, zb), f(sa, -depth, za)], f.out(c - (sa + sb) / 2, 0, sp - (za + zb) / 2))

    def _panel(self, m: str, f: Frame, pts, d: float, o: int) -> None:
        q = pts if o > 0 else pts[::-1]
        self.uvquad(m, [f(s, d, z) for s, z in q], q)

    def column(self, m: str, x: float, y: float, z0: float, z1: float, r: float, seg: int = 16, order: str = 'doric') -> None:
        """Classical column with base, entasis and capital."""
        h = z1 - z0
        cap = r * (2.3 if order == 'corinthian' else 1.0)
        self.obox(m, (x, y, z0 + r * 0.18), (r * 2.8, r * 2.8, r * 0.36))
        prof = [(r * 1.34, r * 0.36), (r * 1.34, r * 0.55), (r * 1.1, r * 0.66), (r * 1.18, r * 0.8), (r, r * 0.95), (r * 0.98, h * 0.4), (r * 0.86, h - cap - r * 0.12), (r * 0.96, h - cap)]
        if order == 'corinthian':
            prof += [(r * 0.9, h - cap + r * 0.1), (r * 1.18, h - cap * 0.62), (r * 0.98, h - cap * 0.6), (r * 1.3, h - cap * 0.28), (r * 1.05, h - cap * 0.26), (r * 1.5, h - r * 0.28)]
        else:
            prof += [(r * 0.9, h - cap * 0.85), (r * 1.3, h - r * 0.36)]
        self.lathe(m, x, y, z0, prof, seg, caps=False)
        self.obox(m, (x, y, z1 - r * 0.16), (r * 2.85, r * 2.85, r * 0.32))

    def text(self, m: str, f: Frame, s: float, z: float, body: str, size: float, d: float, depth: float = 0.08) -> None:
        """Raised lettering, centred on s, using Blender's bundled font."""
        cu = bpy.data.curves.new('text', 'FONT')
        cu.body, cu.size, cu.align_x, cu.extrude, cu.resolution_u = body, size, 'CENTER', depth / 2, 3
        ob = bpy.data.objects.new('text', cu)
        me = ob.to_mesh()
        for p in me.polygons:
            if p.area < 1e-5:
                continue
            pts = [me.vertices[i].co for i in p.vertices]
            self.face(m, [f(s + q.x, d + depth / 2 + q.z, z + q.y) for q in pts], f.out(p.normal.x, p.normal.z, p.normal.y))
        ob.to_mesh_clear()
        bpy.data.objects.remove(ob)
        bpy.data.curves.remove(cu)

    def materials(self) -> dict[str, bpy.types.Material]:
        out = {}
        for name in self.bms:
            layer, colour = name.rsplit('_', 1)
            m = bpy.data.materials.new(name)
            m.use_nodes = True
            m.use_backface_culling = True
            b = m.node_tree.nodes['Principled BSDF']
            glass = layer in {'Sash66', 'Sash22', 'Sash11', 'Casement', 'Curtain', 'ShopWindow', 'ChurchWindow'}
            glass = glass or layer == 'Glass'
            rgb = (0.03, 0.045, 0.06) if glass and layer != 'Glass' else linear(colour)
            b.inputs['Base Color'].default_value = (*rgb, 1)
            b.inputs['Roughness'].default_value = 0.15 if glass else 0.45 if layer == 'Metal' else 0.85
            b.inputs['Metallic'].default_value = {'Metal': 0.35, 'Glass': 0.6, 'Panel': 0.78}.get(layer, 0)
            m.diffuse_color = (*rgb, 1)
            out[name] = m
        return out


class VertexKit(Shapes):
    """Every colour in one mesh: material names are hex colours written as vertex colours."""

    def __init__(self) -> None:
        super().__init__({})
        self.cards: list[tuple[str, list[tuple[float, float, float]], tuple[float, float, float] | None]] = []

    def card(self, colour: str, corners, normal=None) -> None:
        """Textured quad (UV 0..1) for foliage; the game supplies the leaf texture. `normal` sets how it is lit."""
        self.cards.append((colour, [tuple(c) for c in corners], normal))

    def object(self, name: str, collection: bpy.types.Collection, material: bpy.types.Material, smooth_merge: bool = True) -> bpy.types.Object:
        me = bpy.data.meshes.new(name)
        verts, faces, colours, smooth = [], [], [], []
        for colour, bm in sorted(self.bms.items()):
            if smooth_merge:
                bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bm.verts.index_update()
            base = len(verts)
            verts += [tuple(v.co) for v in bm.verts]
            for f in bm.faces:
                faces.append([base + v.index for v in f.verts])
                smooth.append(f.smooth)
                colours += [(*linear(colour), 1.0)] * len(f.verts)
            bm.free()
        self.bms.clear()
        card0 = len(faces)
        for colour, quad, _ in self.cards:
            faces.append(list(range(len(verts), len(verts) + 4)))
            verts += quad
            smooth.append(True)
            colours += [(*linear(colour), 1.0)] * 4
        me.from_pydata(verts, [], faces)
        me.polygons.foreach_set('use_smooth', smooth)
        if self.cards:
            uv = me.uv_layers.new(name='UVMap')
            for p in me.polygons[:card0]:  # bark samples the solid middle of the leaf texture
                for li in p.loop_indices:
                    uv.data[li].uv = (0.5, 0.5)
            for p in me.polygons[card0:]:
                for li, c in zip(p.loop_indices, ((0, 0), (1, 0), (1, 1), (0, 1))):
                    uv.data[li].uv = c
            lit = [n for _, _, n in self.cards]
            self.cards.clear()
        attr = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        attr.data.foreach_set('color', [v for c in colours for v in c])
        me.color_attributes.active_color = attr
        me.materials.append(material)
        if card0 < len(faces) and any(lit):
            me.update()
            normals = [tuple(q.vector) for q in me.corner_normals]
            for p, n in zip(me.polygons[card0:], lit):
                for li in p.loop_indices if n else ():
                    normals[li] = n
            me.normals_split_custom_set(normals)
        ob = bpy.data.objects.new(name, me)
        collection.objects.link(ob)
        return ob


def vertex_material(name: str, roughness: float = 0.75) -> bpy.types.Material:
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = roughness
    a = nt.nodes.new('ShaderNodeVertexColor')
    a.layer_name = 'Color'
    nt.links.new(a.outputs['Color'], b.inputs['Base Color'])
    return m


def ccw(poly) -> list[tuple[float, float]]:
    p = [(float(x), float(y)) for x, y in poly]
    if len(p) > 1 and math.dist(p[0], p[-1]) < 1e-6:
        p.pop()
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:] + p[:1]))
    return p if area > 0 else p[::-1]


def rect(x0: float, x1: float, y0: float, y1: float) -> list[tuple[float, float]]:
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
