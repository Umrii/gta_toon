"""Rigged, palette-coloured meshes for people, dogs and birds.

Every face carries a palette slot in its UV (u = (slot + 0.5) / 16), so the game can dress one mesh in many outfits.
Vertex colours hold a default outfit for the gallery and for Blender. All figures face +Y with their feet at z = 0.
"""
from __future__ import annotations

import math

import bpy
from mathutils import Euler, Vector

from tyne_bpy.kit import linear, vertex_material

SLOTS = 16


class Skin:
    """Collects weighted lofts and panels. `lod` 0 is full detail, 1 is mid, 2 is far."""

    def __init__(self, palette: list[str], lod: int = 0):
        self.palette, self.lod = palette, lod
        self.v, self.f, self.s, self.w = [], [], [], []

    def _segments(self, seg: int) -> int:
        return seg if self.lod == 0 else max(5, round(seg * 0.55)) if self.lod == 1 else max(4, round(seg * 0.34))

    def tube(self, rings, seg=12, caps=(True, True), axis=None, weight=None, detail=False):
        """rings: (centre, rx, ry, slot, {bone: weight}). Sections stand across the path, or across `axis` when given."""
        if detail and self.lod:
            return
        if self.lod == 2 and len(rings) > 4:
            rings = [r for i, r in enumerate(rings) if i in (0, len(rings) - 1) or i % 2 == 0]
        seg, base, n = self._segments(seg), len(self.v), len(rings)
        c = [Vector(r[0]) for r in rings]
        for i, (_, rx, ry, _, w) in enumerate(rings):
            t = Vector(axis) if axis else (c[min(n - 1, i + 1)] - c[max(0, i - 1)]).normalized()
            side = Vector((0, 1, 0)).cross(t) if abs(t.x) > 0.8 else Vector((1, 0, 0)) - t * t.x
            side.normalize()
            up = t.cross(side)
            for k in range(seg):
                a = 2 * math.pi * k / seg
                p = c[i] + side * (rx * math.cos(a)) + up * (ry * math.sin(a))
                self.v.append(tuple(p))
                self.w.append(weight(p, w) if weight else w)
        for i in range(n - 1):
            for k in range(seg):
                a, b = base + i * seg + k, base + i * seg + (k + 1) % seg
                self.f.append([a, b, b + seg, a + seg])
                self.s.append(rings[i][3])
        for on, i, flip in ((caps[0], 0, True), (caps[1], n - 1, False)):
            if on:
                q = [base + i * seg + k for k in range(seg)]
                self.f.append(q[::-1] if flip else q)
                self.s.append(rings[i][3])

    def panel(self, outline, thick: float, slot: int, weights, detail=False):
        """Thin plate over an outline of (x, y, z) points, seen from both sides."""
        if detail and self.lod:
            return
        base, n = len(self.v), len(outline)
        for dz in (thick / 2, -thick / 2):
            for p, w in zip(outline, weights):
                self.v.append((p[0], p[1], p[2] + dz))
                self.w.append(w)
        a, b = [base + i for i in range(n)], [base + n + i for i in range(n)]
        area = sum(outline[i][0] * outline[(i + 1) % n][1] - outline[(i + 1) % n][0] * outline[i][1] for i in range(n))
        if area < 0:
            a, b = a[::-1], b[::-1]
        self.f += [a, b[::-1]]
        self.s += [slot, slot]
        for i in range(n):
            j = (i + 1) % n
            self.f.append([a[j], a[i], b[i], b[j]])
            self.s.append(slot)

    def object(self, name: str, coll, rig, roughness: float = 0.82) -> bpy.types.Object:
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        attr = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        attr.data.foreach_set('color', [v for p, s in zip(me.polygons, self.s) for _ in p.vertices for v in (*linear(self.palette[s]), 1.0)])
        uv = me.uv_layers.new(name='palette')
        uv.data.foreach_set('uv', [v for p, s in zip(me.polygons, self.s) for _ in p.vertices for v in ((s + 0.5) / SLOTS, 0.5)])
        me.materials.append(bpy.data.materials.get('life') or vertex_material('life', roughness))
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        groups: dict[str, bpy.types.VertexGroup] = {}
        for i, w in enumerate(self.w):
            for bone, amount in w.items():
                if bone not in groups:
                    groups[bone] = ob.vertex_groups.new(name=bone)
                groups[bone].add([i], amount, 'REPLACE')
        ob.parent = rig
        ob.modifiers.new('rig', 'ARMATURE').object = rig
        return ob


def armature(name: str, bones: dict, coll) -> bpy.types.Object:
    """bones: name -> (head, tail, parent)."""
    arm = bpy.data.armatures.new(f'{name}_rig')
    rig = bpy.data.objects.new(name, arm)
    coll.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for b, (h, t, parent) in bones.items():
        e = arm.edit_bones.new(b)
        e.head, e.tail, e.roll = Vector(h), Vector(t), 0
        if parent:
            e.parent = arm.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


class Animator:
    """Procedural clips. Angles swing a bone about the figure's own axes: +x lifts a hanging limb forward."""

    def __init__(self, rig):
        self.rig = rig
        bpy.context.scene.render.fps = 30
        rig.animation_data_create()
        self.rest = {b.name: b.matrix_local.to_quaternion() for b in rig.data.bones}
        for b in rig.pose.bones:
            b.rotation_mode = 'QUATERNION'

    def clear(self) -> None:
        for b in self.rig.pose.bones:
            b.rotation_quaternion, b.location, b.scale = (1, 0, 0, 0), (0, 0, 0), (1, 1, 1)

    def pose(self, name: str, x: float = 0.0, y: float = 0.0, z: float = 0.0) -> None:
        r = self.rest[name]
        self.rig.pose.bones[name].rotation_quaternion = r.inverted() @ Euler((x, y, z)).to_quaternion() @ r

    def move(self, name: str, x: float = 0.0, y: float = 0.0, z: float = 0.0) -> None:
        self.rig.pose.bones[name].location = self.rest[name].inverted() @ Vector((x, y, z))

    def size(self, name: str, s: float) -> None:
        self.rig.pose.bones[name].scale = (s, s, s)

    def clip(self, name: str, frames: int, step: int, fn) -> None:
        """fn receives the phase, 0 to 2 pi."""
        act = bpy.data.actions.new(name)
        self.rig.animation_data.action = act
        for f in range(0, frames + 1, step):
            self.clear()
            fn(2 * math.pi * f / frames)
            for b in self.rig.pose.bones:
                for path in ('rotation_quaternion', 'location', 'scale'):
                    b.keyframe_insert(path, frame=f)
        track = self.rig.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, act)
        self.rig.animation_data.action = None
        self.clear()
