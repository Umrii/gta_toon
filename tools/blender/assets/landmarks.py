"""Hero landmarks, built in the local frames of data/processed/landmark_refs.json.

Footprints, positions and overall heights come from OSM and Environment Agency LiDAR; detail such as
window spacing, mouldings and statues is modelled by eye from general knowledge of each building and is
not a measured survey. Local frame: +X along the reference heading, +Y to its left, Z above the base.
"""
from __future__ import annotations

import math

import numpy as np

from assets.bridges import high_level_bridge, millennium_bridge, swing_bridge, tyne_bridge
from assets.old_town import castle_keep, cathedral, greys_monument
from assets.quayside import baltic, glasshouse
from tyne_bpy.kit import Frame, Kit, ccw, mat, rect

ST, TR, DK = 'c4a677', 'd2bd98', 'a38e70'      # Newcastle sandstone, dressed, weathered
ASH, TRIM, SLATE, LEAD, FLAT = mat('Ashlar', ST), mat('Trim', TR), mat('Slate', '6f7680'), mat('Metal', '7c858b'), mat('FlatRoof', '8d8b86')


def grid(ref) -> tuple[np.ndarray, float, float, float]:
    g = ref['grid']
    return np.array([[np.nan if v is None else v for v in r] for r in g['rows']], float), g['u0'], g['v0'], g['step']


def theatre_royal(k: Kit, ref) -> None:
    """Green brothers' front: six giant Corinthian columns, entablature and pediment over the pavement."""
    poly = ref['footprints']['way/142322456'][0]
    # The mapped projection (u 0..14.5, v -3.8..0) is the portico; the body starts at the building line.
    body = [p for p in poly if p[1] > -1]
    top, eave = 16.4, 13.2
    front = [p for p in ccw([(-14.19, 0.0), (-15.0, 18.0), (18.6, 18.0), (21.34, 0.84)])]
    rear = [(-14.9, 18.0), (-15.41, 29.37), (-3.6, 29.68), (-4.46, 64.15), (-16.26, 63.83), (-16.54, 71.7), (14.47, 72.32), (16.76, 52.59), (19.8, 18.0)]
    brick = mat('Brick', '97644f')
    k.slab(ASH, front, -1.5, eave, FLAT)
    k.slab(brick, rear, -1.5, 16.2, SLATE)
    k.slab(brick, rect(-3.0, 13.5, 31.0, 41.5), 16.2, 20.6, FLAT)                    # fly tower, LiDAR ~20.7 m
    k.slab(brick, rect(-15.2, -3.0, 32.0, 49.0), 16.2, 20.6, FLAT)
    a, b = (-14.19, 0.0), (21.34, 0.84)
    f = Frame(a, b)
    for z0, z1, o in ((-1.5, 0.7, 0.12), (4.6, 5.0, 0.18), (eave - 1.0, eave - 0.6, 0.3), (eave - 0.6, eave, 0.65)):
        k.fbox(TRIM, f, 0, f.length, z0, z1, 0, o)
    k.fbox(TRIM, f, 0, f.length, eave, eave + 1.0, -0.45, 0.0)
    pc = 14.19 + 7.3                                                                  # portico centre along the front
    for i in range(int(f.length // 2.75)):
        s = 1.6 + i * 2.75
        if s > f.length - 1.2:
            break
        inside = abs(s - pc) < 7.4
        k.sprite(mat('PanelDoor' if inside else 'ShopWindow', '4a2f22'), f, s - 0.75, s + 0.75, 0.3 if inside else 0.9, 3.7, 0.06)
        k.fbox(TRIM, f, s - 1.0, s + 1.0, 3.85, 4.1, 0, 0.3)
        k.window(f, s, 1.25, 5.9, 8.5, mat('Sash66', 'ffffff'), TRIM, 'pediment')
        k.window(f, s, 1.15, 9.7, 11.3, mat('Sash22', 'ffffff'), TRIM)
        if not inside:
            k.fbox(TRIM, f, s + 1.1, s + 1.65, 5.0, eave - 1.0, 0, 0.2)
    x0, x1, y0 = 0.1, 14.5, -3.6
    for i in range(3):                                                                # steps
        k.box(TRIM, x0 - 0.3 + i * 0.1, x1 + 0.3 - i * 0.1, y0 - 0.5 + i * 0.3, 0.6, -1.2 + i * 0.15, 0.0 + i * 0.12)
    n = 6
    for i in range(n):
        x = x0 + 0.75 + (x1 - x0 - 1.5) * i / (n - 1)
        k.column(TRIM, x, y0 + 0.7, 0.24, 11.0, 0.56, 18, 'corinthian')
        if i in (0, n - 1):
            k.column(TRIM, x, -0.35, 0.24, 11.0, 0.5, 12, 'corinthian')
    for z0, z1, o in ((11.0, 11.7, 0.0), (11.7, 12.5, -0.05), (12.5, 12.8, 0.3), (12.8, 13.15, 0.6)):
        k.box(TRIM, x0 - o, x1 + o, y0 - o, 1.0, z0, z1)
    for i in range(24):                                                               # dentils
        x = x0 + (x1 - x0) * (i + 0.5) / 24
        k.box(TRIM, x - 0.14, x + 0.14, y0 - 0.25, y0, 12.52, 12.78)
    h, z, xm = 3.35, 13.15, (x0 + x1) / 2                                             # pediment apex 16.5 m
    k.uvquad(ASH, [(x0, y0 + 0.25, z), (x1, y0 + 0.25, z), (xm, y0 + 0.25, z + h - 0.3)], [(x0, z), (x1, z), (xm, z + h)])
    for sx in (-1, 1):
        e = x0 - 0.6 if sx < 0 else x1 + 0.6
        o = (sx * h, 0, (x1 - x0) / 2)
        k.face(TRIM, [(e, y0 - 0.6, z), (xm, y0 - 0.6, z + h), (xm, y0 - 0.6, z + h - 0.5), (e - sx * 1.3, y0 - 0.6, z)], (0, -1, 0))
        k.face(TRIM, [(e - sx * 1.3, y0 - 0.6, z), (xm, y0 - 0.6, z + h - 0.5), (xm, y0 + 0.3, z + h - 0.5), (e - sx * 1.3, y0 + 0.3, z)], tuple(-v for v in o))
        k.quad(LEAD, (e, y0 - 0.6, z), (xm, y0 - 0.6, z + h), (xm, 4.5, z + h), (e, 4.5, z), o)
    # Royal arms in the tympanum, reduced to a shield, crown and supporting scrolls in relief.
    k.beam(TRIM, (xm, y0 + 0.3, z + 1.2), (xm, y0 + 0.05, z + 1.2), 0.8, 20, caps=True)
    k.beam(ASH, (xm, y0 + 0.1, z + 1.2), (xm, y0, z + 1.2), 0.6, 20, caps=True)
    k.wedge(TRIM, xm, z + 2.05, z + 2.4, 0.5, 0.8, -y0 - 0.3, -y0 - 0.05, -y0)
    for q in (-1, 1):
        k.beam(TRIM, (xm + q * 0.75, y0 + 0.15, z + 1.7), (xm + q * 1.7, y0 + 0.15, z + 0.85), 0.2, 8, 0.28)
        k.beam(TRIM, (xm + q * 1.7, y0 + 0.15, z + 0.85), (xm + q * 3.2, y0 + 0.15, z + 0.35), 0.28, 8, 0.1)
    k.box(TRIM, xm - 0.5, xm + 0.5, y0 - 0.3, y0 + 0.6, z + h - 0.1, z + h + 0.7)
    _ = body, top


def central_station(k: Kit, ref) -> None:
    """Dobson's front range, Prosser's portico and the curved train sheds (roof profile from LiDAR)."""
    H, u0, v0, st = grid(ref)
    cx, cy = 12.0, 268.0                                          # centre of the mapped curve of the platform wall
    foot = [np.array(r) for r in ref['footprints']['way/28872801'][:1]][0]

    # --- portico: seven bays to the street, open to walk through
    x0, x1, y0, y1, top = -16.0, 47.9, 0.0, 17.6, 14.9
    f = Frame((x0, y0), (x1, y0))
    bay = f.length / 7
    k.arcade(ASH, f, -1, top - 1.6, [(bay * (i + 0.5), 5.7, 7.2) for i in range(7)], 1.5, 12, TRIM)
    for a, b in (((x0, y1), (x0, y0)), ((x1, y0), (x1, y1))):
        k.arcade(ASH, Frame(a, b), -1, top - 1.6, [(4.6, 5.2, 7.2), (12.9, 5.2, 7.2)], 1.5, 12, TRIM)
    box = rect(x0, x1, y0, y1)
    for i in range(8):                                            # paired pilasters between the arches
        for q in (-0.75, 0.75):
            s = min(max(bay * i + q, 0.5), f.length - 0.5)
            k.fbox(TRIM, f, s - 0.42, s + 0.42, 0.9, 11.9, 0, 0.45)
            k.fbox(TRIM, f, s - 0.58, s + 0.58, 11.9, 12.7, 0, 0.6)
            k.fbox(TRIM, f, s - 0.6, s + 0.6, -1, 0.9, 0, 0.62)
    for i in range(7):
        k.fbox(TRIM, f, bay * (i + 0.5) - 0.45, bay * (i + 0.5) + 0.45, 9.6, 11.4, 0, 0.35)      # keystones
    k.slab(ASH, box, top - 1.6, top, LEAD)
    for z0, z1, o in ((top - 1.9, top - 1.4, 0.5), (top - 0.5, top - 0.2, 0.7), (top - 0.2, top, 1.05)):
        k.band(TRIM, box, z0, z1, o)
    k.band(TRIM, box, top, top + 1.5, 0.25)
    k.slab(TRIM, rect(x0 + 24, x1 - 24, y0 - 0.2, y0 + 1.2), top, top + 3.0)
    k.beam(mat('Trim', 'f0ede2'), (15.95, y0 - 0.25, top + 1.6), (15.95, y0 - 0.32, top + 1.6), 1.05, 24, caps=True)     # clock
    for a, r in ((math.radians(60), 0.8), (math.radians(200), 0.55)):
        k.beam(mat('Metal', '17191b'), (15.95, y0 - 0.35, top + 1.6), (15.95 + r * math.sin(a), y0 - 0.35, top + 1.6 + r * math.cos(a)), 0.05, 4)
    soff = mat('Trim', 'b9ad95')
    k.quad(soff, (x0, y0, top - 1.62), (x1, y0, top - 1.62), (x1, y1, top - 1.62), (x0, y1, top - 1.62), (0, 0, -1))

    # --- long front range either side and behind the portico
    front = [(-76.1, 16.3), (-62.9, 17.0), (-16.0, 17.6), (47.9, 17.6), (94.2, 18.3), (111.0, 20.0), (111.0, 36.0), (75.7, 33.5), (32.6, 30.0), (-3.3, 29.5), (-42.1, 34.0), (-74.6, 34.9)]
    k.slab(ASH, front, -1, 13.6, SLATE)
    for z0, z1, o in ((-1, 1.0, 0.18), (6.3, 6.7, 0.2), (12.4, 12.8, 0.3), (12.8, 13.3, 0.75), (13.3, 14.4, 0.1)):
        k.band(TRIM, front, z0, z1, o)
    for a, b in (((-62.9, 17.0), (-16.0, 17.6)), ((47.9, 17.6), (94.2, 18.3))):
        g = Frame(a, b)
        n = int(g.length // 5.4)
        for i in range(n):
            s = g.length * (i + 0.5) / n
            k.fbox(TRIM, g, s - 1.75, s + 1.75, 0.4, 5.9, 0, 0.14)
            k.sprite(mat('Sash66', 'ffffff'), g, s - 1.35, s + 1.35, 0.9, 5.6, 0.17)
            k.window(g, s, 1.5, 7.9, 10.9, mat('Sash66', 'ffffff'), TRIM, 'flat')
            for q in (-2.45, 2.45):
                k.fbox(TRIM, g, s + q - 0.22, s + q + 0.22, 1.0, 12.4, 0, 0.22)
    for i in range(7):                                             # doors to the concourse behind the portico
        g = Frame((x0, 17.6), (x1, 17.6))
        s = bay * (i + 0.5)
        k.fbox(TRIM, g, s - 2.3, s + 2.3, 0, 8.6, 0, 0.15)
        k.sprite(mat('ShopDoor' if i % 2 else 'ShopWindow', '27343a'), g, s - 1.9, s + 1.9, 0.05, 4.4, 0.24)
        k.sprite(mat('Sash66', 'ffffff'), g, s - 1.9, s + 1.9, 4.6, 8.3, 0.24)

    # --- train sheds: one curved surface whose cross-section is the median LiDAR height at each radius
    inside_prev = None
    poly = foot

    def contains(x: float, y: float) -> bool:
        c = False
        for (xa, ya), (xb, yb) in zip(poly, np.roll(poly, -1, axis=0)):
            if (ya > y) != (yb > y) and x < (xb - xa) * (y - ya) / (yb - ya) + xa:
                c = not c
        return c

    def h(x: float, y: float) -> float:
        i, j = int(round((y - v0) / st)), int(round((x - u0) / st))
        return float(H[i, j]) if 0 <= i < H.shape[0] and 0 <= j < H.shape[1] else math.nan

    radii = np.arange(232.0, 158.0, -1.5)
    spans, prof = [], []
    for r in radii:
        angs = [a for a in np.arange(-0.62, 0.62, 0.006) if contains(cx + r * math.sin(a), cy - r * math.cos(a))]
        spans.append((min(angs), max(angs)))
        prof.append(np.nanmedian([h(cx + r * math.sin(a), cy - r * math.cos(a)) for a in angs]))
    prof = np.convolve(np.pad(prof, 1, 'edge'), [0.25, 0.5, 0.25], 'valid')
    n = 46
    P = lambda i, t, z: (cx + radii[i] * math.sin(t), cy - radii[i] * math.cos(t), z)  # noqa: E731
    lo, hi = np.array(spans).T
    lo, hi = (np.convolve(np.pad(v, 2, 'edge'), np.ones(5) / 5, 'valid') for v in (lo, hi))
    glass, roof = mat('Casement', '9fb4bd'), mat('Metal', '9aa2a4')
    dark = mat('Metal', '4d5a56')
    for i in range(len(radii) - 1):
        z0, z1 = float(prof[i]), float(prof[i + 1])
        crest = z0 > 11.3 and z1 > 11.3
        for j in range(n):
            t0, t1 = [lo[i] + (hi[i] - lo[i]) * (j + q) / n for q in (0, 1)]
            s0, s1 = [lo[i + 1] + (hi[i + 1] - lo[i + 1]) * (j + q) / n for q in (0, 1)]
            q = [P(i, t0, z0), P(i, t1, z0), P(i + 1, s1, z1), P(i + 1, s0, z1)]
            m = dark if j % 4 == 0 else roof
            if crest and j % 4:
                k.uvquad(glass, q, [(0, 0), (1, 0), (1, 1), (0, 1)])
            else:
                k.face(m, q, (0, 0, 1))
            k.face(mat('Metal', '71807a'), [(x, y, z - 0.25) for x, y, z in q], (0, 0, -1))
        for t, tt, o in ((lo[i], lo[i + 1], -1), (hi[i], hi[i + 1], 1)):      # glazed gable screens over open platforms
            a, b = P(i, t, z0), P(i + 1, tt, z1)
            k.face(mat('Metal', '5f7178'), [a, b, (b[0], b[1], 6.2), (a[0], a[1], 6.2)], (o, 0, 0))
    for i in range(0, len(radii), 8):                               # shed columns
        for j in range(0, n + 1, 5):
            t = lo[i] + (hi[i] - lo[i]) * j / n
            x, y, z = P(i, t, float(prof[i]))
            k.beam(mat('Metal', '3f5a4e'), (x, y, -0.5), (x, y, z), 0.16, 6)
    # Platforms follow the curve; their positions are indicative, not surveyed.
    deck, edge = mat('Paving', 'b7b2a6'), mat('Paint', 'e8c84a')
    for r0, r1 in ((226.0, 218.0), (208.0, 200.0), (190.0, 182.0), (172.0, 164.0)):
        a0, a1 = max(np.interp(q, radii[::-1], lo[::-1]) for q in (r0, r1)), min(np.interp(q, radii[::-1], hi[::-1]) for q in (r0, r1))
        Q = lambda r, t, z: (cx + r * math.sin(t), cy - r * math.cos(t), z)  # noqa: E731
        for j in range(24):
            t0, t1 = a0 + (a1 - a0) * j / 24, a0 + (a1 - a0) * (j + 1) / 24
            k.face(deck, [Q(r0, t0, 1.0), Q(r0, t1, 1.0), Q(r1, t1, 1.0), Q(r1, t0, 1.0)], (0, 0, 1))
            for r, e, o in ((r0, r0 - 0.6, -1), (r1, r1 + 0.6, 1)):
                k.face(edge, [Q(e, t0, 1.01), Q(e, t1, 1.01), Q(e - 0.1 * -o, t1, 1.01), Q(e - 0.1 * -o, t0, 1.01)], (0, 0, 1))
                k.face(mat('Brick', '8c7f70'), [Q(r, t0, -0.6), Q(r, t1, -0.6), Q(r, t1, 1.0), Q(r, t0, 1.0)], (0, o, 0))
        for t, o in ((a0, -1), (a1, 1)):
            k.face(mat('Brick', '8c7f70'), [Q(r0, t, -0.6), Q(r1, t, -0.6), Q(r1, t, 1.0), Q(r0, t, 1.0)], (o, 0, 0))
    # --- straight southern sheds, LiDAR heights
    for ya, yb in ((108.5, 119.0), (119.0, 131.3)):
        ym, vals = (ya + yb) / 2, [h(x, (ya + yb) / 2) for x in range(-45, 85, 6)]
        ridge = float(np.nanmedian(vals))
        e = ridge - 3.0
        box = rect(-52.5, 88.5, ya, yb)
        k.slab(mat('Brick', 'a9977a'), box, -1, e, walls=True)
        k.quad(roof, (-52.5, ya, e), (88.5, ya, e), (88.5, ym, ridge), (-52.5, ym, ridge), (0, -1, 3))
        k.quad(roof, (-52.5, yb, e), (88.5, yb, e), (88.5, ym, ridge), (-52.5, ym, ridge), (0, 1, 3))
        for x, o in ((-52.5, -1), (88.5, 1)):
            k.face(mat('Brick', 'a9977a'), [(x, ya, e), (x, yb, e), (x, ym, ridge)], (o, 0, 0))
    # --- west and east wings
    for poly_, z in (([(-109.5, 41.4), (-120.4, 45.1), (-112.5, 68.3), (-96.4, 62.5), (-86, 60), (-76, 36), (-107.9, 35.9)], 8.6),
                     ([(111.2, 21.5), (168.8, 20.4), (165.9, 65.8), (155.7, 65), (143, 35), (136.9, 35.1), (112, 36)], 7.6),
                     ([(114.5, 47.4), (136.9, 35.1), (150.4, 65.8), (125.7, 95.8), (102.5, 78.6), (111, 58)], 9.2)):
        k.slab(ASH, poly_, -1, z, SLATE)
        k.band(TRIM, poly_, z - 0.5, z + 0.3, 0.25)
        p = ccw(poly_)
        for a, b in zip(p, p[1:] + p[:1]):
            if math.dist(a, b) > 8:
                k.windows(Frame(a, b), [(1.4, 4.4)], 4.0, 1.5, mat('Sash66', 'ffffff'), TRIM)
    _ = inside_prev


def civic_centre(k: Kit, ref) -> None:
    """1960s city hall: 13 m ranges round a garth, 42 m office slab, lantern tower and council chamber drum."""
    P, D = mat('Trim', 'e2ddcf'), mat('Concrete', 'b3aea2')
    slate, cu = mat('Slate', '5a636b'), mat('Metal', '6fa590')
    glass, curtain = mat('Casement', 'ffffff'), mat('Curtain', '6d7f88')
    ranges = [
        rect(-59.0, -40.5, -49.4, 42.8), rect(-59.0, 7.1, -66.4, -49.4), rect(7.1, 15.4, -66.2, -52.0),
        rect(-40.5, 16.6, 24.5, 42.5), rect(28.5, 80.0, 18.0, 41.7), rect(16.6, 28.5, 27.0, 48.0),
    ]
    for r in ranges:
        k.slab(P, r, -2.4, 12.6, FLAT)
        k.band(P, r, 12.1, 13.1, 0.35)
        k.band(slate, r, -2.4, 0.9, 0.06)
        p = ccw(r)
        for a, b in zip(p, p[1:] + p[:1]):
            f = Frame(a, b)
            if f.length < 6:
                continue
            k.windows(f, [(1.5, 4.0), (5.2, 7.7), (8.9, 11.4)], 2.4, 1.5, glass, None)
            n = int((f.length - 1.0) // 2.4)
            for i in range(n + 1):
                s = f.length / 2 + (i - n / 2) * 2.4
                k.fbox(P, f, s - 0.16, s + 0.16, 0.9, 12.1, 0, 0.42)
    # Office slab: 12 storeys of vertical fins between solid ends, LiDAR parapet 41.7 m, wings 37.6 m.
    tower = rect(15.4, 30.6, -66.0, 17.5)
    k.slab(P, tower, -2.4, 37.6, FLAT)
    k.slab(D, rect(18.4, 27.6, -65.5, 17.0), 37.6, 41.7, FLAT)
    for x, y0, y1 in ((30.6, -66.0, 17.5), (15.4, 17.5, -66.0)):
        f = Frame((x, y0), (x, y1))
        n = int(f.length // 1.75)
        for s0 in range(12):
            z = 1.6 + s0 * 2.98
            k.uvquad(curtain, [f(1.0, 0.05, z), f(f.length - 1, 0.05, z), f(f.length - 1, 0.05, z + 1.9), f(1.0, 0.05, z + 1.9)], [(0, 0), (n / 2, 0), (n / 2, 1), (0, 1)])
        for i in range(n + 1):
            s = 1.0 + (f.length - 2.0) * i / n
            k.fbox(P, f, s - 0.14, s + 0.14, 0.6, 37.6, 0, 0.5)
        k.fbox(P, f, 0, f.length, 36.6, 38.3, 0, 0.6)
    # Lantern tower at the north end of the slab: shaft to 47.8 m, copper lantern to 62.7 m.
    shaft = rect(16.0, 30.0, 13.5, 27.5)
    k.slab(P, shaft, -2.4, 47.8, FLAT)
    p = ccw(shaft)
    for a, b in zip(p, p[1:] + p[:1]):
        f = Frame(a, b)
        for i in range(9):
            s = 1.0 + 12.0 * i / 8
            k.fbox(P, f, s - 0.25, s + 0.25, 0.5 if i in (0, 8) else 38.5, 47.2, 0, 0.45)
        for i in range(8):
            s = 1.75 + 12.0 * i / 8
            k.fbox(mat('Metal', '2f3a3f'), f, s - 0.45, s + 0.45, 39.0, 46.4, 0, 0.08)
    k.band(P, shaft, 47.2, 48.2, 0.5)
    cx, cy = 23.0, 20.5
    for r, z0, z1 in ((5.6, 47.8, 50.2), (4.6, 50.2, 53.0)):
        k.slab(cu, rect(cx - r, cx + r, cy - r, cy + r), z0, z1)
    for i in range(8):                                             # open lantern
        a = math.pi / 8 + i * math.pi / 4
        k.beam(cu, (cx + 3.9 * math.cos(a), cy + 3.9 * math.sin(a), 53.0), (cx + 3.4 * math.cos(a), cy + 3.4 * math.sin(a), 59.0), 0.28, 6)
    k.lathe(cu, cx, cy, 53.0, [(2.4, 0), (2.4, 5.8)], 12, caps=False)
    k.lathe(cu, cx, cy, 59.0, [(4.3, 0), (4.3, 0.6), (3.2, 1.0), (1.9, 2.3), (0.5, 3.4), (0.12, 3.9), (0.1, 6.0)], 16)
    for qx in (-1, 1):
        for qy in (-1, 1):                                         # sea-horse heads at the corners of the crown
            b = (cx + qx * 4.9, cy + qy * 4.9)
            pts = [(b[0], b[1], 50.2), (b[0] + qx * 0.5, b[1] + qy * 0.5, 51.8), (b[0] + qx * 0.2, b[1] + qy * 0.2, 53.2), (b[0] + qx * 0.7, b[1] + qy * 0.7, 54.0), (b[0] + qx * 1.4, b[1] + qy * 1.4, 53.6)]
            for (p0, p1), r in zip(zip(pts[:-1], pts[1:]), (0.55, 0.5, 0.42, 0.34)):
                k.beam(cu, p0, p1, r, 7, r * 0.85, caps=True)
    # Council chamber drum on the mapped circle: LiDAR 13.2 m rim, 16.5 m centre.
    dx, dy, R = 22.8, 58.7, 11.4
    k.lathe(P, dx, dy, -2.4, [(R - 0.9, 0), (R - 0.9, 5.4), (R, 5.6), (R, 15.3)], 40, caps=False)
    k.lathe(cu, dx, dy, 12.9, [(R + 0.25, 0), (R + 0.25, 0.4), (R * 0.55, 1.4), (R * 0.5, 3.0), (0.4, 3.7)], 40)
    for i in range(40):
        a = 2 * math.pi * i / 40
        k.obox(P, (dx + (R + 0.12) * math.cos(a), dy + (R + 0.12) * math.sin(a), 8.1), (0.5, 0.26, 9.4), a)
        b = a + math.pi / 40
        k.obox(mat('Metal', '39454b'), (dx + (R - 0.88) * math.cos(b), dy + (R - 0.88) * math.sin(b), 1.6), (0.12, 1.2, 3.4), b)


LANDMARKS = {f.__name__: f for f in (greys_monument, theatre_royal, central_station, civic_centre, baltic, millennium_bridge, glasshouse, tyne_bridge, swing_bridge, high_level_bridge, cathedral, castle_keep)}
VERSION = '2.0.0'
