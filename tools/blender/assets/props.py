"""UK street furniture library: one vertex-coloured mesh per kind. +X faces the road (or the traffic)."""
from __future__ import annotations

import math
import random

from tyne_bpy.kit import VertexKit

IRON, STEEL, GALV, BLACK = '23282b', '5a6166', '9aa1a5', '17191b'


def lamp(k: VertexKit) -> None:
    k.lathe(IRON, 0, 0, 0, [(0.13, 0), (0.13, 0.9), (0.085, 1.05), (0.075, 4), (0.055, 7.9)], 8, caps=False)
    k.tube(IRON, [(0, 0, 7.8), (0.25, 0, 8.05), (0.7, 0, 8.15), (1.1, 0, 8.15)], 0.045, 6)
    k.box('3a4044', 0.95, 1.6, -0.14, 0.14, 8.1, 8.2)
    k.box('fff3d6', 1.0, 1.55, -0.11, 0.11, 8.07, 8.1, skip=('+z',))


def signal(k: VertexKit) -> None:
    k.beam(GALV, (0, 0, 0), (0, 0, 3.4), 0.057, 8, caps=True)
    k.box(BLACK, 0.06, 0.2, -0.24, 0.24, 2.2, 3.5)           # backing board
    k.box('e8e8e4', 0.055, 0.06, -0.27, 0.27, 2.17, 3.53)
    for z, c in ((3.25, 'e03a2c'), (2.86, '5b4312'), (2.47, '123f27')):
        k.beam(c, (0.2, 0, z), (0.225, 0, z), 0.105, 12, caps=True)
        k.box(BLACK, 0.2, 0.4, -0.125, 0.125, z + 0.105, z + 0.125)
    k.box('d8b21e', 0.05, 0.16, -0.08, 0.08, 0.95, 1.2)       # push-button unit
    k.box('f2f2f0', 0.16, 0.165, -0.05, 0.05, 1.05, 1.17)


def beacon(k: VertexKit) -> None:
    for i in range(6):
        k.beam(BLACK if i % 2 else 'f4f4f1', (0, 0, i * 0.45), (0, 0, (i + 1) * 0.45), 0.05, 8)
    k.ellipsoid('f59a1b', (0, 0, 2.85), (0.17, 0.17, 0.17), 12, 8)


def bench(k: VertexKit) -> None:
    for y in (-0.7, 0.7):
        k.box(IRON, -0.24, 0.24, y - 0.03, y + 0.03, 0.38, 0.43)
        k.box(IRON, 0.18, 0.23, y - 0.03, y + 0.03, 0, 0.4)
        k.box(IRON, -0.24, -0.19, y - 0.03, y + 0.03, 0, 0.88)
    for i in range(4):
        k.box('8a5a34', -0.2 + i * 0.11, -0.11 + i * 0.11, -0.88, 0.88, 0.43, 0.47)
    for i in range(3):
        k.box('8a5a34', -0.19, -0.15, -0.88, 0.88, 0.55 + i * 0.12, 0.64 + i * 0.12)


def bin(k: VertexKit) -> None:  # noqa: A001
    k.lathe('1f2d28', 0, 0, 0, [(0.24, 0), (0.24, 0.08), (0.27, 0.1), (0.27, 0.84)], 12, caps=False)
    k.lathe('c9a443', 0, 0, 0, [(0.275, 0.76), (0.275, 0.8)], 12, caps=False)
    k.lathe(BLACK, 0, 0, 0, [(0.2, 0.84), (0.2, 1.02)], 12, caps=False)
    k.lathe('1f2d28', 0, 0, 0, [(0.28, 1.02), (0.27, 1.08), (0.15, 1.17), (0.02, 1.2)], 12)


def bollard(k: VertexKit) -> None:
    k.lathe(BLACK, 0, 0, 0, [(0.11, 0), (0.11, 0.12), (0.08, 0.16), (0.075, 0.8), (0.1, 0.84), (0.1, 0.9), (0.06, 0.95), (0.075, 1.0), (0.03, 1.06)], 10)
    k.lathe('e9e9e4', 0, 0, 0, [(0.081, 0.66), (0.081, 0.74)], 10, caps=False)


def busstop(k: VertexKit) -> None:
    k.beam(GALV, (0, 0, 0), (0, 0, 2.75), 0.045, 8, caps=True)
    k.box('d9a514', -0.02, 0.02, 0.05, 0.5, 2.15, 2.75)
    k.box('f7f6f0', -0.024, 0.024, 0.1, 0.45, 2.42, 2.68)
    k.box('2b2f33', -0.03, 0.03, 0.05, 0.4, 1.2, 1.75)
    k.box('f1f0ea', 0.03, 0.034, 0.08, 0.37, 1.24, 1.71)


def shelter(k: VertexKit) -> None:
    for x, y in ((-0.7, -1.95), (-0.7, 0), (-0.7, 1.95), (0.55, -1.95), (0.55, 1.95)):
        k.beam('3c4347', (x, y, 0), (x, y, 2.35), 0.04, 6)
    k.box('3c4347', -0.85, 0.75, -2.1, 2.1, 2.35, 2.47)
    glass = '8fa9b3'
    for z0, z1 in ((0.25, 1.15), (1.2, 2.25)):
        k.box(glass, -0.715, -0.695, -1.9, 1.9, z0, z1)
    k.box(glass, -0.65, 0.0, -1.96, -1.94, 0.25, 2.25)
    k.box('26363f', -0.65, 0.5, 1.9, 2.0, 0.3, 2.2)           # advertising case
    k.box('d8643a', -0.58, 0.43, 1.89, 1.9, 0.4, 2.1)
    k.box('f0e6cf', -0.45, 0.3, 1.885, 1.89, 1.2, 1.7)
    k.box('6b7378', -0.55, -0.25, -1.4, 1.3, 0.5, 0.55)
    k.box('d9a514', 0.75, 0.78, -2.1, 2.1, 2.36, 2.46)


BARK, LEAVES = '655a48', ('6f8f48', '5e8140', '7c9a50', '527439', '87a058')


def _crown(seed: int, height: float, spread: float, base: float, cards: int, size: float) -> tuple[list, list]:
    """Limb tips and leaf cards of one tree: cards sit in clumps around the limb tips."""
    rng = random.Random(seed)
    tips = []
    n = 13
    for i in range(n):
        a, t = i * 2.4 + rng.uniform(-0.3, 0.3), i / (n - 1)
        z = base + (height - base) * (0.22 + 0.66 * t)
        r = spread * math.sin(math.pi * (0.2 + 0.68 * t)) * rng.uniform(0.62, 0.9)
        tips.append((math.cos(a) * r, math.sin(a) * r, z))
    leaves = []
    centre = (base + height) / 2
    for i in range(cards):
        x, y, z = tips[i % n]
        q = [rng.gauss(0, 1) for _ in range(3)]
        l = math.sqrt(sum(v * v for v in q)) or 1
        d = size * rng.uniform(0.35, 0.95)
        c = (x + q[0] / l * d, y + q[1] / l * d, z + q[2] / l * d * 0.8)
        # Each card roughly faces out from the crown, with a random tilt, so the outline breaks into leaves.
        o = [c[0] + rng.uniform(-1, 1), c[1] + rng.uniform(-1, 1), (c[2] - centre) * 1.2 + rng.uniform(-1, 1)]
        ln = math.sqrt(sum(v * v for v in o)) or 1
        o = [v / ln for v in o]
        u = [-o[1], o[0], 0.0]
        lu = math.hypot(u[0], u[1]) or 1
        u = [u[0] / lu, u[1] / lu, 0.0]
        v = [o[1] * u[2] - o[2] * u[1], o[2] * u[0] - o[0] * u[2], o[0] * u[1] - o[1] * u[0]]
        s, w = size * rng.uniform(0.75, 1.15), rng.uniform(0, math.tau)
        U = [s * (math.cos(w) * u[k] + math.sin(w) * v[k]) for k in range(3)]
        V = [s * (math.cos(w) * v[k] - math.sin(w) * u[k]) for k in range(3)]
        shade = LEAVES[min(4, max(0, int(2 + (c[2] - centre) / (height - base) * 3 + rng.uniform(-1, 1))))]
        leaves.append((shade, [tuple(c[k] + su * U[k] + sv * V[k] for k in range(3)) for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1))]))
    return tips, leaves


# seed, height, spread, first branch, cards, card half-size: plane habit, upright (lime/hornbeam), small ornamental
TREES = {'': (7, 9.6, 3.9, 2.9, 128, 1.06), '_b': (21, 10.6, 2.6, 2.4, 116, 0.92), '_c': (33, 6.4, 2.7, 1.9, 84, 0.84)}


def _wood(k: VertexKit, v: str) -> None:
    seed, height, spread, base, cards, size = TREES[v]
    tips, _ = _crown(seed, height, spread, base, cards, size)
    r = 0.022 * height
    k.lathe(BARK, 0, 0, -0.2, [(r * 1.5, 0), (r * 1.05, 0.45), (r * 0.9, base), (r * 0.55, base + (height - base) * 0.45), (r * 0.15, height * 0.86)], 8, caps=False)
    for i, (x, y, z) in enumerate(tips):
        z0 = base * 0.95 + (z - base) * 0.42
        k.beam(BARK, (0, 0, z0), (x * 0.55, y * 0.55, z0 + (z - z0) * 0.62), r * 0.42, 5, r * 0.25)
        k.beam(BARK, (x * 0.55, y * 0.55, z0 + (z - z0) * 0.62), (x, y, z), r * 0.25, 4, r * 0.08)


def _leaf(k: VertexKit, v: str) -> None:
    for colour, quad in _crown(*TREES[v])[1]:
        k.card(colour, quad)


def tree(k: VertexKit) -> None:
    _wood(k, '')


def tree_b(k: VertexKit) -> None:
    _wood(k, '_b')


def tree_c(k: VertexKit) -> None:
    _wood(k, '_c')


def leaf(k: VertexKit) -> None:
    _leaf(k, '')


def leaf_b(k: VertexKit) -> None:
    _leaf(k, '_b')


def leaf_c(k: VertexKit) -> None:
    _leaf(k, '_c')


def tree_far(k: VertexKit) -> None:
    """Distant stand-in: three overlapping, roughened crowns instead of one ball."""
    k.beam(BARK, (0, 0, 0), (0, 0, 4), 0.2, 4)
    for c, p, r in (('5f7a41', (0.2, 0, 6.9), (2.3, 2.4, 2.3)), ('536e39', (-1.5, 0.9, 5.3), (2.0, 1.9, 1.7)), ('577440', (1.4, -1.1, 5.2), (2.1, 2.0, 1.8))):
        k.ellipsoid(c, p, r, 6, 4)
    for bm in k.bms.values():
        for v in bm.verts:
            if v.co.z > 4:
                v.co.xy *= 1 + 0.12 * math.sin(v.co.z * 5.1 + v.co.x * 3.7)


def shrub(k: VertexKit) -> None:
    rng = random.Random(3)
    for i in range(22):
        a, r, z = i * 2.4, 0.62 * math.sqrt(i / 22), rng.uniform(0.25, 0.85)
        x, y, t, s = math.cos(a) * r, math.sin(a) * r, rng.uniform(0, math.pi), rng.uniform(0.3, 0.46)
        u, lean = (math.cos(t) * s, math.sin(t) * s, 0), rng.uniform(-0.2, 0.2)
        v = (-math.sin(t) * lean, math.cos(t) * lean, s)
        k.card(rng.choice(('5a7a3c', '4c6a35', '6d8a45', '768a52')), [(x + a1 * u[0] + b1 * v[0], y + a1 * u[1] + b1 * v[1], z * 0.75 + b1 * v[2] + 0.1) for a1, b1 in ((-1, -1), (1, -1), (1, 1), (-1, 1))])


def planter(k: VertexKit) -> None:
    """Square timber-sided planter, as seen on Grey Street in 2020s photographs (proportions by eye)."""
    k.box('3a3d3f', -0.72, 0.72, -0.72, 0.72, 0, 0.08)
    for i in range(5):
        z = 0.1 + i * 0.13
        k.box('8b6844', -0.75, 0.75, -0.75, 0.75, z, z + 0.115)
    k.box('6f5537', -0.8, 0.8, -0.8, 0.8, 0.75, 0.8)
    k.box('3f3327', -0.68, 0.68, -0.68, 0.68, 0.8, 0.815, skip=('-z',))


def mooring(k: VertexKit) -> None:
    """Cast-iron quayside mooring bollard."""
    k.lathe('2a2c2d', 0, 0, 0, [(0.3, 0), (0.3, 0.05), (0.2, 0.1), (0.17, 0.4), (0.2, 0.52), (0.29, 0.6), (0.29, 0.68), (0.2, 0.75), (0.02, 0.77)], 14)


def nameplate(k: VertexKit) -> None:
    """Low street name plate on two posts; the lettering panel is drawn by the game."""
    for y in (-0.42, 0.42):
        k.box(BLACK, -0.03, 0.03, y - 0.03, y + 0.03, 0, 0.75)
    k.box(BLACK, 0.03, 0.05, -0.62, 0.62, 0.36, 0.72)
    k.box('f3f3ee', 0.05, 0.055, -0.6, 0.6, 0.38, 0.7)


def car(k: VertexKit) -> None:
    """Generic hatchback; white bodywork takes the paint colour per instance."""
    W, G, T = 'ffffff', '11181d', '16181a'
    prof = [(-2.05, 0.35), (-2.08, 0.72), (-1.95, 0.98), (-1.2, 1.0), (1.0, 0.98), (1.85, 0.8), (2.08, 0.62), (2.05, 0.34)]
    top = [(-1.9, 0.98), (-1.45, 1.42), (-1.0, 1.5), (0.1, 1.48), (0.45, 1.38), (1.08, 0.96)]
    for s in (-1, 1):
        k.face(W, [(x, s * 0.86, z) for x, z in prof], (0, s, 0.05))
        k.face(G, [(x, s * (0.85 - (z - 0.98) * 0.34), z) for x, z in top], (0, s, 0.3))
        k.box(W, -0.52, -0.44, *sorted((s * 0.72, s * 0.835)), 1.0, 1.46)
        k.box(BLACK, 0.72, 0.9, *sorted((s * 0.86, s * 1.0)), 0.95, 1.08)
        for x in (-1.28, 1.3):
            k.beam(T, (x, s * 0.72, 0.31), (x, s * 0.885, 0.31), 0.31, 14, caps=True)
            k.beam('a5abb0', (x, s * 0.885, 0.31), (x, s * 0.895, 0.31), 0.19, 10, caps=True)
        k.box('f4f2e6', 1.9, 2.07, *sorted((s * 0.5, s * 0.82)), 0.6, 0.74)
        k.box('9e1b18', -2.09, -1.98, *sorted((s * 0.55, s * 0.83)), 0.72, 0.9)
    for (ax, az), (bx, bz) in zip(prof[:-1], prof[1:]):
        k.face(W, [(ax, -0.86, az), (ax, 0.86, az), (bx, 0.86, bz), (bx, -0.86, bz)], (-(az - bz) * 1.0 if ax != bx else ax, 0, 1 if bz > 0.9 or az > 0.9 else 0.01) if abs(bx - ax) > 0.3 else (ax, 0, 0.1))
    for i, ((ax, az), (bx, bz)) in enumerate(zip(top[:-1], top[1:])):
        wa, wb = 0.85 - (az - 0.98) * 0.34, 0.85 - (bz - 0.98) * 0.34
        k.face(G if i in (0, 4) else W, [(ax, -wa, az), (ax, wa, az), (bx, wb, bz), (bx, -wb, bz)], (0, 0, 1))
    k.box(BLACK, 2.06, 2.09, -0.55, 0.55, 0.38, 0.56)
    k.box('f2f2ee', 2.09, 2.1, -0.26, 0.26, 0.42, 0.53)
    k.box('e9c12c', -2.1, -2.08, -0.26, 0.26, 0.5, 0.61)


KINDS = {f.__name__: f for f in (lamp, signal, beacon, bench, bin, bollard, busstop, shelter, tree, tree_b, tree_c, leaf, leaf_b, leaf_c, tree_far, shrub, planter, mooring, nameplate, car)}
