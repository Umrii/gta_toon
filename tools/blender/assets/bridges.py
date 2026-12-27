"""The four Tyne crossings inside the map: Millennium, Swing, Tyne and High Level bridges.

Positions, deck levels, girder and arch heights, rib spacing and tower tops are read off Environment
Agency LiDAR (DSM, 1 m) and OSM pier outlines. Member layouts and colours follow photographs; section
sizes are estimates. Sources and confidence: docs/visual-research/landmark-reference-library.md.
Heights are metres ODN (reference base_y = 0), except the Millennium Bridge (base 0.06).
"""
from __future__ import annotations

import math

import numpy as np

from tyne_bpy.kit import Frame, ccw, mat, rect
from tyne_bpy.steel import SteelKit, interp, steps

LAMP = mat('Plain', 'f4ecd2')
ROAD, FLAGS, KERB = mat('Asphalt', '77787c'), mat('Paving', 'b9b3a6'), mat('Kerb', 'c2bbab')
PAINT, YELLOW = mat('Plain', 'e8e6de'), mat('Plain', 'd9b23c')


def carriageway(k: SteelKit, xs, z, half: float, lanes: int, centre: float = 0.0, solid_middle: bool = False) -> None:
    k.extrude(ROAD, xs, lambda x: [(centre - half, z(x)), (centre + half, z(x))], closed=False)
    line = lambda y, a, b, w=0.06, m=PAINT: k.face(m, [(a, y - w, z(a) + 0.015), (b, y - w, z(b) + 0.015), (b, y + w, z(b) + 0.015), (a, y + w, z(a) + 0.015)], (0, 0, 1))  # noqa: E731
    for a, b in zip(xs[:-1], xs[1:]):
        for i in range(1, lanes):
            y = centre - half + 2 * half * i / lanes
            if solid_middle and i == lanes // 2:
                for q in (-0.12, 0.12):
                    line(y + q, a, b, 0.05)
            else:
                line(y, a, a + (b - a) * 0.45)
        for q in (-1, 1):
            line(centre + q * (half - 0.35), a, b, 0.05, YELLOW)


def millennium_bridge(k: SteelKit, ref) -> None:
    """Lowered (closed) position. Arch: LiDAR crown 49.9 m, leaning 15 m away from the curved deck."""
    white, soft, dark = mat('Plain', 'f2f4f3'), mat('Plain', 'd5dadb'), mat('Plain', '868f94')
    line = np.array(ref['line'])
    seg = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]
    N = 72
    t = np.linspace(0, seg[-1], N + 1)
    c = np.c_[np.interp(t, seg, line[:, 0]), np.interp(t, seg, line[:, 1])]
    for _ in range(6):
        c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
    lift = lambda u: 4.70 + 4.25 * max(0.0, 1 - (u / 63.0) ** 2)  # noqa: E731  LiDAR deck: 4.7 m at the quays, 9.0 m midway
    tan = np.gradient(c, axis=0)
    tan /= np.hypot(*tan.T)[:, None]
    nrm = np.c_[-tan[:, 1], tan[:, 0]]
    nrm *= np.sign(nrm[N // 2, 1])                                    # +: outside of the curve
    E = lambda i, o, z: (c[i, 0] + nrm[i, 0] * o, c[i, 1] + nrm[i, 1] * o, lift(c[i, 0]) + z)  # noqa: E731
    ease = lambda i: min(1.0, min(i, N - i) / 6)  # noqa: E731
    # Inner footway on the steel box, 0.28 m above the outer cycle track; the two meet at the quays.
    foot = lambda i: 0.28 * ease(i)  # noqa: E731
    for i in range(N):
        j = i + 1
        def lay(m, o0, o1, za, zb, out, m2=None):
            k.face(m, [E(i, o0, za(i)), E(j, o0, za(j)), E(j, o1, zb(j)), E(i, o1, zb(i))], out)
        flat = lambda z: (lambda q: z)  # noqa: E731
        lay(FLAGS, -3.6, 0.1, foot, foot, (0, 0, 1))
        lay(mat('Plain', 'b9bfc1'), 0.55, 3.7, flat(0), flat(0), (0, 0, 1))
        n3 = (nrm[i, 0], nrm[i, 1])
        lay(soft, 0.1, 0.55, foot, foot, (0, 0, 1))
        lay(soft, 0.55, 0.55, flat(0), foot, (*n3, 0))
        # Faceted hull of the main box and the lighter cantilever beyond it.
        prof = [(-3.6, 0.28), (-4.25, -0.25), (-3.4, -1.25), (-1.2, -1.75), (0.7, -0.75), (3.7, -0.2), (3.95, 0.0), (3.7, 0.0)]
        for (o0, z0), (o1, z1) in zip(prof[:-1], prof[1:]):
            za = (lambda q, z=z0: z if z < 0.2 else foot(q))
            nx, nz = z0 - z1, o1 - o0
            k.face(white, [E(i, o0, za(i)), E(j, o0, za(j)), E(j, o1, z1), E(i, o1, z1)], (n3[0] * nx, n3[1] * nx, -abs(nz) if z0 > z1 or o1 > o0 else 0.2), smooth=True)
        if 5 < i < N - 6 and i % 6 not in (0, 1):                       # stainless hedge between the paths
            for q in (1, -1):
                k.face(soft, [E(i, 0.3, 0.28), E(j, 0.3, 0.28), E(j, 0.4, 1.3), E(i, 0.4, 1.3)], (n3[0] * q, n3[1] * q, 0))
            k.strut(dark, E(i, 0.4, 1.3), E(j, 0.4, 1.3), 0.12, 0.06, (*n3, 0))
        elif i % 12 == 0 and 5 < i < N - 6:                              # benches at the breaks
            k.strut(dark, E(i, -0.25, 0.72), E(j, -0.25, 0.72), 0.45, 0.08, (*n3, 0))
        # Outer edge: raking blades that read as white louvres from the river.
        for f in (0.0, 0.25, 0.5, 0.75):
            mix = lambda o, z: tuple(np.array(E(i, o, z)) * (1 - f) + np.array(E(j, o, z)) * f)  # noqa: E731
            k.strip(white, mix(3.85, -0.05), mix(4.25, 1.25), 0.28, (*n3, 0.2), (*tan[i], 0))
        k.strut(soft, E(i, 4.25, 1.28), E(j, 4.25, 1.28), 0.09, 0.07, (*n3, 0))
    # Landings. The bank crosses each deck end at an angle, so the inner edge stops short of the quay by `gap` metres
    # and the outer edge lies over land by `over` (measured against the mapped water edge).
    k.gates, ends = [], []
    for i, s, gap, over in ((0, -1, 4.7, 4.8), (N, 1, 10.2, 10.0)):
        at = lambda o, d, i=i, s=s: (c[i, 0] + nrm[i, 0] * o + tan[i, 0] * s * d, c[i, 1] + nrm[i, 1] * o + tan[i, 1] * s * d)  # noqa: E731
        z = lift(c[i, 0])
        section = [E(i, o, h if h < 0.2 else 0.0) for o, h in prof]
        for a, b in zip(section[1:-1], section[2:]):
            k.face(white, [section[0], a, b], (*(tan[i] * s), 0))         # closes the hull
        k.slab(mat('Concrete', 'aaa59a'), [at(-4.25, -2.5), at(-4.25, gap), at(4.25, 0.1), at(4.25, -over - 2.5)], -3.0, z - 0.08)
        k.slab(mat('Concrete', 'aaa59a'), [at(-4.25, 0), at(-4.25, gap), at(0, 0)], z - 0.6, z, FLAGS)
        ends.append((*at(-3.55, gap * 3.55 / 4.25), z))
        k.gates.append([at(-3.7, -over - 2), at(-3.7, gap + 2), at(4.3, gap + 2), at(4.3, -over - 2)])
    k.railing(soft, [ends[0], *[E(i, -3.55, foot(i)) for i in range(N + 1)], ends[1]], 1.15, 0.45, 0.025, 0.055, 1.8, 0.05)
    # Arch: kite-shaped section, about 2.6 m deep at the springings and 1.1 m at the crown.
    arch = lambda u: np.array((u, -15.0 * (1 - (u / 56.0) ** 2), 2.6 + 47.3 * (1 - (u / 56.0) ** 2)))  # noqa: E731
    M = 72
    us = [56.0 * math.sin(math.pi / 2 * (2 * i / M - 1)) for i in range(M + 1)]
    plane = np.array([0, -15.0, 47.3]) / math.hypot(15.0, 47.3)          # up, within the arch plane
    side = np.array([0, 47.3, 15.0]) / math.hypot(15.0, 47.3)
    secs = []
    for u in us:
        p, du = arch(u), 0.05
        d = arch(min(56, u + du)) - arch(max(-56, u - du))
        d /= np.linalg.norm(d)
        n_ = np.cross(side, d)
        n_ *= np.sign(n_ @ plane) or 1
        w = 0.62 + 0.72 * (abs(u) / 56) ** 2.2
        shape = [(1.0, 0), (0.72, 0.62), (0, 0.86), (-0.75, 0.55), (-1.0, 0), (-0.75, -0.55), (0, -0.86), (0.72, -0.62)]
        secs.append([tuple(p + n_ * w * a + side * w * b) for a, b in shape])
    for A, B in zip(secs[:-1], secs[1:]):
        o = np.mean(A, axis=0)
        for q in range(8):
            r = (q + 1) % 8
            k.face(white, [A[q], B[q], B[r], A[r]], tuple((np.array(A[q]) + np.array(A[r])) / 2 - o), smooth=True)
    for i in range(18):                                                   # 18 cables, arch soffit to the inner deck edge
        g = (i + 1) / 19
        u = -46 + 92 * g
        j = int(np.argmin(abs(c[:, 0] - u * 1.05)))
        a = arch(u) - plane * 0.6
        k.beam(soft, tuple(a), E(j, -3.75, 0.2), 0.032, 5)
        k.beam(dark, E(j, -3.75, 0.2), tuple(np.array(E(j, -3.75, 0.2)) + (a - np.array(E(j, -3.75, 0.2))) * 0.025), 0.1, 6)
    # Springing: tapered hubs on the tilting axis, tied into the deck ends; caissons with glazed plant rooms.
    stone, teal = mat('Concrete', 'aaa59a'), mat('Glass', '7fc4b8')
    for q, (va, vb) in ((-1, (-31.0, -3.0)), (1, (-27.0, -3.0))):
        k.beam(white, (q * 54.6, -1.2, 3.2), (q * 61.5, 1.6, 2.4), 1.55, 16, 1.1, caps=True)
        k.beam(dark, (q * 58.0, -0.2, 2.75), (q * 59.0, 0.2, 2.65), 1.6, 16, caps=True)
        k.beam(white, (q * 57.0, 0.0, 2.8), (q * 60.3, 4.6, 3.2), 1.2, 10, 0.9)
        x0, x1 = (q * 49.0, q * 57.5) if q > 0 else (-57.5, -49.0)
        xm = (x0 + x1) / 2
        plan = [(x0, vb), (x1, vb), (x1, va + 7), (xm, va), (x0, va + 7)]
        toe = [(x0 - 1, vb + 1), (x1 + 1, vb + 1), (x1 + 1, va + 6.6), (xm, va - 1.6), (x0 - 1, va + 6.6)]
        P, Q = ccw(plan), ccw(toe)
        for a, b, A, B in zip(P, P[1:] + P[:1], Q, Q[1:] + Q[:1]):
            k.face(stone, [(*A, -3.0), (*B, -3.0), (*b, 4.6), (*a, 4.6)], (b[1] - a[1], a[0] - b[0], 0))
        k.slab(stone, plan, 4.6, 5.0, FLAGS)
        inner = [(xm + (x - xm) * 0.9, -14 + (y + 14) * 0.9) for x, y in plan]
        P = ccw(inner)
        for a, b in zip(P, P[1:] + P[:1]):                               # glass box over the machinery, sloping lid
            f = Frame(a, b)
            m = max(1, round(f.length / 1.5))
            top = lambda p: 8.0 + 0.06 * (p[1] + 14)  # noqa: E731
            k.uvquad(teal, [(*a, 5.0), (*b, 5.0), (*b, top(b)), (*a, top(a))], [(0, 0), (m, 0), (m, 2), (0, 2)])
            k.strut(soft, (*a, top(a)), (*b, top(b)), 0.12, 0.12, (0, 0, 1))
        k.face(teal, [(x, y, 8.0 + 0.06 * (y + 14)) for x, y in P], (0, 0, 1))


def swing_bridge(k: SteelKit, ref) -> None:
    """1876 hydraulic swing bridge, closed for road traffic. +X points to Newcastle; pivot at x = -6.5."""
    red, white, blue = mat('Plain', 'a83a42'), mat('Plain', 'ebe8df'), mat('Plain', '27548f')
    granite, timber, stone = mat('Ashlar', 'a9a498'), mat('Render', '6c5a47'), mat('Ashlar', 'b79c72')
    dark = mat('Plain', '3b3f42')
    z = interp([(-88, 7.4), (-77.5, 7.7), (-49, 8.5), (-6.5, 9.15), (36.5, 8.4), (77.5, 7.4), (90, 6.8), (102, 6.0), (113, 5.45), (118, 5.2)])
    P0, S0, S1, G = -6.5, -49.3, 36.35, 4.15                              # pivot, swing span ends, girder offset
    W = 7.25
    xs = steps(-88, 66, 4.0)
    carriageway(k, steps(-88, 113, 3.0), lambda x: z(x), 3.6, 2, solid_middle=False)
    for q in (-1, 1):
        lo, hi = sorted((q * 4.6, q * W))
        k.extrude(FLAGS, xs, lambda x: [(lo, z(x) + 0.12), (hi, z(x) + 0.12)], closed=False)
        k.extrude(KERB, xs, lambda x: [(q * 3.6, z(x)), (q * 3.6, z(x) + 0.12), (q * 4.6, z(x) + 0.12)] if q > 0 else [(-4.6, z(x) + 0.12), (-3.6, z(x) + 0.12), (-3.6, z(x))], closed=False)
        # Footway brackets, edge beam and white lattice railing.
        k.extrude(red, xs, lambda x: [(hi - 0.18, z(x) - 0.42), (hi - 0.18, z(x) + 0.13), (hi, z(x) + 0.13), (hi, z(x) - 0.42)] if q > 0 else [(lo, z(x) - 0.42), (lo, z(x) + 0.13), (lo + 0.18, z(x) + 0.13), (lo + 0.18, z(x) - 0.42)])
        # The raised footways run out beyond the south end as short ramps, down into the street.
        a, b, top = (-88.0, q * 4.6), (-88.0, q * W), z(-88) + 0.12
        A, B = (-93.0, q * 4.6, 5.7), (-93.0, q * W, 5.7)
        k.face(FLAGS, [(*a, top), (*b, top), B, A], (0, 0, 1))
        for u, U, o in ((a, A, -q), (b, B, q)):
            k.face(mat('Concrete', 'aaa59a'), [(*u, top), U, (*u, 5.7)], (0, o, 0))
        k.railing(white, [(x, q * (W - 0.12), z(x) + 0.12) for x in steps(-88, 66, 5)], 1.25, 0.5, 0.045, 0.07, 2.5, 0.1, lattice=True)
    # Swinging span: two girders with a straight bottom boom and a curved top boom (LiDAR 0.8 m high at the ends, 6.4 m at the pivot).
    n = 28
    X = [S0 + (S1 - S0) * i / n for i in range(n + 1)]
    crown = lambda x: z(x) + 1.0 + 5.5 * (1 - abs((x - P0) / 43.0) ** 1.75)  # noqa: E731
    foot = lambda x: z(x) - 0.95  # noqa: E731
    for q in (-1, 1):
        y = q * G
        for a, b in zip(X[:-1], X[1:]):
            k.strut(white, (a, y, crown(a)), (b, y, crown(b)), 1.1, 0.7)
            k.strut(white, (a, y, foot(a)), (b, y, foot(b)), 0.95, 0.6)
        for i, x in enumerate(X):
            tall = crown(x) - z(x)
            if 0 < i < n:
                k.strut(red, (x, y, foot(x)), (x, y, crown(x)), 0.55, 0.3)
            if i < n:
                b = X[i + 1]
                if tall > 1.9 or crown(b) - z(b) > 1.9:                    # triangular web: struts lean towards the pivot
                    lo, hi = ((x, foot(x)), (b, crown(b))) if (x + b) / 2 < P0 else ((b, foot(b)), (x, crown(x)))
                    k.strut(red, (lo[0], y, lo[1]), (hi[0], y, hi[1]), 0.4, 0.34)
                    lo, hi = ((b, foot(b)), (x, crown(x))) if (x + b) / 2 < P0 else ((x, foot(x)), (b, crown(b)))
                    k.strut(red, (lo[0], y, lo[1]), (hi[0], y, hi[1]), 0.14, 0.12)
                else:                                                     # plated ends
                    k.strut(red, (x, y, (foot(x) + crown(x)) / 2), (b, y, (foot(b) + crown(b)) / 2), 0.3, tall + 0.6)
        for x in steps(S0 + 1, S1 - 1, 0.9):                               # rivet plates along the lower boom
            k.strut(red, (x, y + q * 0.5, foot(x) - 0.2), (x, y + q * 0.5, foot(x) + 1.0), 0.05, 0.1)
    for x in X:                                                           # cross girders and footway brackets
        k.strut(red, (x, -W + 0.1, z(x) - 0.5), (x, W - 0.1, z(x) - 0.5), 0.25, 0.7, (1, 0, 0))
    under = lambda a, b: k.extrude(dark, steps(a, b, 6), lambda x: [(W - 0.1, z(x) - 0.35), (-W + 0.1, z(x) - 0.35)], closed=False)  # noqa: E731
    under(-77, 66)
    # Portal over the road carrying the octagonal control cabin (LiDAR top 22.4 m).
    base = crown(P0) + 0.15
    for x in (P0 - 1.9, P0 + 1.9):
        for q in (-1, 1):
            arc = [(q * (G - (1 - math.cos(a)) * 1.9), base - 2.6 + 2.5 * math.sin(a)) for a in [i * math.pi / 2 / 6 for i in range(7)]]
            for (ya, za), (yb, zb) in zip(arc[:-1], arc[1:]):
                k.face(white, [(x, q * G, za), (x, ya, za), (x, yb, zb), (x, q * G, zb)] if ya != q * G else [(x, ya, za), (x, yb, zb), (x, q * G, zb)], (1 if x > P0 else -1, 0, 0))
                k.face(white, [(x, q * G, za), (x, ya, za), (x, yb, zb), (x, q * G, zb)] if ya != q * G else [(x, ya, za), (x, yb, zb), (x, q * G, zb)], (-1 if x > P0 else 1, 0, 0))
        k.strut(white, (x, -G, base - 0.05), (x, G, base - 0.05), 0.35, 0.7, (1, 0, 0))
    k.box(white, P0 - 2.6, P0 + 2.6, -G - 0.4, G + 0.4, base + 0.25, base + 0.5)
    ring = [(P0 - 2.5, -G - 0.3), (P0 + 2.5, -G - 0.3), (P0 + 2.5, G + 0.3), (P0 - 2.5, G + 0.3), (P0 - 2.5, -G - 0.3)]
    k.railing(white, [(x, y, base + 0.5) for x, y in ring], 1.0, 0.35, 0.04, 0.06, 1.7, 0.07)
    oct_ = [(P0 + 2.05 * math.cos(math.pi / 8 + i * math.pi / 4), 2.05 * math.sin(math.pi / 8 + i * math.pi / 4)) for i in range(8)]
    b0 = base + 0.5
    k.slab(white, oct_, b0, b0 + 1.0)
    for a, b in zip(oct_, oct_[1:] + oct_[:1]):
        f = Frame(a, b)
        k.uvquad(mat('Casement', 'ffffff'), [f(0.12, 0.0, b0 + 1.0), f(f.length - 0.12, 0.0, b0 + 1.0), f(f.length - 0.12, 0.0, b0 + 2.35), f(0.12, 0.0, b0 + 2.35)], [(0, 0), (1, 0), (1, 1), (0, 1)])
        k.fbox(white, f, -0.12, 0.12, b0 + 1.0, b0 + 2.35, -0.1, 0.08)
    k.lathe(white, P0, 0, b0 + 2.35, [(2.35, 0), (2.45, 0.12), (2.45, 0.28), (1.15, 0.95), (1.05, 1.0)], 8)
    k.lathe(blue, P0, 0, b0 + 3.3, [(0.95, 0), (0.95, 0.25), (0.82, 0.3), (0.82, 1.15), (1.02, 1.22), (1.0, 1.4), (0.85, 1.8), (0.5, 2.15), (0.12, 2.35), (0.05, 2.4), (0.05, 2.9)], 16)
    for i in range(8):                                                    # lantern glazing
        a = i * math.pi / 4
        k.obox(LAMP, (P0 + 0.84 * math.cos(a), 0.84 * math.sin(a), b0 + 4.05), (0.04, 0.42, 0.55), a)
    # Fixed river spans: riveted box girders with white flanges.
    for a, b in ((-77.5, S0 - 0.5), (S1 + 0.5, 66.0)):
        for q in (-1, 1):
            y = q * G
            XX = steps(a, b, 1.3)
            k.extrude(red, XX, lambda x: [(y - 0.38, z(x) - 1.25), (y - 0.38, z(x) + 1.05), (y + 0.38, z(x) + 1.05), (y + 0.38, z(x) - 1.25)], caps=True)
            k.extrude(white, XX, lambda x: [(y - 0.55, z(x) + 1.05), (y - 0.55, z(x) + 1.22), (y + 0.55, z(x) + 1.22), (y + 0.55, z(x) + 1.05)], caps=True)
            k.extrude(white, XX, lambda x: [(y - 0.5, z(x) - 1.4), (y - 0.5, z(x) - 1.25), (y + 0.5, z(x) - 1.25), (y + 0.5, z(x) - 1.4)], caps=True)
            for x in XX:
                for o in (-0.42, 0.42):
                    k.strut(red, (x, y + o, z(x) - 1.2), (x, y + o, z(x) + 1.05), 0.12, 0.12)
        for x in steps(a, b, 3.0):
            k.strut(red, (x, -W + 0.1, z(x) - 0.55), (x, W - 0.1, z(x) - 0.55), 0.25, 0.6, (1, 0, 0))
    # Joints between fixed and swinging parts.
    for x in (S0 - 0.25, S1 + 0.25):
        k.box(dark, x - 0.22, x + 0.22, -W, W, z(x) - 0.3, z(x) + 0.02)
    # Granite river piers on the outlines mapped in OSM, with rounded cutwaters.
    for x, w in ((-51.3, 2.7), (33.5, 2.4)):
        def pier(r, z0, z1, L):
            pts = [(x + r * math.cos(a), L + r * math.sin(a)) for a in [i * math.pi / 8 for i in range(9)]] + [(x - r * math.cos(a), -L - r * math.sin(a)) for a in [i * math.pi / 8 for i in range(9)]]
            k.slab(granite, pts, z0, z1)
        pier(w + 0.5, -3, 1.6, 8.2)
        pier(w, 1.6, z(x) - 2.0, 8.0)
        pier(w + 0.25, z(x) - 2.0, z(x) - 1.55, 8.0)
    # Pivot: masonry drum, roller path (13.1 m diameter) with live rollers, and visible rams.
    k.lathe(granite, P0, 0, -3, [(8.6, 0), (8.6, 4.0), (7.9, 4.3), (7.9, 9.0), (8.1, 9.1), (8.1, 9.5)], 32)
    k.lathe(dark, P0, 0, 6.5, [(6.9, 0), (6.9, 0.3), (6.2, 0.3)], 32, caps=False)
    for i in range(28):
        a = 2 * math.pi * i / 28
        k.beam(red, (P0 + 6.2 * math.cos(a), 6.2 * math.sin(a), 7.1), (P0 + 6.85 * math.cos(a), 6.85 * math.sin(a), 7.1), 0.36, 8, caps=True)
    k.lathe(red, P0, 0, 7.45, [(6.9, 0), (6.9, 0.7), (6.3, 0.75)], 32, caps=False)
    k.lathe(dark, P0, 0, 6.5, [(1.6, 0), (1.6, 1.4)], 12)
    for q in (-1, 1):
        k.beam(dark, (P0 + 2, q * 5.6, 6.95), (P0 + 7.0, q * 7.6, 6.95), 0.28, 8, caps=True)
        k.beam(white, (P0 - 4.5, q * 5.2, 6.95), (P0 + 2, q * 5.6, 6.95), 0.14, 6)
    # Timber jetty protecting the open spans: DSM level 7.5 m less deck clutter; outline from OSM.
    jet = [(-13.9, 55.9), (-14.6, 100.9), (-8.0, 107.4), (0.2, 96.4), (1.4, 8.0), (-1.2, -58.0), (-10.6, -68.8), (-19.0, -58.7), (-14.8, -8.0)]
    # The deck is open around the pivot drum, so build it as two arms.
    for arm in ([p for p in jet if p[1] > 5] + [(-14.4, 8.0)], [p for p in jet if p[1] < 0] + [(1.2, -8.0)]):
        arm = ccw(sorted(arm, key=lambda p, c=(np.mean([a[0] for a in arm]), np.mean([a[1] for a in arm])): math.atan2(p[1] - c[1], p[0] - c[0])))
        k.slab(timber, arm, 6.1, 6.5, mat('Render', '9a8b76'), bottom=True)
        for a, b in zip(arm, arm[1:] + arm[:1]):
            if abs(a[1]) <= 8.1 and abs(b[1]) <= 8.1:
                continue
            f = Frame(a, b)
            k.fbox(timber, f, 0, f.length, 3.6, 3.95, -0.1, 0.12)
            for s in steps(0.4, f.length - 0.4, 2.6):
                p = f(s, -0.15, 0)
                k.beam(timber, (p[0], p[1], -2.5), (p[0], p[1], 6.4), 0.2, 6)
            k.railing(white, [f(0.2, -0.35, 6.5), f(f.length - 0.2, -0.35, 6.5)], 1.05, 99, 0.04, 0.06, 2.2, 0.08, low=0.5)
    k.box(stone, -10.5, -6.5, 62, 70, 6.5, 9.2)                             # pump house on the west arm (DSM block), use inferred
    k.slab(mat('Slate', '6f7680'), rect(-10.9, -6.1, 61.6, 70.4), 9.2, 9.45)
    # Newcastle approach: masonry arch over the quay path, then a ramp down to Bridge Street (DSM).
    half = interp([(64, 7.4), (80, 7.6), (113, 9.2)])
    f_ = [Frame((64.0, -half(64)), (78.5, -half(78.5))), Frame((78.5, half(78.5)), (64.0, half(64)))]
    for f in f_:
        k.arcade(stone, f, 2.0, 6.55, [(7.6, 7.4, 3.0)], 0.7)
        for i in range(17):
            a0 = math.pi * i / 16
            p, r = (7.6 - 3.95 * math.cos(a0), 3.0 + 3.95 * math.sin(a0)), 0
            k.fbox(mat('Trim', 'c3ab80'), f, p[0] - 0.25, p[0] + 0.25, p[1] - 0.22, p[1] + 0.22, 0, 0.07) if p[1] < 6.4 else None
    k.box(stone, 64, 65.2, -7.4, 7.4, -1, 6.6)
    k.box(stone, 75.6, 78.5, -7.4, 7.4, 2.0, 6.6)
    XR = steps(64, 113, 3.5)
    seg = 10
    for i in range(seg):                                                    # vault
        a, b = math.pi * i / seg, math.pi * (i + 1) / seg
        k.face(stone, [(71.6 - 3.7 * math.cos(a), -7.3, 3 + 3.7 * math.sin(a)), (71.6 - 3.7 * math.cos(a), 7.3, 3 + 3.7 * math.sin(a)), (71.6 - 3.7 * math.cos(b), 7.3, 3 + 3.7 * math.sin(b)), (71.6 - 3.7 * math.cos(b), -7.3, 3 + 3.7 * math.sin(b))], (math.cos((a + b) / 2), 0, -math.sin((a + b) / 2)))
    for q in (-1, 1):
        y = lambda x: q * half(x)  # noqa: E731
        k.extrude(FLAGS, XR, lambda x: [(3.6, z(x) + 0.12), (half(x), z(x) + 0.12)] if q > 0 else [(-half(x), z(x) + 0.12), (-3.6, z(x) + 0.12)], closed=False)
        k.extrude(KERB, XR, lambda x: [(3.6, z(x)), (3.6, z(x) + 0.12)] if q > 0 else [(-3.6, z(x) + 0.12), (-3.6, z(x))], closed=False)
        # Parapet: solid stone, dying into the footway at the foot of the ramp.
        ph = lambda x: 1.15 if x < 104 else max(0.1, 1.15 * (111 - x) / 7)  # noqa: E731
        k.extrude(stone, [x for x in XR if x < 111], lambda x: [(y(x) - 0.25, 1.5 if x > 78 else z(x) - 0.9), (y(x) - 0.25, z(x) + ph(x)), (y(x) + 0.25, z(x) + ph(x)), (y(x) + 0.25, 1.5 if x > 78 else z(x) - 0.9)], caps=True)
        k.extrude(mat('Trim', 'cbb68d'), [x for x in XR if x < 104], lambda x: [(y(x) - 0.36, z(x) + ph(x)), (y(x) - 0.36, z(x) + ph(x) + 0.18), (y(x) + 0.36, z(x) + ph(x) + 0.18), (y(x) + 0.36, z(x) + ph(x))], caps=True)
        for x in (66.2, -78.2):                                            # gate piers, red lamp standards, barriers, lights
            k.box(white, x - 0.55, x + 0.55, y(max(x, 64)) * 0 + q * 4.75 - 0.5, q * 4.75 + 0.5, z(x), z(x) + 1.35)
            k.standard(dark, x, q * 4.75, z(x) + 1.35, 3.6, LAMP, 0, base=red)
            bx = x - 1.6 * (1 if x > 0 else -1)
            for j in range(9):
                k.beam(red if j % 2 else white, (bx, q * 4.7, z(x) + 1.0 + j * 0.62), (bx, q * 4.7, z(x) + 1.62 + j * 0.62), 0.07, 5)
            k.box(dark, bx - 0.25, bx + 0.25, q * 5.7 - 0.55, q * 5.7 + 0.55, z(x) + 2.4, z(x) + 3.05)
            k.beam(dark, (bx, q * 5.7, z(x)), (bx, q * 5.7, z(x) + 2.4), 0.05, 5)
        for x in steps(S0 + 6, S1 - 6, 24):
            k.standard(dark, x, q * (W - 0.35), z(x) + 0.12, 3.4, LAMP, 0)
    # Gateshead abutment and solid end of the deck.
    k.box(granite, -88, -74.5, -W, W, 0.5, 6.2)
    k.box(stone, -77.5, -75.0, -W - 0.4, W + 0.4, 0.0, z(-77) - 0.45)
    k.extrude(stone, steps(-88, -77.2, 4), lambda x: [(-W, 3.0), (-W, z(x) + 0.1), (W, z(x) + 0.1), (W, 3.0)][:2], closed=False)
    k.extrude(stone, steps(-88, -77.2, 4), lambda x: [(W, z(x) + 0.1), (W, 3.0)], closed=False)


def tyne_bridge(k: SteelKit, ref) -> None:
    """Two-hinged steel through arch, 1928. +X points to Gateshead."""
    h = ref['hero']
    green, deep = mat('Plain', '5a877c'), mat('Plain', '4b7469')
    span = h['arch_span_m']
    S = span / 2
    rib, W = 7.15, 9.95
    z = interp([(-222.5, 28.55), (-186, 29.1), (-126, 29.95), (-90, 30.45), (-42, 31.0), (0, 31.1), (42, 31.0), (90, 30.55), (138, 30.0), (180.4, 29.47)])
    n = 28
    X = [-S + span * i / n for i in range(n + 1)]
    HZ = 4.6                                                               # hinge level just above the quays
    top_ = lambda x: 62.0 - 0.0072 * x * x  # noqa: E731                    LiDAR: 62 at the crown, 50 at 40 m, 36 at 60 m
    knee = 62.5
    top = lambda x: top_(x) if abs(x) <= knee else top_(knee) + (HZ + 2.2 - top_(knee)) * (abs(x) - knee) / (S - knee)  # noqa: E731
    bot = lambda x: HZ + (57.3 - HZ) * (1 - (x / S) ** 2)  # noqa: E731
    deck_at = lambda x: z(x) - 1.6  # noqa: E731
    for q in (-1, 1):
        y = q * rib
        for i in range(n):
            a, b = X[i], X[i + 1]
            k.strut(green, (a, y, top(a)), (b, y, top(b)), 1.05, 0.95)
            k.strut(green, (a, y, bot(a)), (b, y, bot(b)), 1.05, 0.95)
            up = i % 2 == 0
            k.strut(green, (a, y, bot(a) if up else top(a)), (b, y, top(b) if up else bot(b)), 0.62, 0.55)
        for i, x in enumerate(X):
            if 0 < i < n:
                k.strut(green, (x, y, bot(x)), (x, y, top(x)), 0.5, 0.42)
                for zz in (top(x), bot(x)):                                 # gusset plates
                    s = 1.25
                    k.box(deep, x - s, x + s, y + q * 0.52, y + q * 0.58, zz - 0.95, zz + 0.95) if False else k.face(deep, [(x - s, y + q * 0.56, zz - 0.5), (x - s * 0.55, y + q * 0.56, zz - 1.15), (x + s * 0.55, y + q * 0.56, zz - 1.15), (x + s, y + q * 0.56, zz - 0.5), (x + s, y + q * 0.56, zz + 0.45), (x - s, y + q * 0.56, zz + 0.45)], (0, q, 0))
            if bot(x) > z(x) + 1.2:                                        # hangers, in pairs
                for o in (-0.16, 0.16):
                    k.strut(green, (x + o, y, deck_at(x)), (x + o, y, bot(x)), 0.2, 0.1)
            elif top(x) < z(x) - 2.2:                                      # columns standing on the arch
                k.strut(green, (x, y, top(x)), (x, y, z(x) - 1.7), 0.7, 0.6)
        # End posts beside the towers.
        for x in (-S - 1.6, S + 1.6):
            k.strut(green, (x, y, HZ - 1), (x, y, z(x) - 1.7), 0.8, 0.8)
        # Hinges and concrete skewbacks.
        for e in (-1, 1):
            k.beam(deep, (e * (S + 0.2), y - 1.0, HZ + 0.6), (e * (S + 0.2), y + 1.0, HZ + 0.6), 0.85, 14, caps=True)
            k.box(mat('Concrete', 'b0aba0'), e * S - 2.6, e * S + 4.2, y - 2.0, y + 2.0, -1.0, HZ - 0.3)
    # Bracing between the ribs: struts and X panels above the deck, K frames below, and arched portals.
    for i, x in enumerate(X):
        for zz in (top(x), bot(x)):
            if zz > z(x) + 6.6 or zz < z(x) - 3.0:
                k.strut(green, (x, -rib, zz), (x, rib, zz), 0.45, 0.5, (1, 0, 0))
        if i < n:
            b = X[i + 1]
            for lvl, need in ((top, 6.6), (bot, 7.4)):
                if min(lvl(x) - z(x), lvl(b) - z(b)) > need or max(lvl(x) - z(x), lvl(b) - z(b)) < -3.0:
                    k.strut(green, (x, -rib, lvl(x)), (b, rib, lvl(b)), 0.34, 0.3, (0, 0, 1))
                    k.strut(green, (x, rib, lvl(x)), (b, -rib, lvl(b)), 0.34, 0.3, (0, 0, 1))
        if bot(x) > z(x) + 7.4 and i % 2 == 0:                             # sway frames
            k.strut(green, (x, -rib, bot(x)), (x, 0, top(x)), 0.25, 0.25, (1, 0, 0))
            k.strut(green, (x, rib, bot(x)), (x, 0, top(x)), 0.25, 0.25, (1, 0, 0))
    for e in (-1, 1):
        x = e * 56.0
        zt = top(x)
        pts = [(yy, z(x) + 5.6 + 1.7 * (1 - (yy / rib) ** 2)) for yy in [rib * (j / 5 - 1) for j in range(11)]]
        for (ya, za), (yb, zb) in zip(pts[:-1], pts[1:]):
            for q in (-1, 1):
                k.face(green, [(x + q * 0.2, ya, za), (x + q * 0.2, yb, zb), (x + q * 0.2, yb, zt), (x + q * 0.2, ya, zt)], (q, 0, 0))
            k.face(green, [(x - 0.2, ya, za), (x + 0.2, ya, za), (x + 0.2, yb, zb), (x - 0.2, yb, zb)], (0, 0, -1))
    # Deck: four lanes between the ribs, footways outside them.
    XD = steps(-222.2, 180.4, 5.78)
    wide = interp([(-98, 9.0), (-84, 9.0), (-82, W), (82, W), (84, 9.0), (97, 9.0), (100, 9.4)])
    half = lambda x: 9.4 if x < -98 else wide(x)  # noqa: E731
    carriageway(k, XD, lambda x: z(x), 6.35, 4, solid_middle=True)
    for q in (-1, 1):
        order = (lambda p: p) if q > 0 else (lambda p: [(-y, zz) for y, zz in p][::-1])
        k.extrude(FLAGS, XD, lambda x: order([(6.6, z(x) + 0.14), (half(x), z(x) + 0.14)]), closed=False)
        k.extrude(KERB, XD, lambda x: order([(6.35, z(x)), (6.35, z(x) + 0.14), (6.6, z(x) + 0.14)]), closed=False)
        # Rounded service duct along the edge, as on the real bridge.
        nose = [(0.62 * math.cos(a), 0.62 * math.sin(a)) for a in [math.pi / 2 - i * math.pi / 6 for i in range(7)]]
        k.extrude(green, XD, lambda x: order([(half(x) - 0.3, z(x) + 0.16), *[(half(x) - 0.1 + a, z(x) - 0.5 + b) for a, b in nose], (half(x) - 1.6, z(x) - 1.35)]), closed=False, smooth=False)
        k.railing(green, [(x, q * (half(x) - 0.05), z(x) + 0.15) for x in XD], 1.2, 0.42, 0.09, 0.1, 5.78, 0.3)
        for x in steps(-210, 170, 23.7):
            if 84 > abs(x) or abs(x) > 99:
                k.standard(deep, x, q * (half(x) - 0.05), z(x) + 1.3, 3.6, LAMP, 2)
        # Longitudinal girder under each kerb line and barrier rail beside the ribs.
        k.extrude(green, XD, lambda x: order([(6.7, z(x) - 3.0), (6.7, z(x) - 0.4), (7.3, z(x) - 0.4), (7.3, z(x) - 3.0)]))
        k.extrude(mat('Plain', '9aa2a3'), steps(-66, 66, 4), lambda x: order([(6.42, z(x) + 0.62), (6.42, z(x) + 0.9), (6.5, z(x) + 0.9), (6.5, z(x) + 0.62)]))
    k.extrude(deep, XD, lambda x: [(9.0, z(x) - 0.55), (-9.0, z(x) - 0.55)], closed=False)
    for x in XD:
        k.strut(green, (x, -half(x) + 0.5, z(x) - 1.25), (x, half(x) - 0.5, z(x) - 1.25), 0.35, 1.25, (1, 0, 0))
    for y in (-3.6, 0, 3.6):
        k.extrude(deep, XD, lambda x: [(y - 0.14, z(x) - 1.3), (y - 0.14, z(x) - 0.55), (y + 0.14, z(x) - 0.55), (y + 0.14, z(x) - 1.3)][:], closed=True)
    # Approach viaducts: plate girders on paired steel columns (positions inferred, clear of mapped roads).
    for x in (-215, -187, -140, -118, 118, 158):
        for y in (-6.2, 6.2):
            k.strut(green, (x, y, 0), (x, y, z(x) - 2.8), 1.0, 1.0)
            k.box(mat('Ashlar', 'b9b3a5'), x - 1.1, x + 1.1, y - 1.1, y + 1.1, 0, {-215: 13.4, -187: 9.0, -140: 7.2, -118: 6.6, 118: 14.0, 158: 21.0}[x])
        k.strut(green, (x, -8.2, z(x) - 3.2), (x, 8.2, z(x) - 3.2), 1.0, 1.2, (1, 0, 0), caps=True)
    # Towers: Cornish granite, tops at 41.4 m; plan 10.5 x 7 m from LiDAR, each with a lower landward shoulder.
    granite, dress, shade = mat('Ashlar', 'c4b9a6'), mat('Trim', 'cfc5b3'), mat('Trim', 'a89d8b')
    pane, door = mat('Glass', '5f7a72'), mat('PanelDoor', '2d6a55')
    for e, (x0, x1) in ((-1, (-96.8, -86.0)), (1, (85.6, 96.0))):
        for q in (-1, 1):
            y0, y1 = sorted((q * 8.95, q * 15.9))
            r = rect(x0, x1, y0, y1)
            k.slab(granite, r, -1, 38.0, FLAGS)
            k.band(dress, r, -1, 6.0, 0.55)
            k.band(dress, r, 6.0, 6.35, 0.4)
            att = rect(x0 + 0.35, x1 - 0.35, y0 + 0.35, y1 - 0.35)
            k.band(dress, r, 36.6, 36.95, 0.22)
            k.slab(granite, att, 38.0, 41.0, FLAGS)
            k.band(shade, att, 37.9, 38.15, 0.1)
            k.band(dress, att, 39.9, 40.25, 0.42)
            k.band(dress, att, 40.25, 41.4, 0.28)
            P = ccw(r)
            for a, b in zip(P, P[1:] + P[:1]):
                f = Frame(a, b)
                c = f.length / 2
                for i in range(3 if f.length > 8 else 2):                  # slit windows in the attic
                    s = c + (i - ((3 if f.length > 8 else 2) - 1) / 2) * 2.1
                    k.fbox(shade, f, s - 0.32, s + 0.32, 38.35, 39.75, -0.4, -0.3)
                    k.fbox(mat('Plain', '3a3f40'), f, s - 0.14, s + 0.14, 38.5, 39.6, -0.4, -0.27)
                outer = abs(P[0][1]) and ((a[1] + b[1]) / 2) * q > 15
                if outer:                                                   # tall stair window, balcony and door
                    k.fbox(shade, f, c - 1.15, c + 1.15, 9.3, 28.2, 0, 0.12)
                    for i in range(6):
                        z0 = 9.6 + i * 3.1
                        k.sprite(pane, f, c - 0.85, c + 0.85, z0, z0 + 2.2, 0.15)
                        k.fbox(green, f, c - 0.85, c + 0.85, z0 + 2.2, z0 + 3.0, 0, 0.16)
                    k.fbox(dress, f, c - 1.9, c + 1.9, 29.6, 29.95, 0, 1.1)
                    for s in (-1.2, 1.2):
                        k.fbox(dress, f, c + s - 0.22, c + s + 0.22, 28.5, 29.6, 0, 0.8)
                    k.fbox(dress, f, c - 1.9, c + 1.9, 29.95, 30.9, 0.95, 1.1)
                    k.fbox(dress, f, c - 1.9, c - 1.75, 29.95, 30.9, 0, 1.0)
                    k.fbox(dress, f, c + 1.75, c + 1.9, 29.95, 30.9, 0, 1.0)
                    k.sprite(mat('ChurchWindow', 'ffffff'), f, c - 0.85, c + 0.85, 30.3, 33.6, 0.05)
                    for j in range(12):                                    # arched surround
                        t0 = math.pi * j / 11
                        k.fbox(dress, f, c - 1.15 * math.cos(t0) - 0.17, c - 1.15 * math.cos(t0) + 0.17, 32.7 + 1.15 * math.sin(t0) - 0.17, 32.7 + 1.15 * math.sin(t0) + 0.17, 0, 0.18)
                    k.fbox(dress, f, c - 0.2, c + 0.2, 33.7, 34.5, 0, 0.3)
                    k.sprite(door, f, c - 1.0, c + 1.0, 4.2, 7.6, 0.58)
                    k.fbox(dress, f, c - 1.5, c + 1.5, 7.6, 8.1, 0, 0.75)
                elif f.length > 8:
                    for s in (c - 2.6, c + 2.6):
                        k.fbox(shade, f, s - 0.28, s + 0.28, 12, 26.0, 0, 0.04)
            # Shoulder pylon beside the road.
            sx = (x0 - 3.0, x0) if e < 0 else (x1, x1 + 3.0)
            sy = sorted((q * 8.95, q * 13.4))
            sr = rect(*sx, *sy)
            k.slab(granite, sr, -1, 32.6, FLAGS)
            k.band(dress, sr, -1, 6.0, 0.4)
            k.band(dress, sr, 26.2, 26.7, 0.3)
            k.band(dress, sr, 31.6, 32.8, 0.3)
        # Cross wall beneath the road with tall pilastered recesses.
        a, b = (x0 + 1.2, x1 - 1.2)
        zc = z((x0 + x1) / 2) - 3.0
        k.box(granite, a, b, -9.0, 9.0, -1, zc)
        for xx, o in ((a, -1), (b, 1)):
            f = Frame((xx, 9.0), (xx, -9.0)) if o < 0 else Frame((xx, -9.0), (xx, 9.0))
            for i in range(6):
                s = 0.7 + (f.length - 1.4) * i / 5
                k.fbox(dress, f, s - 0.55, s + 0.55, -1, zc - 1.2, 0, 0.6)
            k.fbox(dress, f, 0, f.length, zc - 1.2, zc, 0, 0.75)
            k.fbox(dress, f, 0, f.length, -1, 6.0, 0, 0.75)


def high_level_bridge(k: SteelKit, ref) -> None:
    """Robert Stephenson, 1849: rails at 36.2 m (LiDAR) over a road about 6.5 m below. +X points to Gateshead."""
    iron, light, stone, dress = mat('Plain', 'b4a48c'), mat('Plain', 'c2b49c'), mat('Ashlar', 'a5916f'), mat('Trim', 'b5a17e')
    dark = mat('Plain', '4a463f')
    road = interp([(-204.5, 28.9), (-190, 29.5), (180, 29.6), (204.5, 29.05)])
    RAIL, W, IN = 36.2, 6.1, 3.15
    piers = [3.2 + 43.1 * i for i in range(-3, 4)]                          # six river and quay spans; OSM islands fix three of them
    X = steps(-204.5, 204.5, 6)
    carriageway(k, steps(-204.5, 204.5, 4), lambda x: road(x), 2.75, 2)
    for q in (-1, 1):
        o = (lambda p: p) if q > 0 else (lambda p: [(-y, zz) for y, zz in p][::-1])
        k.extrude(FLAGS, X, lambda x: o([(2.95, road(x) + 0.12), (W, road(x) + 0.12)]), closed=False)
        k.extrude(KERB, X, lambda x: o([(2.75, road(x)), (2.75, road(x) + 0.12), (2.95, road(x) + 0.12)]), closed=False)
        k.railing(light, [(x, q * (W - 0.1), road(x) + 0.12) for x in X], 1.2, 0.34, 0.1, 0.12, 3.02, 0.16)
        k.railing(light, [(x, q * (W + 0.12), RAIL + 0.1) for x in X], 1.2, 0.34, 0.1, 0.12, 6.04, 0.4)
        # Fascias: road deck edge, rail deck edge and its cornice.
        k.extrude(iron, X, lambda x: o([(W + 0.1, road(x) + 0.14), (W + 0.1, road(x) - 0.95), (W - 0.6, road(x) - 0.95)]), closed=False)
        k.extrude(iron, X, lambda x: o([(W - 0.4, RAIL - 1.25), (W - 0.4, RAIL + 0.1), (W + 0.3, RAIL + 0.1), (W + 0.3, RAIL - 0.12), (W + 0.12, RAIL - 0.2), (W + 0.12, RAIL - 1.25)]))
        for y in (q * W * 0.985, q * IN):                                    # bowstring ribs and tie girders of the spans
            for a, b in zip(piers[:-1], piers[1:]):
                a, b = a + 2.4, b - 2.4
                m = 14
                arc = [(a + (b - a) * i / m, road(0) + 0.1 + 5.1 * (1 - (2 * i / m - 1) ** 2)) for i in range(m + 1)]
                for (xa, za), (xb, zb) in zip(arc[:-1], arc[1:]):
                    k.strut(light, (xa, y, za), (xb, y, zb), 0.34, 1.0)
                k.strut(dark, (a, y, road(0) - 1.6), (b, y, road(0) - 1.6), 0.4, 1.1)
    k.extrude(dark, X, lambda x: [(W - 0.5, road(x) - 0.95), (-W + 0.5, road(x) - 0.95)], closed=False)
    k.extrude(dark, X, lambda x: [(W - 0.4, RAIL - 1.0), (-W + 0.4, RAIL - 1.0)], closed=False)
    for a, b in zip(X[:-1], X[1:]):                                          # sleepers in the texture lie across the track
        for c, d in ((-W, -0.75), (-0.75, W)):
            k.uvquad(mat('Ballast', 'a39a8c'), [(a, c, RAIL + 0.1), (b, c, RAIL + 0.1), (b, d, RAIL + 0.1), (a, d, RAIL + 0.1)], [(0, a), (0, b), (d - c, b), (d - c, a)])
    steel = mat('Plain', '8a8078')
    for y in (-3.5, -2.07, 0.6, 2.03, 3.6, 5.03):                            # rails
        k.extrude(steel, steps(-170, 140, 12), lambda x: [(y - 0.04, RAIL + 0.1), (y - 0.04, RAIL + 0.27), (y + 0.04, RAIL + 0.27), (y + 0.04, RAIL + 0.1)], closed=False)
    # Columns at 3.02 m with arched heads across each footway.
    m = int(409 / 3.02)
    for i in range(m + 1):
        x = -204.0 + i * 3.02
        for q in (-1, 1):
            for y in (q * (W - 0.12), q * IN):
                k.strut(light, (x, y, road(x) - 0.5), (x, y, RAIL - 1.0), 0.36, 0.36)
            for (ya, za), (yb, zb) in zip([(IN, 3.6), (IN + 0.35, 4.5), ((IN + W) / 2, 5.0)], [(IN + 0.35, 4.5), ((IN + W) / 2, 5.0), (W - 0.45, 4.5)]):
                k.strut(light, (x, q * ya, road(x) + za), (x, q * yb, road(x) + zb), 0.14, 0.2, (1, 0, 0))
            k.strut(light, (x, q * (W - 0.45), road(x) + 4.5), (x, q * W, road(x) + 3.6), 0.14, 0.2, (1, 0, 0))
        k.strut(iron, (x, -W + 0.3, RAIL - 1.25), (x, W - 0.3, RAIL - 1.25), 0.25, 0.6, (1, 0, 0))
        if i % 2:
            k.strut(dark, (x, -W + 0.2, road(x) - 1.3), (x, W - 0.2, road(x) - 1.3), 0.2, 0.6, (1, 0, 0))
    # Sandstone piers with string courses; land piers beyond the end spans.
    for i, x in enumerate(piers):
        wet = abs(x - 3.2) < 60
        for q in (-1, 1):                                                   # twin shafts linked by an arch, as built
            y0, y1 = sorted((q * 2.3, q * 7.4))
            k.box(stone, x - 2.3, x + 2.3, y0, y1, -3, road(0) - 1.0)
            r = rect(x - 2.3, x + 2.3, y0, y1)
            for z0, z1, o in ((-3, 5.2, 0.8), (5.2, 5.8, 0.45), (road(0) - 3.2, road(0) - 2.7, 0.25), (road(0) - 1.6, road(0) - 1.0, 0.35)):
                k.band(dress if z0 > 0 else stone, r, z0, z1, o)
            yy = sorted((q * (W - 0.7), q * 7.4))
            k.box(stone, x - 1.7, x + 1.7, *yy, road(0) - 1.0, RAIL + 1.0)     # pier carried up between the spans
            k.band(dress, rect(x - 1.7, x + 1.7, *yy), RAIL + 0.2, RAIL + 1.3, 0.2)
        k.box(stone, x - 1.5, x + 1.5, -2.4, 2.4, 20.5, road(0) - 1.0)
        for j in range(8):
            a, b = math.pi * j / 8, math.pi * (j + 1) / 8
            k.face(stone, [(x - 1.5, 2.3 * math.cos(a), 18.2 + 2.3 * math.sin(a)), (x + 1.5, 2.3 * math.cos(a), 18.2 + 2.3 * math.sin(a)), (x + 1.5, 2.3 * math.cos(b), 18.2 + 2.3 * math.sin(b)), (x - 1.5, 2.3 * math.cos(b), 18.2 + 2.3 * math.sin(b))], (0, -math.cos((a + b) / 2), -math.sin((a + b) / 2)))
    for x, base in ((-141, 5), (-172, 19), (147, 12), (162, 18)):
        k.box(stone, x - 1.3, x + 1.3, -6.6, 6.6, base - 6, road(x) - 1.0)
        k.band(dress, rect(x - 1.3, x + 1.3, -6.6, 6.6), road(x) - 1.8, road(x) - 1.0, 0.3)
