"""Dogs and birds for the ambient life system: original models, each family on one shared rig, facing +Y.

Dogs are authored at Labrador size and scaled in the game (terrier 0.62, spaniel 0.76). Birds are authored at
herring-gull size; the pigeon is scaled to 0.58. A bird has folded wings and spread wings; clips show one or the other.
"""
from __future__ import annotations

import math

import bpy

from tyne_bpy.rigged import Animator, Skin, armature

# --- dogs ------------------------------------------------------------------------------------------------------------
COAT, COAT2, NOSE, HARNESS, PATCH, EYE = range(6)
DOG_COLOURS = ['c8a874', 'd9c29a', '1b1614', '9c2f2a', 'b08a58', '2a1b10'] + ['888888'] * 10
DOG_BONES = {
    'body': ((0, -0.1, 0.5), (0, 0.08, 0.5), None), 'chest': ((0, 0.08, 0.5), (0, 0.24, 0.53), 'body'),
    'neck': ((0, 0.24, 0.55), (0, 0.36, 0.68), 'chest'), 'head': ((0, 0.36, 0.68), (0, 0.58, 0.66), 'neck'),
    'tail': ((0, -0.36, 0.55), (0, -0.5, 0.52), 'body'), 'tail2': ((0, -0.5, 0.52), (0, -0.66, 0.5), 'tail'),
}
for _s, _q in (('L', -1), ('R', 1)):
    DOG_BONES |= {
        f'ear.{_s}': ((_q * 0.06, 0.38, 0.75), (_q * 0.09, 0.38, 0.66), 'head'),
        f'fore.{_s}': ((_q * 0.085, 0.2, 0.44), (_q * 0.085, 0.185, 0.24), 'chest'), f'paw.{_s}': ((_q * 0.085, 0.185, 0.24), (_q * 0.085, 0.2, 0.03), f'fore.{_s}'),
        f'thigh.{_s}': ((_q * 0.085, -0.28, 0.46), (_q * 0.085, -0.24, 0.26), 'body'), f'hock.{_s}': ((_q * 0.085, -0.24, 0.26), (_q * 0.085, -0.32, 0.03), f'thigh.{_s}'),
    }
# bulk: body depth and width; leg thickness; muzzle length; head size
DOGS = {
    'labrador': dict(bulk=1.0, leg=1.0, muzzle=1.0, head=1.0, ears='drop', tail='otter'),
    'terrier': dict(bulk=1.12, leg=1.22, muzzle=0.8, head=1.22, ears='prick', tail='up', shaggy=True),
    'spaniel': dict(bulk=1.06, leg=1.12, muzzle=0.88, head=1.1, ears='long', tail='feather', feather=True),
}


def dog(name: str, lod: int) -> Skin:
    o = DOGS[name]
    s, k, lg, m, h = Skin(DOG_COLOURS, lod), o['bulk'], o['leg'], o['muzzle'], o['head']
    B, C, N, HD = ({b: 1.0} for b in ('body', 'chest', 'neck', 'head'))
    s.tube([((0, -0.385, 0.5), 0.03, 0.04, COAT, B), ((0, -0.36, 0.495), 0.08 * k, 0.09 * k, COAT, B), ((0, -0.27, 0.49), 0.105 * k, 0.115 * k, COAT, B), ((0, -0.13, 0.492), 0.1 * k, 0.108 * k, COAT, B),
            ((0, 0.02, 0.485), 0.112 * k, 0.13 * k, COAT, {'body': 0.5, 'chest': 0.5}), ((0, 0.15, 0.485), 0.118 * k, 0.142 * k, COAT, C), ((0, 0.25, 0.505), 0.1 * k, 0.122 * k, COAT, C), ((0, 0.31, 0.54), 0.06 * k, 0.075 * k, COAT, C)], 14)
    if o.get('feather') or o.get('shaggy'):  # hair hanging below chest and belly
        s.tube([((0, -0.22, 0.41), 0.05, 0.03, COAT2, B), ((0, 0.0, 0.375), 0.07, 0.055, COAT2, C), ((0, 0.18, 0.36), 0.075, 0.06, COAT2, C), ((0, 0.28, 0.44), 0.05, 0.06, COAT2, C)], 10)
    s.tube([((0, 0.2, 0.55), 0.09 * k, 0.1 * k, COAT, C), ((0, 0.28, 0.615), 0.074 * k, 0.08 * k, COAT, {'chest': 0.3, 'neck': 0.7}), ((0, 0.36, 0.69), 0.064 * h, 0.066 * h, COAT, N)], 12)
    s.tube([((0, 0.325, 0.7), 0.03, 0.035, COAT, HD), ((0, 0.345, 0.706), 0.064 * h, 0.062 * h, COAT, HD), ((0, 0.4, 0.712), 0.074 * h, 0.069 * h, COAT, HD), ((0, 0.45, 0.7), 0.064 * h, 0.058 * h, COAT, HD), ((0, 0.478, 0.684), 0.044 * h, 0.042 * h, COAT2, HD),
            ((0, 0.48 + 0.055 * m, 0.674), 0.036 * h, 0.036 * h, COAT2, HD), ((0, 0.48 + 0.1 * m, 0.668), 0.03 * h, 0.03 * h, COAT2, HD), ((0, 0.48 + 0.115 * m, 0.668), 0.015, 0.016, COAT2, HD)], 12)
    s.tube([((0, 0.48 + 0.095 * m, 0.69), 0.014, 0.011, NOSE, HD), ((0, 0.48 + 0.125 * m, 0.685), 0.015, 0.012, NOSE, HD)], 8)
    if o.get('shaggy'):
        s.tube([((0, 0.47, 0.645), 0.036, 0.03, COAT2, HD), ((0, 0.55, 0.632), 0.04, 0.03, COAT2, HD), ((0, 0.575, 0.65), 0.026, 0.022, COAT2, HD)], 8)
    for side, q in (('L', -1), ('R', 1)):
        E, F, P, T, K = ({f'{b}.{side}': 1.0} for b in ('ear', 'fore', 'paw', 'thigh', 'hock'))
        s.tube([((q * 0.033 * h, 0.452, 0.722), 0.009, 0.01, EYE, HD), ((q * 0.036 * h, 0.468, 0.719), 0.008, 0.009, EYE, HD)], 6, detail=True)
        if o['ears'] == 'prick':
            s.tube([((q * 0.045 * h, 0.37, 0.755), 0.03, 0.014, PATCH, E), ((q * 0.055 * h, 0.372, 0.8), 0.02, 0.01, PATCH, E), ((q * 0.06 * h, 0.375, 0.835), 0.004, 0.004, PATCH, E)], 6, axis=(0, 0, 1))
        else:
            long = 0.055 if o['ears'] == 'long' else 0.0
            s.tube([((q * 0.052 * h, 0.375, 0.76), 0.01, 0.026, PATCH, {f'ear.{side}': 0.5, 'head': 0.5}), ((q * 0.082 * h, 0.385, 0.715), 0.011, 0.037 + long * 0.2, PATCH, E), ((q * 0.09 * h, 0.392, 0.665 - long * 0.6), 0.011, 0.034 + long * 0.3, PATCH, E), ((q * 0.084 * h, 0.4, 0.632 - long), 0.006, 0.014, PATCH, E)], 8, axis=(0, 0, 1))
        s.tube([((q * 0.08, 0.195, 0.52), 0.045 * k, 0.07, COAT, C), ((q * 0.088, 0.2, 0.42), 0.046 * lg, 0.058 * lg, COAT, F), ((q * 0.086, 0.186, 0.25), 0.03 * lg, 0.034 * lg, COAT, {f'fore.{side}': 0.5, f'paw.{side}': 0.5}),
                ((q * 0.085, 0.193, 0.12), 0.024 * lg, 0.027 * lg, COAT, P), ((q * 0.085, 0.2, 0.05), 0.026 * lg, 0.03 * lg, COAT2, P)], 8, axis=(0, 0, 1))
        s.tube([((q * 0.085, 0.212, 0.0), 0.03 * lg, 0.046 * lg, COAT2, P), ((q * 0.085, 0.214, 0.03), 0.031 * lg, 0.044 * lg, COAT2, P), ((q * 0.085, 0.2, 0.055), 0.022, 0.026, COAT2, P)], 8, axis=(0, 0, 1))
        s.tube([((q * 0.075, -0.27, 0.53), 0.05 * k, 0.08 * k, COAT, B), ((q * 0.088, -0.265, 0.42), 0.053 * k, 0.082 * k, COAT, T), ((q * 0.088, -0.245, 0.28), 0.036 * lg, 0.048 * lg, COAT, {f'thigh.{side}': 0.6, f'hock.{side}': 0.4}),
                ((q * 0.086, -0.29, 0.16), 0.023 * lg, 0.028 * lg, COAT, K), ((q * 0.085, -0.318, 0.06), 0.025 * lg, 0.028 * lg, COAT2, K)], 8, axis=(0, 0, 1))
        s.tube([((q * 0.085, -0.302, 0.0), 0.029 * lg, 0.046 * lg, COAT2, K), ((q * 0.085, -0.3, 0.03), 0.03 * lg, 0.044 * lg, COAT2, K), ((q * 0.085, -0.315, 0.055), 0.022, 0.026, COAT2, K)], 8, axis=(0, 0, 1))
    T1, T2 = {'tail': 1.0}, {'tail2': 1.0}
    if o['tail'] == 'up':
        s.tube([((0, -0.35, 0.55), 0.034, 0.034, COAT, B), ((0, -0.4, 0.62), 0.03, 0.03, COAT, T1), ((0, -0.41, 0.7), 0.024, 0.024, PATCH, T1), ((0, -0.395, 0.75), 0.008, 0.008, PATCH, T1)], 7)
    else:
        f = 1.5 if o['tail'] == 'feather' else 1.0
        s.tube([((0, -0.35, 0.545), 0.036, 0.036, COAT, B), ((0, -0.44, 0.535), 0.028, 0.03 * f, COAT, T1), ((0, -0.55, 0.51), 0.022, 0.03 * f, COAT, {'tail': 0.3, 'tail2': 0.7}), ((0, -0.64, 0.5), 0.015, 0.02 * f, COAT2, T2), ((0, -0.69, 0.5), 0.004, 0.005, COAT2, T2)], 8)
    # harness: a band round the chest, a breast strap and a back plate where the lead clips on
    s.tube([((0, 0.055, 0.487), 0.123 * k, 0.142 * k, HARNESS, C), ((0, 0.09, 0.487), 0.125 * k, 0.146 * k, HARNESS, C)], 14)
    s.tube([((0, 0.262, 0.53), 0.104 * k, 0.122 * k, HARNESS, C), ((0, 0.286, 0.545), 0.09 * k, 0.108 * k, HARNESS, C)], 12)
    s.tube([((0, 0.05, 0.63 + 0.142 * (k - 1)), 0.05, 0.013, HARNESS, C), ((0, 0.24, 0.63 + 0.142 * (k - 1)), 0.04, 0.013, HARNESS, C)], 8)
    return s


def build_dogs(coll) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    rig = armature('dogs', DOG_BONES, coll)
    return rig, [dog(n, lod).object(n + x, coll, rig, 0.9) for n in DOGS for lod, x in ((0, ''), (2, '_mid'))]


def animate_dogs(rig) -> None:
    a = Animator(rig)
    p, sides = a.pose, (('L', -1), ('R', 1))

    def tail(t, swing, lift=0.0, beats=2):
        p('tail', -lift, 0, swing * math.sin(beats * t))
        p('tail2', -lift * 0.5, 0, swing * 0.8 * math.sin(beats * t - 0.7))

    def gait(t, reach, fold, pairs, bob):
        """pairs: phase of each foot (front left, front right, hind left, hind right)."""
        for (side, _), front, hind in zip(sides, pairs[:2], pairs[2:]):
            u, v = t + front, t + hind
            p(f'fore.{side}', reach * math.sin(u))
            p(f'paw.{side}', -fold * max(0.0, math.cos(u + 0.25)) ** 1.4)
            p(f'thigh.{side}', reach * 0.95 * math.sin(v))
            p(f'hock.{side}', -fold * 0.75 * max(0.0, math.cos(v + 0.25)) ** 1.4 + 0.12 * math.sin(v))
        a.move('body', 0, 0, bob * math.cos(2 * t) - bob)
        p('body', 0, 0.02 * math.sin(t), 0.03 * math.sin(t))
        p('neck', 0.05 * math.cos(2 * t), 0, -0.03 * math.sin(t))

    q = math.pi / 2

    def idle(t):
        a.move('body', 0, 0, 0.002 * math.sin(3 * t))
        p('neck', 0.04 * math.sin(t), 0, 0.3 * math.sin(t))
        p('head', 0.05 * math.sin(2 * t), 0.06 * math.sin(2 * t), 0.35 * math.sin(t))
        tail(t, 0.28, 0.1, 5)
    a.clip('idle', 120, 4, idle)

    def walk(t):
        gait(t, 0.4, 0.75, (q, q + math.pi, 0, math.pi), 0.006)
        p('head', -0.06 + 0.04 * math.cos(2 * t))
        tail(t, 0.22, 0.12, 1)
    a.clip('walk', 26, 2, walk)

    def trot(t):
        gait(t, 0.52, 1.05, (0, math.pi, math.pi, 0), 0.016)
        tail(t, 0.14, 0.3, 1)
    a.clip('trot', 16, 1, trot)

    def sniff(t):
        nod = 0.07 * math.sin(6 * t)
        p('chest', -0.16)
        p('neck', -1.5 + nod, 0, 0.32 * math.sin(t))
        p('head', 0.5 - nod, 0, 0.3 * math.sin(t))
        for side, _ in sides:
            p(f'fore.{side}', 0.16)
        tail(t, 0.3, 0.15, 5)
    a.clip('sniff', 120, 4, sniff)

    def sit(t):
        a.move('body', 0, 0, -0.183)
        p('body', 0.6)
        for side, s in sides:
            p(f'fore.{side}', -0.6)
            p(f'thigh.{side}', 0.75, 0, s * -0.25)
            p(f'hock.{side}', -2.05)
        p('neck', -0.05 + 0.03 * math.sin(t), 0, 0.25 * math.sin(t))
        p('head', -0.45 + 0.05 * math.sin(2 * t), 0.08 * math.sin(2 * t), 0.35 * math.sin(t))
        p('tail', -0.45, 0, 0.35 * math.sin(4 * t))
        p('tail2', 0.1, 0, 0.3 * math.sin(4 * t - 0.6))
    a.clip('sit', 150, 5, sit)


# --- birds -----------------------------------------------------------------------------------------------------------
BODY, WING, TIP, HEAD, BEAK, LEG, BAR, BEYE, NECK, TAIL = range(10)
BIRD_COLOURS = ['f2f2ee', 'a9b3bb', '1f2124', 'f4f4f0', 'e0b62e', 'd99a8c', '7d878f', '14120f', 'eeeeea', 'f2f2ee'] + ['888888'] * 6
BIRD_BONES = {
    'body': ((0, -0.05, 0.2), (0, 0.1, 0.23), None), 'neck': ((0, 0.12, 0.25), (0, 0.17, 0.33), 'body'), 'head': ((0, 0.17, 0.33), (0, 0.25, 0.34), 'neck'),
    'tail': ((0, -0.14, 0.2), (0, -0.3, 0.18), 'body'), 'fold': ((0, 0.0, 0.24), (0, -0.1, 0.24), 'body'),
}
for _s, _q in (('L', -1), ('R', 1)):
    BIRD_BONES |= {
        f'leg.{_s}': ((_q * 0.035, -0.01, 0.15), (_q * 0.035, -0.01, 0.01), 'body'),
        f'wing.{_s}': ((_q * 0.05, 0.06, 0.25), (_q * 0.27, 0.07, 0.25), 'body'), f'tip.{_s}': ((_q * 0.27, 0.07, 0.25), (_q * 0.6, 0.0, 0.25), f'wing.{_s}'),
    }


def bird(kind: str, lod: int) -> Skin:
    s, gull = Skin(BIRD_COLOURS, lod), kind == 'gull'
    B, N, HD, T, FO = ({b: 1.0} for b in ('body', 'neck', 'head', 'tail', 'fold'))
    fat = 1.0 if gull else 1.12
    s.tube([((0, -0.2, 0.19), 0.02, 0.016, BODY, B), ((0, -0.13, 0.2), 0.055 * fat, 0.05 * fat, BODY, B), ((0, -0.02, 0.205), 0.078 * fat, 0.077 * fat, BODY, B), ((0, 0.07, 0.225), 0.076 * fat, 0.078 * fat, BODY, B), ((0, 0.13, 0.255), 0.058 * fat, 0.06 * fat, NECK, B), ((0, 0.16, 0.28), 0.04, 0.042, NECK, N)], 10)
    s.tube([((0, 0.12, 0.25), 0.056 * fat, 0.052 * fat, NECK, {'body': 0.6, 'neck': 0.4}), ((0, 0.155, 0.3), 0.04 * fat, 0.042 * fat, NECK, N), ((0, 0.172, 0.34), 0.037, 0.04, HEAD, HD)], 9)
    r = 1.0 if gull else 0.84
    s.tube([((0, 0.135, 0.342), 0.016, 0.018, HEAD, HD), ((0, 0.15, 0.346), 0.034 * r, 0.034 * r, HEAD, HD), ((0, 0.183, 0.35), 0.04 * r, 0.04 * r, HEAD, HD), ((0, 0.213, 0.344), 0.03 * r, 0.03 * r, HEAD, HD), ((0, 0.23, 0.338), 0.013, 0.014, HEAD, HD)], 9)
    if gull:
        s.tube([((0, 0.222, 0.337), 0.013, 0.015, BEAK, HD), ((0, 0.265, 0.334), 0.01, 0.013, BEAK, HD), ((0, 0.292, 0.324), 0.003, 0.005, BEAK, HD)], 6)
    else:
        s.tube([((0, 0.218, 0.34), 0.012, 0.011, HEAD, HD), ((0, 0.236, 0.335), 0.008, 0.008, BEAK, HD), ((0, 0.265, 0.327), 0.002, 0.003, BEAK, HD)], 6)
    s.panel([(-0.03, -0.12, 0.2), (0.03, -0.12, 0.2), (0.075 if gull else 0.06, -0.3, 0.185), (0, -0.32, 0.183), (-0.075 if gull else -0.06, -0.3, 0.185)], 0.008, TAIL, [T] * 5)
    if not gull:
        s.panel([(-0.055, -0.285, 0.187), (0.055, -0.285, 0.187), (0.06, -0.315, 0.183), (0, -0.33, 0.182), (-0.06, -0.315, 0.183)], 0.011, TIP, [T] * 5, detail=True)
    for side, q in (('L', -1), ('R', 1)):
        L, W, P = ({f'{b}.{side}': 1.0} for b in ('leg', 'wing', 'tip'))
        s.tube([((q * 0.035, -0.01, 0.155), 0.012, 0.014, BODY, L), ((q * 0.035, -0.01, 0.12), 0.006, 0.006, LEG, L), ((q * 0.035, -0.01, 0.0), 0.005, 0.005, LEG, L)], 5)
        s.panel([(q * 0.035 - 0.022, 0.04, 0.005), (q * 0.035, -0.02, 0.005), (q * 0.035 + 0.022, 0.04, 0.005), (q * 0.035, 0.048, 0.005)], 0.006, LEG, [L] * 4, detail=True)
        s.tube([((q * 0.03 * r, 0.196, 0.357), 0.006, 0.007, BEYE, HD), ((q * 0.036 * r, 0.204, 0.356), 0.006, 0.007, BEYE, HD)], 5, detail=True)
        # folded: a smooth shield along the flank, dark flight feathers crossing over the tail
        s.tube([((q * 0.05, 0.095, 0.24), 0.02, 0.03, WING, FO), ((q * 0.068 * fat, 0.05, 0.235), 0.022, 0.055, WING, FO), ((q * 0.068 * fat, -0.05, 0.225), 0.022, 0.056, WING, FO), ((q * 0.052, -0.15, 0.21), 0.018, 0.036, TIP if gull else BAR, FO), ((q * 0.022, -0.29 if gull else -0.24, 0.198), 0.006, 0.01, TIP, FO)], 8)
        if not gull:  # the two dark wing bars of a rock dove
            for y in (-0.055, -0.1):
                s.tube([((q * 0.07 * fat, y, 0.222), 0.023, 0.05, TIP, FO), ((q * 0.068 * fat, y - 0.016, 0.22), 0.0225, 0.047, TIP, FO)], 8, caps=(False, False), detail=True)
        c0, c1, c2, end = (0.15, 0.135, 0.09, 0.62) if gull else (0.19, 0.175, 0.13, 0.56)
        x = lambda v: q * v
        z = 0.25
        s.panel([(x(0.03), 0.11, z), (x(0.27), 0.125, z), (x(0.27), 0.125 - c1, z), (x(0.03), 0.11 - c0, z)], 0.014, WING, [W, {f'wing.{side}': 0.5, f'tip.{side}': 0.5}, {f'wing.{side}': 0.5, f'tip.{side}': 0.5}, W])
        s.panel([(x(0.27), 0.125, z), (x(0.42), 0.09, z), (x(0.42), 0.09 - c2, z), (x(0.27), 0.125 - c1, z)], 0.01, WING, [{f'wing.{side}': 0.5, f'tip.{side}': 0.5}, P, P, {f'wing.{side}': 0.5, f'tip.{side}': 0.5}])
        s.panel([(x(0.42), 0.09, z), (x(end), -0.03, z), (x(end - 0.03), -0.06, z), (x(0.42), 0.09 - c2, z)], 0.007, TIP, [P] * 4)
        if not gull:
            s.panel([(x(0.03), 0.11 - c0 + 0.045, z + 0.004), (x(0.27), 0.125 - c1 + 0.045, z + 0.004), (x(0.27), 0.125 - c1 + 0.02, z + 0.004), (x(0.03), 0.11 - c0 + 0.02, z + 0.004)], 0.014, TIP, [W, P, P, W], detail=True)
    return s


def build_birds(coll) -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    rig = armature('birds', BIRD_BONES, coll)
    return rig, [bird(n, lod).object(n + x, coll, rig, 0.7) for n in ('pigeon', 'gull') for lod, x in ((0, ''), (2, '_mid'))]


def animate_birds(rig) -> None:
    a = Animator(rig)
    p, sides = a.pose, (('L', -1), ('R', 1))

    def ground():
        for side, _ in sides:
            a.size(f'wing.{side}', 0.001)

    def air():
        a.size('fold', 0.001)
        for side, _ in sides:
            p(f'leg.{side}', -1.45)
            a.size(f'leg.{side}', 0.6)
        p('neck', -0.75)
        p('head', 0.6)

    def idle(t):
        ground()
        look = math.sin(t) + 0.4 * math.sin(3 * t)
        p('neck', 0.03 * math.sin(2 * t), 0, 0.3 * look)
        p('head', 0, 0.1 * math.sin(2 * t), 0.5 * look)
        p('tail', 0.05 * math.sin(2 * t))
    a.clip('idle', 120, 3, idle)

    def walk(t):
        ground()
        for (side, _), off in zip(sides, (0, math.pi)):
            p(f'leg.{side}', 0.5 * math.sin(t + off))
        saw = 2 * ((t / math.pi) % 1) - 1  # the head holds still, then snaps forward, twice a stride
        a.move('neck', 0, -0.025 * saw * abs(saw), 0)
        p('body', 0, 0.05 * math.sin(t))
    a.clip('walk', 16, 1, walk)

    def peck(t):
        ground()
        dip = max(0.0, math.sin(4 * t)) ** 0.6 * (0.55 + 0.45 * (math.sin(t) > -0.3))
        p('body', -0.42 * dip)
        for side, _ in sides:
            p(f'leg.{side}', 0.42 * dip)
        p('neck', -1.25 * dip)
        p('head', 0.35 * dip, 0, 0.2 * math.sin(t))
    a.clip('peck', 90, 2, peck)

    def flap(t):
        air()
        beat = math.cos(t)
        for side, q in sides:
            p(f'wing.{side}', 0.08 * math.sin(t), -q * (0.12 + 0.75 * beat))
            p(f'tip.{side}', 0, -q * (0.55 * math.cos(t - 1.1) - 0.2))
        a.move('body', 0, 0, -0.03 * beat)
        p('tail', 0.12)
    a.clip('flap', 12, 1, flap)

    def glide(t):
        air()
        for side, q in sides:
            p(f'wing.{side}', 0, -q * (0.2 + 0.03 * math.sin(t)))
            p(f'tip.{side}', 0, q * (0.26 + 0.05 * math.sin(2 * t)), 0)
        p('head', 0.6 + 0.05 * math.sin(t), 0, 0.3 * math.sin(t))
        p('body', 0, 0.03 * math.sin(t))
    a.clip('glide', 90, 6, glide)
