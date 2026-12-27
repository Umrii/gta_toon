"""BALTIC and The Glasshouse. Plans from OSM, heights from LiDAR, elevations from photographs
(docs/visual-research/landmark-reference-library.md). Local frames: see landmarks.py."""
from __future__ import annotations

import math
import random

import numpy as np

from tyne_bpy.kit import Frame, ccw, mat, rect
from tyne_bpy.steel import SteelKit, interp, steps

FLAT = mat('FlatRoof', '8d8b86')


def baltic(k: SteelKit, ref) -> None:
    """Former Rank flour mill. -Y faces the river, +X the square and main entrance, -X downstream."""
    buff, pale, red, cap = mat('Brick', 'cfb289'), mat('Trim', 'd9cbab'), mat('Brick', 'a8735f'), mat('Brick', '805549')
    white, dark, louvre = mat('Plain', 'e9eaea'), mat('Plain', '3a4145'), mat('Metal', '8c949a')
    glass, ink = mat('Glass', '6f8f90'), mat('Plain', '2b2a2c')
    G = -1.2
    x0, x1, y0, y1 = -28.5, 28.6, -12.45, 12.5
    # Main block, plant storey and the glazed rooftop restaurant.
    k.slab(red, rect(x0 + 5, x1 - 5, y0 + 0.5, y1 - 0.5), G, 35.6, FLAT)
    k.slab(louvre, rect(-19, 20.5, -3.6, 5.4), 35.6, 38.6)
    k.slab(mat('Glass', '88a6a8'), rect(-19.4, 20.9, -4.0, 5.8), 38.6, 41.5, FLAT)
    k.band(white, rect(-19.4, 20.9, -4.0, 5.8), 41.5, 41.95, 0.5)
    for x in steps(-18, 19.5, 2.5):                                       # sloping roof frames behind the parapet
        for a, b in (((x, -4.0, 40.8), (x, -9.8, 36.6)), ((x, 5.8, 40.8), (x, 9.8, 36.6))):
            k.strut(dark, a, b, 0.14, 0.16, (1, 0, 0))
    for y in (-9.8, 9.8):
        k.strut(dark, (-18, y, 36.6), (19.5, y, 36.6), 0.16, 0.16)
    # Corner towers with dark brick caps (LiDAR 44.2 m).
    for xa, xb in ((x0, x0 + 11.0), (x1 - 8.4, x1)):
        for ya, yb in ((y0, y0 + 7.7), (y1 - 4.8 if xa > 0 else y1 - 5.2, y1)):
            t = rect(xa, xb, ya, yb)
            k.slab(buff, t, G, 40.6, FLAT)
            inset = rect(xa + 0.15, xb - 0.15, ya + 0.15, yb - 0.15)
            k.slab(cap, inset, 40.6, 44.2, FLAT)
            k.band(pale, t, 39.9, 40.7, 0.14)
            k.band(cap, inset, 43.8, 44.3, 0.12)
            p = ccw(t)
            for a, b in zip(p, p[1:] + p[:1]):                               # paired slot windows beneath the cap
                f = Frame(a, b)
                for s in np.linspace(1.4, f.length - 1.4, 4 if f.length > 6 else 3):
                    k.fbox(cap, f, s - 0.18, s + 0.18, 36.2, 38.6, 0, 0.03)
                    k.fbox(pale, f, s - 0.26, s + 0.26, 35.95, 36.2, 0, 0.1)
    for (a, b), river in ((((x0, y0), (x1, y0)), True), (((x1, y1), (x0, y1)), False)):
        f = Frame(a, b)
        s0, s1 = (11.0, f.length - 8.4) if river else (8.4, f.length - 11.0)
        # Ribbed silo wall set back between the towers.
        k.fbox(buff, f, s0, s1, G, 1.2, -0.5, -0.02)
        n = 46
        for i in range(n + 1):
            s = s0 + 0.2 + (s1 - s0 - 0.4) * i / n
            k.fbox(red, f, s - 0.2, s + 0.2, 4.4, 28.2, -0.5, -0.12)
        k.fbox(pale, f, s0, s1, 3.7, 4.2, -0.5, 0.05)
        for i in range(12):
            s = s0 + (s1 - s0) * (i + 0.5) / 12
            k.sprite(mat('Casement', 'ffffff'), f, s - 0.55, s + 0.55, 1.6, 3.3, -0.44)
            k.fbox(pale, f, s - 0.7, s + 0.7, 3.3, 3.55, -0.5, -0.35)
        for i in range(n // 2):                                            # corbel table under the lettering band
            s = s0 + 0.6 + (s1 - s0 - 1.2) * i / (n // 2 - 1)
            k.fbox(buff, f, s - 0.28, s + 0.28, 27.9, 28.9, -0.5, 0.0)
        k.fbox(buff, f, s0 - 0.01, s1 + 0.01, 28.9, 32.6, -0.5, 0.02)
        k.fbox(pale, f, s0, s1, 32.6, 32.95, -0.5, 0.18)
        k.fbox(pale, f, s0, s1, 28.75, 29.0, -0.5, 0.12)
        k.fbox(pale, f, s0, s1, 35.3, 35.75, -0.5, 0.15)
        for i in range(17):                                                 # attic openings
            s = s0 + (s1 - s0) * (i + 0.5) / 17
            k.fbox(dark, f, s - 0.45, s + 0.45, 33.5, 34.7, -0.5, -0.46)
        if river:                                                           # retained painted name; the south wall is left blank
            k.text(ink, f, (s0 + s1) / 2, 29.55, 'BALTIC FLOUR MILLS', 3.4, 0.03, 0.05)
    # Upstream (entrance) end: glass and lifts between the towers, white viewing box projecting at the top.
    f = Frame((x1, y0 + 7.7), (x1, y1 - 4.8))
    L = f.length
    k.uvquad(glass, [f(0, -1.2, G), f(L, -1.2, G), f(L, -1.2, 35), f(0, -1.2, 35)], [(0, 0), (7, 0), (7, 18), (0, 18)])
    for i in range(8):
        k.fbox(white, f, L * i / 7 - 0.07, L * i / 7 + 0.07, G, 35, -1.2, -0.85)
    for z in range(4, 35, 5):
        k.fbox(louvre, f, 0, L, z, z + 0.35, -1.2, -0.95)
    for s in (L * 0.3, L * 0.62):                                           # glass lifts
        k.fbox(mat('Glass', '9db8b8'), f, s - 1.0, s + 1.0, 14 if s < L / 2 else 24, 17 if s < L / 2 else 27, -1.2, 0.2)
    bx = rect(x1 - 1, 34.6, y0 + 8.0, y1 - 5.1)
    k.slab(white, bx, 34.2, 41.5, white, bottom=True)
    f = Frame((34.6, y0 + 8.0), (34.6, y1 - 5.1))
    k.uvquad(mat('Glass', '7fb0ae'), [f(0.5, 0.03, 35.6), f(f.length - 0.5, 0.03, 35.6), f(f.length - 0.5, 0.03, 40.9), f(0.5, 0.03, 40.9)], [(0, 0), (4, 0), (4, 2), (0, 2)])
    k.beam(dark, (24, -8, 44.2), (24, -8, 53.0), 0.09, 6, 0.04)               # flagpole
    # Banners hang on both towers; plain colour fields, no artwork copied.
    f = Frame((x1, y0), (x1, y1))
    for s, cols in ((3.9, ('cfa564', '6aa6ba', '74aa9b', 'c98292')), (f.length - 2.4, ('cfa564', '74aa9b', '6aa6ba', 'c98292'))):
        for i, c in enumerate(cols):
            k.fbox(mat('Plain', c), f, s - 0.8, s + 0.8, 25.5 - i * 5.2, 30.7 - i * 5.2, 0.05, 0.12)
    # Downstream end: glazing with a white curved screen, and the surviving owner's lettering.
    f = Frame((x0, y1 - 5.2), (x0, y0 + 7.7))
    L = f.length
    k.fbox(buff, f, 0, L, 28.9, 35.6, -1.4, -0.2)
    k.fbox(pale, f, 0, L, 28.6, 28.95, -1.4, 0.0)
    k.text(ink, f, L / 2, 30.4, 'J.RANK LTD', 2.0, -0.17, 0.05)
    k.uvquad(glass, [f(0, -1.0, G), f(L, -1.0, G), f(L, -1.0, 28.6), f(0, -1.0, 28.6)], [(0, 0), (7, 0), (7, 15), (0, 15)])
    m = 14
    curve = [(G + 1.0 + 24.5 * i / m, 0.2 + 1.7 * math.sin(math.pi * i / m)) for i in range(m + 1)]
    for (za, da), (zb, db) in zip(curve[:-1], curve[1:]):
        k.face(white, [f(L * 0.35, da, za), f(L - 0.1, da, za), f(L - 0.1, db, zb), f(L * 0.35, db, zb)], f.out(0, 1, 0), smooth=True)
        for s, o in ((L * 0.35, -1), (L - 0.1, 1)):
            k.face(white, [f(s, da, za), f(s, -1, za), f(s, -1, zb), f(s, db, zb)], f.out(o, 0, 0))
    # North-west stair and service block over an open ground floor (LiDAR 28 m).
    q = rect(18.6, 28.9, -17.6, y0)
    k.slab(buff, q, 4.6, 24.8, FLAT, bottom=True)
    k.slab(glass, rect(19.0, 28.5, -17.2, y0), 24.8, 27.6, white)
    k.band(pale, q, 24.4, 24.9, 0.18)
    k.band(dark, q, 4.4, 4.9, 0.1)
    for x in np.linspace(19.1, 28.4, 5):
        k.box(buff, x - 0.45, x + 0.45, -17.6, -16.7, G - 1.5, 4.6)
    p = ccw(q)
    for a, b in zip(p, p[1:] + p[:1]):
        f = Frame(a, b)
        if (a[1] + b[1]) / 2 > -13:
            continue
        n = 5 if f.length > 8 else 2
        for i in range(n):                                                  # full-height strip windows
            s = f.length * (i + 0.5) / n
            k.uvquad(mat('Glass', '4f6468'), [f(s - 0.55, 0.03, 6.2), f(s + 0.55, 0.03, 6.2), f(s + 0.55, 0.03, 23.2), f(s - 0.55, 0.03, 23.2)], [(0, 0), (1, 0), (1, 12), (0, 12)])
            for o in (-0.72, 0.72):
                k.fbox(red, f, s + o - 0.13, s + o + 0.13, 5.4, 23.8, 0, 0.12)
    # Riverside Building: glazed, with a thin oversailing roof and two rust-red drums at the door.
    low = ref['footprints']['way/483169074'][0]
    k.slab(mat('Glass', '6d8688'), [(x, y) for x, y in low], G, 4.7)
    p = ccw(low)
    for a, b in zip(p, p[1:] + p[:1]):
        f = Frame(a, b)
        if f.length > 5:
            for s in steps(0, f.length, 3.2):
                k.fbox(dark, f, max(0, s - 0.08), min(f.length, s + 0.08), G, 4.7, 0, 0.14)
            k.fbox(mat('Concrete', 'b5b2aa'), f, 0, f.length, G, G + 0.7, 0, 0.1)
    roof = rect(35.5, 74.5, -10.6, 24.2)
    k.slab(dark, roof, 5.3, 5.75, FLAT, bottom=True)
    k.band(mat('Plain', '8f979b'), roof, 5.35, 5.7, 0.12)
    for x in steps(40, 73.5, 8.3):
        for y in (-10.0, 23.6):
            k.beam(white, (x, y, G - 0.6), (x, y, 5.3), 0.11, 8)
    k.box(white, 31, 40, -4.5, 6.5, G, 4.9)
    f = Frame((70.85, -8.6), (70.85, 22.5))
    rust = mat('Plain', '8f5546')
    for s in (5.6, 14.6):
        k.fbox(rust, f, s - 2.2, s + 2.2, G - 0.3, 4.9, -0.5, 2.4)
    k.fbox(mat('Plain', 'c9cdce'), f, 7.9, 12.3, 2.5, 4.5, 0.0, 1.7)
    k.text(ink, f, 10.1, 3.1, 'BALTIC', 1.15, 1.73, 0.05)
    k.sprite(mat('Glass', '93aaa9'), f, 8.2, 10.05, G - 0.2, 2.4, 0.4)
    k.sprite(mat('Glass', '93aaa9'), f, 10.15, 12.0, G - 0.2, 2.4, 0.4)


def glasshouse(k: SteelKit, ref) -> None:
    """Foster + Partners, 2004. Shell of flat sheets over four arches, three halls beneath.

    Crest heights and section shape come from LiDAR; +Y faces the river, +X downstream. Each mesh quad
    is one sheet of the shell. The stepped glazing follows photographs of the river front by eye."""
    foot = np.array(ref['footprints']['way/36971484'][0])
    crest = interp([(-57, 29.0), (-53, 29.8), (-49, 30.4), (-45, 31.6), (-41, 33.4), (-37, 35.2), (-33, 36.4), (-29, 36.7), (-25, 36.0), (-21, 34.8), (-17, 35.0), (-13, 36.6), (-9, 38.0), (-5, 38.3), (-1, 37.5), (3, 37.3), (7, 39.0), (11, 41.2), (15, 42.6), (19, 43.0), (23, 42.6), (27, 41.2), (31, 38.9), (35, 36.4), (39, 34.4), (43, 32.8), (47, 31.2), (51, 29.4), (55, 27.6), (58, 26.5)])
    # Section: (distance from crest line, drop below crest) scaled to each bay; the river side bulges, then tucks under.
    north = [(5, 0), (11, 0.35), (16, 1.0), (20.5, 2.1), (25, 3.8), (29, 5.9), (32.6, 8.5), (35.8, 11.6), (38.5, 15.0), (40.8, 18.7), (42.6, 22.5), (43.8, 26.3), (44.4, 30.0), (44.2, 33.5), (43.3, 37.0), (41.9, 40.4)]
    south = [(5, 0), (1, 0.1), (-4, 0.45), (-9, 1.15), (-14, 2.2), (-19, 3.6), (-24, 5.3), (-29, 7.4), (-34, 10.0), (-39, 13.0), (-44, 16.6), (-49, 20.6), (-54.3, 25.5)]
    ground = interp([(-56, 10.3), (-25, 9.4), (0, 7.6), (18, 6.0), (30, 3.6), (38, 1.2), (47, -1.5)])

    def cut(axis: int, at: float, side: int) -> float:
        hits = [a[1 - axis] + (b[1 - axis] - a[1 - axis]) * (at - a[axis]) / (b[axis] - a[axis]) for a, b in zip(foot, np.roll(foot, -1, axis=0)) if (a[axis] > at) != (b[axis] > at)]
        return (min if side < 0 else max)(hits) if hits else math.nan
    vs = np.linspace(-54, 46, 101)
    we = np.array([(cut(1, v, -1), cut(1, v, 1)) for v in vs])
    we[vs < -41, 0] = np.interp(vs[vs < -41], [-54, -41], [-50.6, -51.4])     # west arch line, past the leg
    we[vs < -51, 1] = 36.7
    we[vs > 36, 0] = -54.0
    we[vs > 32, 1] = np.interp(vs[vs > 32], [32, 46], [54.0, 46.0])
    W, E = (lambda v: float(np.interp(v, vs, we[:, 0]))), (lambda v: float(np.interp(v, vs, we[:, 1])))
    A = 64
    rng = random.Random(4)
    cols = []
    reach = lambda u: float(np.interp(u, [-55, -45, -29, -17, -7, 4, 22, 40, 52], [40, 40.5, 44.2, 41.6, 44.0, 42.4, 46.4, 40.5, 35]))  # noqa: E731  outline of the river front
    scallop = lambda u: cut(0, min(max(u, -51.0), 36.0), -1)  # noqa: E731
    for i in range(A + 1):
        a = i / A
        at = lambda v: W(v) + (E(v) - W(v)) * a  # noqa: E731
        s = -40.0
        for _ in range(12):                                                # where this rib meets the scalloped south edge
            s = 0.5 * s + 0.5 * scallop(at(s))
        rib = []
        smax = 5 - s
        for j, t in enumerate(np.linspace(0, 1, 23)):                       # south eave up to the crest
            v = s + smax * t
            u = at(v)
            rib.append((u, v, crest(u) - float(np.interp(v, [p[0] for p in south[::-1]], [p[1] for p in south[::-1]])) * (crest(u) - 2) / 41))
        L = np.r_[0, np.cumsum([math.dist(p, q) for p, q in zip(north[:-1], north[1:])])]
        for t in np.linspace(0, L[-1], 29)[1:]:                             # crest down the river face
            v0, d = np.interp(t, L, [p[0] for p in north]), np.interp(t, L, [p[1] for p in north])
            u = at(min(46, v0))
            r = reach(u)
            v = 5 + (v0 - 5) * (r - 5) / 39.4
            h = crest(u) - d * (crest(u) - 1.4) / 40.4
            rib.append((u, v, h))
        cols.append(rib)
    R = len(cols[0]) - 1
    tints = ['cfd4d8', 'bcc4ca', 'dadfe2', 'a9b3ba', 'c6ccd1', 'e4e7e9']
    panes = ['71888c', '86a0a1', '5c7075', '93aeb0']
    under = mat('Plain', '8d9599')

    def glazed(i: int, j: int) -> bool:
        """Stepped openings on the river face: a base band and one ziggurat per hall."""
        if j < 25:
            return False
        u = cols[i][38][0]
        up = (R - j) / (R - 25)                                            # 0 at the base, 1 near the crest
        if up < 0.24:
            return -46 < u < 53
        for c, half, flat, peak in ((24.0, 21.0, 5.5, 0.76), (-5.5, 11.0, 1.3, 0.80), (-32.0, 12.0, 1.5, 0.80)):
            d = abs(u - c)
            step = 0.0 if d <= flat else math.floor((d - flat) / 2.4) * 2.4 / (half - flat)
            if d < half and up < peak - (peak - 0.24) * min(1, step):
                return True
        return False
    for i in range(A):
        for j in range(R):
            q = [cols[i][j], cols[i + 1][j], cols[i + 1][j + 1], cols[i][j + 1]]
            g = glazed(i, j)
            m = mat('Glass', rng.choice(panes)) if g else mat('Panel', rng.choice(tints))
            n = np.cross(np.subtract(q[1], q[0]), np.subtract(q[3], q[0]))
            if n[2] < 0 and j < 44 or (j >= 44 and n[1] < 0):
                q = [q[0], q[3], q[2], q[1]]
            uv = [(0, 0), (1, 0), (1, 1), (0, 1)]
            k.uvquad(m, q, uv)
            if j < 25 or i < 3 or i > A - 4:                                # soffit seen under the eaves and end arches
                c = np.mean(q, axis=0)
                inn = [tuple(np.array(p) + (0, (5 - p[1]) * 0.012, -0.55)) for p in q]
                k.face(under, inn[::-1], (0, 0, -1))
    # Rims of the end arches and of the south scallops: a deep pale edge beam.
    rim = mat('Panel', 'e2e6e8')
    for i, o in ((0, -1), (A, 1)):
        for p, q in zip(cols[i][:-1], cols[i][1:]):
            k.face(rim, [p, q, (q[0], q[1], q[2] - 0.95), (p[0], p[1], p[2] - 0.95)], (o, 0, 0))
        for j in range(1, R, 1):                                            # ribs across the rim
            x, y, z = cols[i][j]
            k.strut(under, (x + o * 0.03, y, z), (x + o * 0.03, y, z - 0.95), 0.1, 0.12, (0, 1, 0))
    for i in range(A):
        p, q = cols[i][0], cols[i + 1][0]
        k.face(rim, [p, q, (q[0], q[1], q[2] - 0.8), (p[0], p[1], p[2] - 0.8)], (0, -1, 0))
    # Four legs of the primary arches reach the ground on the landward side.
    steel, wall = mat('Plain', 'c9ced1'), mat('Glass', '8b9fa3')
    for u, v in ((-50.4, -42.0), (-21.6, -48.8), (-2.2, -54.0), (36.2, -51.6)):
        i = min(range(A + 1), key=lambda c: math.hypot(cols[c][0][0] - u, cols[c][0][1] - v))
        p = cols[i][0]
        k.beam(steel, (p[0], p[1] + 1.2, p[2] - 0.5), (u, v - 0.8, ground(v) - 1.5), 0.55, 10, 0.4)
    # End walls: frameless glass set back under the arch, with leaning props outside.
    for i, o in ((3, -1), (A - 3, 1)):
        rib = cols[i]
        for p, q in zip(rib[:-1], rib[1:]):
            if q[1] <= p[1] + 1e-6:
                continue
            ga, gb = ground(p[1]) - 1.5, ground(q[1]) - 1.5
            m = max(1, round((p[2] - ga) / 2.4))
            pts, uv = [(p[0], p[1], ga), (q[0], q[1], gb), (q[0], q[1], q[2] - 0.4), (p[0], p[1], p[2] - 0.4)], [(0, 0), (1, 0), (1, m), (0, m)]
            k.uvquad(wall, pts if o > 0 else pts[::-1], uv if o > 0 else uv[::-1])
        for v in (-30, -14, 2, 17):
            j = min(range(len(cols[i])), key=lambda c: abs(cols[i][c][1] - v) + (100 if c > 40 else 0))
            e = cols[0 if o < 0 else A][min(j + 3, R)]
            k.beam(steel, (cols[i][j][0] + o * 0.9, v, ground(v) - 1), (e[0] - o * 0.6, e[1], e[2] - 1.0), 0.2, 8)
        # The halls show behind the glass as pale bands: floor edges of the concourse galleries.
        for z in (12.5, 17.5, 22.5):
            run = [p for p in rib if p[2] > z + 1 and ground(p[1]) < z - 1]
            for p, q in zip(run[:-1], run[1:]):
                k.strut(mat('Plain', 'dfe2e0'), (p[0] + o * 0.06, p[1], z), (q[0] + o * 0.06, q[1], z), 0.1, 0.35, (1, 0, 0))
    # South front: glass between the arch legs, entrance doors in each bay, and the hall drums rising behind.
    for i in range(A):
        p, q = cols[i][0], cols[i + 1][0]
        p, q = (p[0], p[1] + 2.4, p[2] - 0.7), (q[0], q[1] + 2.4, q[2] - 0.7)
        g = ground(p[1]) - 1.5
        if p[2] < g + 2 or math.dist(p[:2], q[:2]) < 0.05:
            continue
        m = max(1, round((p[2] - g) / 2.4))
        k.uvquad(wall, [(p[0], p[1], g), (q[0], q[1], g), q, p], [(0, 0), (1, 0), (1, m), (0, m)])
        if i % 4 == 0:
            k.strut(steel, (p[0], p[1] - 0.15, g), (p[0], p[1] - 0.15, p[2]), 0.14, 0.3)
    for u, v in ((-36, -28.2), (-9, -39.5), (20, -55.2)):
        k.box(mat('Concrete', 'b7b3aa'), u - 3.6, u + 3.6, v - 1.2, v + 2.6, 8, 12.9)
        for s in (-1, 1):
            k.sprite(mat('Glass', '93aaa9'), Frame((u - 3.0, v - 1.25), (u + 3.0, v - 1.25)), 3 + s * 1.4 - 1.3, 3 + s * 1.4 + 1.3, 9.2, 12.2, 0.02)
        k.box(steel, u - 4.4, u + 4.4, v - 3.4, v + 2.6, 12.9, 13.2)
    # Plinth under the river front, following the wavy base, and the concourse terrace.
    base = [c[-1] for c in cols]
    stone, rail = mat('Concrete', 'aaa598'), mat('Plain', '39508f')
    for p, q in zip(base[:-1], base[1:]):
        k.face(stone, [(p[0], p[1] + 0.25, -9), (q[0], q[1] + 0.25, -9), (q[0], q[1] + 0.25, q[2] + 0.15), (p[0], p[1] + 0.25, p[2] + 0.15)], (0, 1, 0))
        k.face(stone, [(p[0], p[1] + 0.25, p[2] + 0.15), (q[0], q[1] + 0.25, q[2] + 0.15), (q[0], q[1] - 1, q[2] + 0.15), (p[0], p[1] - 1, p[2] + 0.15)], (0, 0, 1))
    for i in range(0, A + 1):                                                 # glazing mullions down the lower river face
        c = cols[i]
        for j in range(R - 7, R):
            if glazed(min(i, A - 1), j):
                k.strut(steel, tuple(np.array(c[j]) + (0, 0.06, 0)), tuple(np.array(c[j + 1]) + (0, 0.06, 0)), 0.09, 0.09, (1, 0, 0))
    for z in (6.2, 10.4, 14.6):                                               # concourse floors read through the glass
        for a, b in zip(cols[4:A - 4], cols[5:A - 3]):
            pt = lambda c: next(tuple(np.array(p) + (np.array(q) - p) * ((z - p[2]) / (q[2] - p[2])) + (0, 0.05, 0)) for p, q in zip(c[25:-1], c[26:]) if (p[2] - z) * (q[2] - z) <= 0)  # noqa: E731
            k.strut(mat('Plain', 'cfd6d3'), pt(a), pt(b), 0.08, 0.26, (0, 1, 0))
