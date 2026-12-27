"""UK street furniture library: one vertex-coloured mesh per kind. +X faces the road (or the traffic)."""
from __future__ import annotations

import math
import random
from typing import NamedTuple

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


# --- trees -------------------------------------------------------------------------------------------------
# Five plausible UK street-tree shapes, set by eye: an artistic mix, not a survey of species on each street.
# Every tree is one mesh: branches, plus leaf cards grouped in clumps at the twig ends. The game replaces only the
# leaf texture. Near, mid and far forms of a tree share one skeleton, so its outline stays put when the form changes.

class Tree(NamedTuple):
    seed: int
    height: float
    spread: float  # crown radius
    base: float  # height of the first limb
    widest: float  # where the crown is widest, as a share of its height
    limbs: int
    rise: float  # how steeply limbs climb: 0 level, 1 upright
    clumps: float  # leaves per clump
    size: float  # half-size of a leaf card
    bark: tuple[str, str]
    leaves: tuple[int, int, int]


TREES = {
    '': Tree(7, 13.0, 5.0, 3.6, 0.52, 9, 0.42, 1.0, 0.80, ('6d6655', '8b8570'), (112, 140, 72)),  # London plane: tall, broad and open
    '_b': Tree(21, 12.0, 3.7, 2.7, 0.40, 11, 0.55, 1.15, 0.70, ('5b5344', '6a6252'), (98, 132, 62)),  # lime: dense, egg-shaped
    '_c': Tree(33, 6.6, 3.3, 1.9, 0.55, 7, 0.40, 0.95, 0.58, ('5a4640', '6b5650'), (124, 142, 84)),  # ornamental cherry: low and spreading
    '_d': Tree(45, 10.5, 2.1, 2.1, 0.45, 12, 0.85, 1.2, 0.58, ('5e5a50', '726d61'), (92, 122, 58)),  # upright hornbeam: narrow
    '_e': Tree(58, 10.0, 2.7, 2.6, 0.45, 10, 0.62, 0.6, 0.55, ('b9b4a8', '8f8a80'), (134, 156, 88)),  # birch: light and airy, pale bark
}
FORMS = {'near': (7, 1.0), 'mid': (2, 1.75)}  # leaf cards per clump, card scale


def _skeleton(t: Tree) -> tuple[list, list]:
    """Branch pieces (from, to, radius, radius, order) and leaf clumps (centre, radius, fullness)."""
    rng = random.Random(t.seed)
    wood, clumps = [], []
    crown = t.height - t.base
    r0 = 0.017 * t.height + 0.05

    def reach(z: float) -> float:  # crown outline
        u = min(1.0, max(0.0, (z - t.base * 0.82) / (t.height - t.base * 0.82)))
        w = t.widest
        return t.spread * math.sqrt(max(0.0, 1 - ((u - w) / (w if u < w else 1 - w)) ** 2)) if 0 < u < 1 else 0.0
    # Trunk: slightly bent, tapering, flared at the root.
    lean = [(rng.uniform(-1, 1) * 0.018 * t.height, rng.uniform(-1, 1) * 0.018 * t.height) for _ in range(6)]
    pts = [(0.0, 0.0, -0.25), (0.0, 0.0, 0.0), (0.0, 0.0, 0.35)] + [(lean[i][0] * i / 5, lean[i][1] * i / 5, t.base + (t.height * 0.86 - t.base) * f) for i, f in enumerate((0, 0.25, 0.5, 0.75, 1.0))]
    rad = [r0 * 1.75, r0 * 1.45, r0 * 1.05, r0 * 0.88, r0 * 0.66, r0 * 0.44, r0 * 0.24, r0 * 0.08]
    wood += [(a, b, p, q, 0) for a, b, p, q in zip(pts, pts[1:], rad, rad[1:])]

    def trunk(z: float) -> tuple[float, float, float]:
        for a, b in zip(pts, pts[1:]):
            if a[2] <= z <= b[2]:
                f = (z - a[2]) / (b[2] - a[2])
                return (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, z)
        return pts[-1]

    def clump(p: tuple[float, float, float], scale: float) -> None:
        clumps.append((p, t.size * scale * rng.uniform(1.15, 1.7), rng.choice((0.55, 0.85, 1.0, 1.0, 1.2))))  # some thin, for gaps

    for i in range(t.limbs):
        f = i / (t.limbs - 1)
        z0 = t.base * rng.uniform(0.88, 1.0) + crown * 0.66 * f ** 1.15
        a = i * 2.399 + rng.uniform(-0.35, 0.35)
        z1 = min(t.height * 0.93, z0 + crown * (0.10 + 0.30 * t.rise) * rng.uniform(0.75, 1.25))
        out = max(0.35 * t.spread, reach(z1) * rng.uniform(0.70, 0.92))
        s = trunk(z0)
        bend = rng.uniform(-0.3, 0.3)
        # Limbs leave the trunk steeply, then level out towards the light.
        q1 = (s[0] + math.cos(a) * out * 0.34, s[1] + math.sin(a) * out * 0.34, z0 + (z1 - z0) * (0.42 + 0.2 * t.rise))
        q2 = (s[0] + math.cos(a + bend * 0.5) * out * 0.70, s[1] + math.sin(a + bend * 0.5) * out * 0.70, z0 + (z1 - z0) * 0.80)
        q3 = (s[0] + math.cos(a + bend) * out, s[1] + math.sin(a + bend) * out, z1)
        r = r0 * (0.46 - 0.2 * f)
        wood += [(s, q1, r, r * 0.74, 1), (q1, q2, r * 0.74, r * 0.46, 1), (q2, q3, r * 0.46, r * 0.16, 1)]
        clump(q3, 1.0)
        for origin, share, count in ((q1, 0.50, 1), (q2, 0.42, 2)):
            for j in range(count):
                turn = a + bend + rng.choice((-1, 1) if count == 1 else ((-1,) if j else (1,))) * rng.uniform(0.6, 1.15)
                l = out * share * rng.uniform(0.75, 1.2)
                e = (origin[0] + math.cos(turn) * l, origin[1] + math.sin(turn) * l, origin[2] + l * rng.uniform(0.05, 0.75))
                k = math.hypot(e[0], e[1])
                lim = max(reach(e[2]), 0.3 * t.spread)
                if k > lim:
                    e = (e[0] * lim / k, e[1] * lim / k, e[2])
                m = tuple((origin[n] + e[n]) / 2 + (0.05 * l if n == 2 else 0) for n in range(3))
                wood += [(origin, m, r * 0.36, r * 0.22, 2), (m, e, r * 0.22, r * 0.07, 2)]
                clump(e, 0.92)
                if rng.random() < 0.55:
                    clump(m, 0.8)
    clump((pts[-1][0], pts[-1][1], t.height * 0.9), 1.0)
    clump((pts[-2][0] + rng.uniform(-0.4, 0.4), pts[-2][1] + rng.uniform(-0.4, 0.4), t.height * 0.78), 1.0)
    return wood, clumps


def _tree(k: VertexKit, v: str, form: str) -> None:
    t = TREES[v]
    wood, clumps = _skeleton(t)
    for a, b, r, q, order in wood:
        if form == 'mid' and order == 2:
            continue
        sides = (8, 5, 3)[order] if form == 'near' else (5, 3)[order]
        k.beam(t.bark[0 if order < 2 else 1], a, b, r, sides, q)
    rng = random.Random(t.seed * 31 + (form == 'mid'))
    per, scale = FORMS[form]
    mid = (t.base + t.height) / 2
    for c, radius, full in clumps:
        for _ in range(max(1, round(per * full * t.clumps))):
            d = [rng.gauss(0, 1) for _ in range(3)]
            l = math.sqrt(sum(q * q for q in d)) or 1
            d = [q / l for q in d]
            far = radius * rng.uniform(0.35, 1.0)
            p = (c[0] + d[0] * far, c[1] + d[1] * far, c[2] + d[2] * far * 0.72)
            crown = (p[0] / t.spread, p[1] / t.spread, (p[2] - mid) / (t.height - t.base) * 2)
            # Lit as clumps on a rounded crown: normals point out of the clump, the crown and a little upwards.
            n = [d[0] * 0.6 + crown[0] * 0.8, d[1] * 0.6 + crown[1] * 0.8, d[2] * 0.6 + crown[2] * 0.55 + 0.35]
            l = math.sqrt(sum(q * q for q in n)) or 1
            n = [q / l for q in n]
            # The card itself leans at random around that direction, drooping a little.
            o = [n[0] + rng.uniform(-0.8, 0.8), n[1] + rng.uniform(-0.8, 0.8), n[2] * 0.6 + rng.uniform(-0.5, 0.7)]
            l = math.sqrt(sum(q * q for q in o)) or 1
            o = [q / l for q in o]
            u = [-o[1], o[0], 0.0]
            l = math.hypot(u[0], u[1]) or 1
            u = [u[0] / l, u[1] / l, 0.0]
            w = [o[1] * u[2] - o[2] * u[1], o[2] * u[0] - o[0] * u[2], o[0] * u[1] - o[1] * u[0]]
            s, turn = t.size * scale * rng.uniform(0.8, 1.2), rng.uniform(0, math.tau)
            U = [s * (math.cos(turn) * u[i] + math.sin(turn) * w[i]) for i in range(3)]
            V = [s * (math.cos(turn) * w[i] - math.sin(turn) * u[i]) for i in range(3)]
            # Depth: leaves inside the crown and under a clump are darker, the outer top ones lighter and yellower.
            depth = min(1.0, math.sqrt(crown[0] ** 2 + crown[1] ** 2 + crown[2] ** 2))
            light = 0.60 + 0.34 * depth + 0.14 * d[2] + 0.12 * crown[2] + rng.uniform(-0.06, 0.06)
            warm = max(0.0, light - 0.75) * 0.5
            rgb = [min(255, max(0, round(q * light * g))) for q, g in zip(t.leaves, (1 + warm, 1.0, 1 - warm))]
            k.card('%02x%02x%02x' % tuple(rgb), [tuple(p[i] + a * U[i] + b * V[i] for i in range(3)) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))], tuple(n))


def _far(k: VertexKit) -> None:
    """Distant stand-in, one metre tall and wide: a trunk and a handful of large leaf cards. The game stretches it to each shape."""
    rng = random.Random(11)
    k.beam('5f584a', (0, 0, -0.02), (0, 0, 0.45), 0.022, 3, 0.012)
    for i in range(17):
        f = (i + 0.5) / 17
        z, a = 0.30 + 0.62 * f, i * 2.399
        r = 0.36 * math.sqrt(max(0.0, 1 - ((f - 0.45) / 0.58) ** 2)) * rng.uniform(0.55, 1.0)
        c = (math.cos(a) * r, math.sin(a) * r, z)
        n = (math.cos(a) * 0.75, math.sin(a) * 0.75, 0.35 + 0.5 * (f - 0.4))
        s, turn = 0.20 * rng.uniform(0.85, 1.15), rng.uniform(-0.6, 0.6)
        u, w = (-math.sin(a), math.cos(a), 0.0), (-math.cos(a) * 0.35, -math.sin(a) * 0.35, 0.94)
        U, V = [s * (math.cos(turn) * p + math.sin(turn) * q) for p, q in zip(u, w)], [s * (math.cos(turn) * q - math.sin(turn) * p) for p, q in zip(u, w)]
        g = 0.62 + 0.36 * f + rng.uniform(-0.05, 0.05)
        k.card('%02x%02x%02x' % tuple(round(q * g) for q in (150, 176, 104)), [tuple(c[j] + p * U[j] + q * V[j] for j in range(3)) for p, q in ((-1, -1), (1, -1), (1, 1), (-1, 1))], n)


def _kind(name: str, v: str, form: str):
    def make(k: VertexKit) -> None:
        _tree(k, v, form)
    make.__name__ = name
    return make


TREE_KINDS = [_kind(f'tree{v}', v, 'near') for v in TREES] + [_kind(f'treemid{v}', v, 'mid') for v in TREES]


def tree_far(k: VertexKit) -> None:
    _far(k)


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


KINDS = {f.__name__: f for f in (lamp, signal, beacon, bench, bin, bollard, busstop, shelter, *TREE_KINDS, tree_far, shrub, planter, mooring, nameplate, car)}
