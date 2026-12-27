"""Original player character: an adult in an olive field jacket, dark jeans and a canvas rucksack, rigged with idle, walk and run.

Modelled facing -Y in Blender (+Z in glTF is behind the camera's usual view), so the game's heading 0
looks north (-Z) after the 180 degree turn applied here: the figure is authored facing +Y.
"""
from __future__ import annotations

import math

import bpy
from mathutils import Euler, Vector

from tyne_bpy.kit import linear, vertex_material

SKIN, HAIR, JACKET, LINING, JEANS, SHOE, SOLE, SHIRT = 'c98f6b', '33241b', '6d6a4a', '4c4a35', '2f3d50', '4a3626', 'cfc9bb', 'd9d5c9'
BAG, STRAP, LEATHER = '3f5058', '2a353a', '7a5233'
# name: (head, tail, parent)
BONES = {
    'hips': ((0, 0, 0.95), (0, 0, 1.08), None), 'spine': ((0, 0, 1.08), (0, 0, 1.28), 'hips'), 'chest': ((0, 0, 1.28), (0, 0, 1.50), 'spine'),
    'head': ((0, 0, 1.52), (0, 0, 1.78), 'chest'),
}
for side, s in (('L', -1), ('R', 1)):
    BONES |= {
        f'thigh.{side}': ((s * 0.095, 0, 0.93), (s * 0.1, 0.01, 0.50), 'hips'), f'shin.{side}': ((s * 0.1, 0.01, 0.50), (s * 0.1, -0.02, 0.09), f'thigh.{side}'),
        f'foot.{side}': ((s * 0.1, -0.02, 0.09), (s * 0.1, 0.14, 0.03), f'shin.{side}'),
        f'arm.{side}': ((s * 0.2, 0, 1.43), (s * 0.245, 0, 1.16), 'chest'), f'fore.{side}': ((s * 0.245, 0, 1.16), (s * 0.265, 0.03, 0.91), f'arm.{side}'),
    }


class Skin:
    def __init__(self):
        self.v, self.f, self.c, self.w = [], [], [], []

    def loft(self, rings, seg=12, cap0=True, cap1=True):
        """rings: (centre, rx, ry, colour, {bone: weight}); elliptical sections joined in order."""
        base = len(self.v)
        for c, rx, ry, _, w in rings:
            for k in range(seg):
                a = 2 * math.pi * k / seg
                self.v.append((c[0] + rx * math.cos(a), c[1] + ry * math.sin(a), c[2]))
                self.w.append(w)
        up = rings[-1][0][2] > rings[0][0][2]
        for i in range(len(rings) - 1):
            for k in range(seg):
                a, b = base + i * seg + k, base + i * seg + (k + 1) % seg
                q = [a, b, b + seg, a + seg]
                self.f.append(q if up else q[::-1])
                self.c.append(rings[i][3])
        for on, i, flip in ((cap0, 0, up), (cap1, len(rings) - 1, not up)):
            if on:
                q = [base + i * seg + k for k in range(seg)]
                self.f.append(q[::-1] if flip else q)
                self.c.append(rings[i][3])


def build() -> tuple[bpy.types.Object, bpy.types.Object]:
    s = Skin()
    H, SP, CH, HD = ({b: 1.0} for b in ('hips', 'spine', 'chest', 'head'))
    # Torso: jeans waistband, jacket hem, chest, shoulders, collar.
    s.loft([((0, 0, 0.88), 0.15, 0.105, JEANS, H), ((0, 0, 0.94), 0.168, 0.118, JEANS, H), ((0, 0, 0.955), 0.182, 0.13, LINING, H), ((0, 0, 0.99), 0.184, 0.132, JACKET, H),
            ((0, 0, 1.08), 0.172, 0.124, JACKET, {'hips': 0.5, 'spine': 0.5}), ((0, 0.005, 1.2), 0.178, 0.126, JACKET, SP), ((0, 0.01, 1.32), 0.196, 0.134, JACKET, {'spine': 0.3, 'chest': 0.7}),
            ((0, 0.005, 1.41), 0.2, 0.126, JACKET, CH), ((0, 0, 1.465), 0.165, 0.105, JACKET, CH), ((0, 0, 1.5), 0.1, 0.085, LINING, CH), ((0, 0, 1.535), 0.078, 0.078, LINING, CH)], 16)
    s.loft([((0, 0, 1.49), 0.052, 0.056, SKIN, CH), ((0, 0.005, 1.56), 0.05, 0.055, SKIN, HD)], 10, False, False)
    # Head, jaw to crown, with hair as a slightly larger shell at the back and top.
    s.loft([((0, 0.034, 1.54), 0.026, 0.034, SKIN, HD), ((0, 0.03, 1.555), 0.044, 0.056, SKIN, HD), ((0, 0.02, 1.585), 0.058, 0.074, SKIN, HD), ((0, 0.012, 1.62), 0.066, 0.086, SKIN, HD), ((0, 0.005, 1.665), 0.073, 0.093, SKIN, HD),
            ((0, 0, 1.71), 0.075, 0.092, SKIN, HD), ((0, -0.002, 1.75), 0.063, 0.078, SKIN, HD), ((0, -0.005, 1.775), 0.03, 0.04, SKIN, HD)], 14)
    s.loft([((0, -0.045, 1.585), 0.062, 0.05, HAIR, HD), ((0, -0.03, 1.64), 0.082, 0.078, HAIR, HD), ((0, -0.018, 1.7), 0.085, 0.092, HAIR, HD), ((0, -0.004, 1.745), 0.08, 0.098, HAIR, HD),
            ((0, 0.0, 1.785), 0.058, 0.074, HAIR, HD), ((0, -0.004, 1.8), 0.02, 0.028, HAIR, HD)], 14)
    s.loft([((0, 0.1, 1.622), 0.012, 0.014, SKIN, HD), ((0, 0.094, 1.665), 0.008, 0.01, SKIN, HD)], 6)  # nose
    s.loft([((0, 0.098, 1.588), 0.022, 0.006, 'a8705a', HD), ((0, 0.1, 1.594), 0.022, 0.006, 'a8705a', HD)], 6)  # mouth
    for x in (-1, 1):  # ears and brows
        s.loft([((x * 0.074, -0.004, 1.628), 0.008, 0.014, SKIN, HD), ((x * 0.079, -0.008, 1.655), 0.01, 0.02, SKIN, HD), ((x * 0.076, -0.01, 1.68), 0.008, 0.014, SKIN, HD)], 6)
        s.loft([((x * 0.029, 0.088, 1.69), 0.018, 0.007, HAIR, HD), ((x * 0.029, 0.087, 1.696), 0.017, 0.006, HAIR, HD)], 6)
    for x in (-0.028, 0.028):
        s.loft([((x, 0.087, 1.668), 0.011, 0.006, '1c1512', HD), ((x, 0.087, 1.68), 0.011, 0.006, '1c1512', HD)], 6)
    # Zip, chest pockets and hem pockets.
    s.loft([((0, 0.128, 0.99), 0.007, 0.008, LINING, SP), ((0, 0.128, 1.15), 0.007, 0.008, LINING, SP), ((0, 0.14, 1.31), 0.007, 0.008, LINING, CH)], 6)
    for x in (-1, 1):
        s.loft([((x * 0.09, 0.118, 1.27), 0.036, 0.016, LINING, CH), ((x * 0.09, 0.119, 1.335), 0.036, 0.014, LINING, CH)], 8)
        s.loft([((x * 0.105, 0.098, 1.02), 0.046, 0.02, LINING, {'hips': 0.7, 'spine': 0.3}), ((x * 0.105, 0.096, 1.1), 0.046, 0.018, LINING, {'hips': 0.4, 'spine': 0.6})], 8)
        # Rucksack straps over the shoulders.
        s.loft([((x * 0.105, 0.108, 1.2), 0.018, 0.012, STRAP, SP), ((x * 0.108, 0.13, 1.32), 0.019, 0.012, STRAP, CH), ((x * 0.105, 0.108, 1.43), 0.02, 0.014, STRAP, CH), ((x * 0.1, 0.03, 1.482), 0.02, 0.03, STRAP, CH), ((x * 0.095, -0.09, 1.45), 0.02, 0.018, STRAP, CH)], 8)
    s.loft([((0, -0.175, 1.03), 0.125, 0.058, BAG, SP), ((0, -0.182, 1.06), 0.142, 0.072, BAG, SP), ((0, -0.188, 1.2), 0.146, 0.078, BAG, {'spine': 0.5, 'chest': 0.5}), ((0, -0.18, 1.36), 0.135, 0.068, BAG, CH), ((0, -0.165, 1.42), 0.105, 0.05, BAG, CH), ((0, -0.158, 1.44), 0.05, 0.03, BAG, CH)], 14)
    s.loft([((0, -0.262, 1.07), 0.09, 0.022, STRAP, SP), ((0, -0.268, 1.1), 0.1, 0.028, STRAP, SP), ((0, -0.268, 1.2), 0.1, 0.026, STRAP, {'spine': 0.5, 'chest': 0.5}), ((0, -0.258, 1.225), 0.09, 0.016, STRAP, CH)], 10)
    s.loft([((0, -0.292, 1.13), 0.014, 0.006, LEATHER, SP), ((0, -0.262, 1.3), 0.014, 0.008, LEATHER, CH), ((0, -0.2, 1.425), 0.014, 0.02, LEATHER, CH)], 6)
    s.loft([((0, 0.127, 1.3), 0.03, 0.01, SHIRT, CH), ((0, 0.12, 1.44), 0.05, 0.014, SHIRT, CH)], 8)   # shirt at the open collar
    for side, q in (('L', -1), ('R', 1)):
        T, S, F, A, E = (f'{n}.{side}' for n in ('thigh', 'shin', 'foot', 'arm', 'fore'))
        x = q * 0.095
        s.loft([((q * 0.08, 0, 0.93), 0.088, 0.108, JEANS, {'hips': 0.6, T: 0.4}), ((x, 0, 0.84), 0.09, 0.102, JEANS, {'hips': 0.15, T: 0.85}), ((x, 0.006, 0.68), 0.077, 0.085, JEANS, {T: 1}),
                ((q * 0.1, 0.01, 0.54), 0.062, 0.068, JEANS, {T: 0.8, S: 0.2}), ((q * 0.1, 0.01, 0.48), 0.06, 0.066, JEANS, {T: 0.25, S: 0.75}), ((q * 0.1, -0.008, 0.34), 0.057, 0.063, JEANS, {S: 1}),
                ((q * 0.1, -0.018, 0.13), 0.052, 0.057, JEANS, {S: 1}), ((q * 0.1, -0.02, 0.09), 0.056, 0.06, JEANS, {S: 1})], 12)
        s.loft([((q * 0.1, 0.035, 0.0), 0.05, 0.135, SOLE, {F: 1}), ((q * 0.1, 0.035, 0.025), 0.051, 0.137, SHOE, {F: 1}), ((q * 0.1, 0.03, 0.06), 0.047, 0.122, SHOE, {F: 1}),
                ((q * 0.1, -0.012, 0.1), 0.043, 0.066, SHOE, {F: 0.7, S: 0.3}), ((q * 0.1, -0.02, 0.13), 0.036, 0.044, SHOE, {S: 1})], 12)
        s.loft([((q * 0.155, 0, 1.465), 0.045, 0.058, JACKET, {'chest': 0.6, A: 0.4}), ((q * 0.19, 0, 1.44), 0.055, 0.062, JACKET, {'chest': 0.3, A: 0.7}), ((q * 0.213, 0, 1.36), 0.051, 0.057, JACKET, {A: 1}),
                ((q * 0.238, 0, 1.22), 0.046, 0.052, JACKET, {A: 0.85, E: 0.15}), ((q * 0.246, 0.002, 1.15), 0.044, 0.05, JACKET, {A: 0.3, E: 0.7}), ((q * 0.258, 0.016, 1.02), 0.04, 0.045, JACKET, {E: 1}),
                ((q * 0.264, 0.027, 0.93), 0.038, 0.042, LINING, {E: 1}), ((q * 0.264, 0.028, 0.915), 0.034, 0.038, LINING, {E: 1})], 10)
        s.loft([((q * 0.265, 0.03, 0.925), 0.022, 0.028, SKIN, {E: 1}), ((q * 0.266, 0.034, 0.87), 0.022, 0.042, SKIN, {E: 1}), ((q * 0.264, 0.04, 0.81), 0.018, 0.036, SKIN, {E: 1}), ((q * 0.262, 0.044, 0.77), 0.01, 0.022, SKIN, {E: 1})], 8)

    me = bpy.data.meshes.new('character')
    me.from_pydata(s.v, [], s.f)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    attr = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
    attr.data.foreach_set('color', [v for p, c in zip(me.polygons, s.c) for _ in p.vertices for v in (*linear(c), 1.0)])
    me.materials.append(vertex_material('character', 0.82))
    ob = bpy.data.objects.new('character_mesh', me)
    coll = bpy.data.collections['ASSET']
    coll.objects.link(ob)

    arm = bpy.data.armatures.new('character_rig')
    rig = bpy.data.objects.new('character', arm)
    coll.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name, (h, t, parent) in BONES.items():
        b = arm.edit_bones.new(name)
        b.head, b.tail = Vector(h), Vector(t)
        b.roll = 0
        if parent:
            b.parent = arm.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for i, w in enumerate(s.w):
        for bone, amount in w.items():
            (ob.vertex_groups.get(bone) or ob.vertex_groups.new(name=bone)).add([i], amount, 'REPLACE')
    ob.parent = rig
    ob.modifiers.new('rig', 'ARMATURE').object = rig
    return rig, ob


def animate(rig: bpy.types.Object) -> None:
    """Procedural clips. Angles are swings about the world X axis; positive moves a limb forward (+Y)."""
    scene = bpy.context.scene
    scene.render.fps = 30
    rig.animation_data_create()
    rest = {b.name: b.matrix_local.to_quaternion() for b in rig.data.bones}

    def pose(name: str, x: float = 0.0, y: float = 0.0, z: float = 0.0) -> None:
        q = Euler((x, y, z)).to_quaternion()
        r = rest[name]
        rig.pose.bones[name].rotation_quaternion = r.inverted() @ q @ r  # world-axis swing in bone space

    def key(frame: int) -> None:
        for b in rig.pose.bones:
            b.keyframe_insert('rotation_quaternion', frame=frame)
        rig.pose.bones['hips'].keyframe_insert('location', frame=frame)

    def gait(phase: float, stride: float, knee: float, arm: float, elbow: float, lean: float, bob: float) -> None:
        for side, off in (('L', 0.0), ('R', math.pi)):
            p = phase + off
            hip = stride * math.sin(p) + stride * 0.12
            # Knee folds while the leg swings forward (cos p > 0) and gives a little at contact.
            fold = knee * max(0.0, math.sin(p + math.pi / 2 + 0.35)) ** 1.5 + 0.1
            pose(f'thigh.{side}', hip)
            pose(f'shin.{side}', -fold)
            pose(f'foot.{side}', -hip * 0.35 + fold * 0.3 - 0.12 * max(0.0, -math.sin(p)))
            pose(f'arm.{side}', -arm * math.sin(p), 0.04 if side == 'L' else -0.04)
            pose(f'fore.{side}', elbow + 0.18 * arm * max(0.0, -math.sin(p)))
        pose('hips', -lean * 0.4, 0, 0.09 * math.sin(phase))
        pose('spine', -lean * 0.4, 0, -0.08 * math.sin(phase))
        pose('chest', -lean * 0.2, 0, -0.08 * math.sin(phase))
        pose('head', lean * 0.7, 0, 0.06 * math.sin(phase))
        rig.pose.bones['hips'].location = (0, bob * math.cos(2 * phase) - bob, 0)  # bone Y is up

    for b in rig.pose.bones:
        b.rotation_mode = 'QUATERNION'

    def clip(name: str, frames: int, step: int, fn) -> None:
        act = bpy.data.actions.new(name)
        rig.animation_data.action = act
        for f in range(0, frames + 1, step):
            fn(2 * math.pi * f / frames)
            key(f)
        track = rig.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, act)
        rig.animation_data.action = None

    def idle(p: float) -> None:
        gait(0.0, 0.0, 0.0, 0.0, 0.16, 0.0, 0.0)
        for side, q in (('L', -1), ('R', 1)):
            pose(f'thigh.{side}', 0.02, q * -0.03)
            pose(f'shin.{side}', -0.04)
            pose(f'foot.{side}', 0.02)
            pose(f'arm.{side}', 0.02 * math.sin(p), q * -0.05)
        pose('chest', 0.012 * math.sin(p))
        pose('head', -0.01 * math.sin(p), 0, 0.05 * math.sin(p))
    clip('idle', 96, 12, idle)
    # Stride matches the speeds in src/game/Character.ts: leg 0.93 m, two steps per cycle.
    clip('walk', 32, 2, lambda p: gait(p, 0.42, 0.75, 0.38, 0.22, 0.05, 0.012))
    clip('run', 20, 1, lambda p: gait(p, 0.78, 1.55, 0.75, 1.35, 0.24, 0.028))
