"""Grey's Monument, St Nicholas's Cathedral and the Castle Keep. Plans and heights: OSM and LiDAR;
architectural detail from photographs (docs/visual-research/landmark-reference-library.md)."""
from __future__ import annotations

import math

import numpy as np

from tyne_bpy.kit import Frame, ccw, mat, rect
from tyne_bpy.steel import SteelKit, steps

IRON, LEAD, FLAT = mat('Plain', '2f3436'), mat('Metal', '858c90'), mat('FlatRoof', '8d8b86')


def greys_monument(k: SteelKit, ref) -> None:
    """Fluted Roman Doric column, 41 m overall, statue 4 m, shaft 3.02 m across (published figures).
    Heights between are scaled from an elevation photograph. South is -Y."""
    ash, trim, pale = mat('Ashlar', 'b09a78'), mat('Trim', 'bda785'), mat('Trim', 'd9d2c1')
    gold = mat('Plain', 'd2a43c')
    # Stepped base and pedestal: plinth, die with sunk panels, deep cornice.
    for i, (a, z0, z1) in enumerate(((5.6, -1.0, 0.22), (5.0, 0.22, 0.44))):
        k.box(mat('Kerb', 'b7ae9d'), -a, a, -a, a, z0, z1)
    k.slab(ash, rect(-3.35, 3.35, -3.35, 3.35), 0.44, 2.7, trim)
    pl = rect(-3.2, 3.2, -3.2, 3.2)
    k.band(trim, pl, 2.7, 3.0, 0.1)
    k.band(trim, rect(-2.75, 2.75, -2.75, 2.75), 3.0, 3.35, 0.3)
    k.band(trim, rect(-2.6, 2.6, -2.6, 2.6), 3.35, 3.65, 0.22)
    die = rect(-2.6, 2.6, -2.6, 2.6)
    k.slab(ash, die, 2.7, 9.0)
    for z0, z1, o in ((8.35, 8.6, 0.12), (8.6, 8.85, 0.3), (8.85, 9.2, 0.72), (9.2, 9.42, 0.86)):
        k.band(trim, die, z0, z1, o)
    k.slab(trim, rect(-2.75, 2.75, -2.75, 2.75), 9.3, 9.6)
    k.slab(trim, rect(-2.35, 2.35, -2.35, 2.35), 9.6, 10.35)
    p = ccw(die)
    for i in range(4):
        f = Frame(p[i], p[(i + 1) % 4])
        c = f.length / 2
        # Moulded frame round a slightly sunk panel; the south and north panels are inscribed.
        for s0, s1, z0, z1 in ((c - 1.85, c + 1.85, 4.2, 4.38), (c - 1.85, c + 1.85, 7.7, 7.88), (c - 1.85, c - 1.67, 4.38, 7.7), (c + 1.67, c + 1.85, 4.38, 7.7)):
            k.fbox(trim, f, s0, s1, z0, z1, 0, 0.11)
        k.fbox(mat('Trim', 'a08a68'), f, c - 1.67, c + 1.67, 4.38, 7.7, 0, 0.02)
        if i in (0, 2):
            k.text(gold, f, c, 6.55 if i == 0 else 6.2, 'CHARLES, EARL GREY, K.G.' if i == 0 else 'EARL GREY', 0.235, 0.02, 0.03)
            # Remaining lines are indicated, not transcribed.
            for j, w in enumerate((2.0, 0.9, 2.3) if i == 0 else (1.6,)):
                k.fbox(gold, f, c - w / 2, c + w / 2, 7.4 - j * 0.22, 7.45 - j * 0.22, 0, 0.03)
            for j in range(8 if i == 0 else 5):
                w = (2.7, 3.0, 2.2, 3.0, 2.8, 3.1, 2.4, 1.2)[j]
                k.fbox(gold, f, c - w / 2, c + w / 2, (6.3 if i == 0 else 5.95) - j * 0.22, (6.35 if i == 0 else 6.0) - j * 0.22, 0, 0.03)
        if i == 1:
            k.sprite(mat('PanelDoor', '4a3a2a'), f, c - 0.55, c + 0.55, 0.5, 2.6, 0.62)
    # Attic base, then a shaft with 20 flutes (count assumed from the order; not found in a source).
    k.lathe(trim, 0, 0, 10.35, [(2.12, 0), (2.2, 0.16), (2.2, 0.34), (2.1, 0.5), (1.86, 0.56), (1.8, 0.72), (1.9, 0.86), (1.9, 0.98), (1.72, 1.1), (1.62, 1.2)], 40, caps=False)
    z0, z1, F, sub = 11.55, 31.3, 20, 5
    rows = [0, 0.04, 0.3, 0.55, 0.8, 0.965, 1]
    def radius(t: float) -> float:
        return 1.51 - 0.27 * t ** 1.5
    ring = []
    for r_, t in enumerate(rows):
        depth = 0.0 if r_ in (0, len(rows) - 1) else 0.115
        ring.append([(radius(t) - depth * math.sin(math.pi * (q % sub) / sub), 2 * math.pi * q / (F * sub)) for q in range(F * sub)])
    P = lambda r_, q: (ring[r_][q % (F * sub)][0] * math.cos(ring[r_][q % (F * sub)][1]), ring[r_][q % (F * sub)][0] * math.sin(ring[r_][q % (F * sub)][1]), z0 + (z1 - z0) * rows[r_])  # noqa: E731
    for r_ in range(len(rows) - 1):
        for q in range(F * sub):
            a = 2 * math.pi * (q + 0.5) / (F * sub)
            u0, u1 = 9.4 * q / (F * sub), 9.4 * (q + 1) / (F * sub)
            pts = [P(r_, q), P(r_, q + 1), P(r_ + 1, q + 1), P(r_ + 1, q)]
            k.uvquad(ash, pts, [(u0, pts[0][2]), (u1, pts[0][2]), (u1, pts[2][2]), (u0, pts[2][2])])
    # Capital: necking with rosettes, carved ovolo and a broad square abacus.
    k.lathe(trim, 0, 0, z1, [(1.36, 0), (1.36, 0.14), (1.25, 0.2), (1.25, 0.72), (1.36, 0.78), (1.36, 0.9), (1.48, 0.95), (1.7, 1.15), (1.92, 1.45), (1.98, 1.62)], 40, caps=False)
    for i in range(12):
        a = 2 * math.pi * i / 12
        k.ellipsoid(trim, (1.27 * math.cos(a), 1.27 * math.sin(a), z1 + 0.46), (0.13, 0.13, 0.13), 6, 3)
    for i in range(28):                                                   # leaf-and-dart on the ovolo
        a = 2 * math.pi * i / 28
        k.ellipsoid(trim, (1.72 * math.cos(a), 1.72 * math.sin(a), z1 + 1.24), (0.13, 0.13, 0.32), 6, 4)
    for w, a, b in ((2.02, 1.62, 1.8), (2.12, 1.8, 2.02), (2.42, 2.02, 2.28), (2.5, 2.28, 2.42)):
        k.box(trim, -w, w, -w, w, z1 + a, z1 + b)
    top = z1 + 2.42
    c = [(-2.3, -2.3), (2.3, -2.3), (2.3, 2.3), (-2.3, 2.3), (-2.3, -2.3)]
    k.railing(IRON, [(x, y, top) for x, y in c], 1.2, 0.2, 0.035, 0.05, 1.15, 0.06)
    # Square upper pedestal and the figure.
    k.slab(ash, rect(-1.12, 1.12, -1.12, 1.12), top, top + 2.55, trim)
    for a, b, o in ((0, 0.3, 0.16), (0.3, 0.45, 0.08), (2.2, 2.4, 0.1), (2.4, 2.65, 0.26)):
        k.band(trim, rect(-1.12, 1.12, -1.12, 1.12), top + a, top + b, o)
    k.slab(trim, rect(-0.95, 0.95, -0.95, 0.95), top + 2.55, 37.0)
    _grey(k, pale, 37.0)


def _grey(k: SteelKit, s: str, z: float) -> None:
    """Earl Grey, 4 m, upright and bare-headed in Garter robes: right arm lowered holding the mantle,
    left hand raised at the chest, right leg eased forward (from photographs). Faces -Y."""
    U = 4.0 / 1.86                                                       # figure authored life-size
    V = lambda x, y, h: (x * U, y * U, z + 0.12 + h * U * 0.965)  # noqa: E731
    k.box(s, -0.8, 0.8, -0.75, 0.75, z, z + 0.14)
    def limb(pts, sides=9):
        for (a, ra), (b, rb) in zip(pts[:-1], pts[1:]):
            k.beam(s, V(*a), V(*b), ra * U, sides, rb * U, caps=True)
    def ball(c, r, seg=10, rings=6):
        k.ellipsoid(s, V(*c), tuple(v * U for v in r), seg, rings)
    # Legs in breeches and stockings, shoes.
    limb([((-0.12, -0.10, 0.06), 0.048), ((-0.115, -0.085, 0.3), 0.062), ((-0.11, -0.10, 0.5), 0.058), ((-0.095, -0.02, 0.92), 0.092)])
    limb([((0.11, 0.03, 0.06), 0.048), ((0.11, 0.04, 0.3), 0.062), ((0.10, 0.03, 0.5), 0.058), ((0.085, 0.0, 0.92), 0.092)])
    ball((-0.13, -0.17, 0.045), (0.055, 0.14, 0.045)); ball((0.13, -0.04, 0.045), (0.055, 0.14, 0.045))
    # Coat, waist sash and chest.
    prof = [(0.80, 0.165, 0.125), (0.95, 0.175, 0.13), (1.08, 0.155, 0.115), (1.25, 0.185, 0.13), (1.40, 0.205, 0.13), (1.50, 0.15, 0.10), (1.545, 0.07, 0.07), (1.62, 0.06, 0.062)]
    seg = 14
    for (h0, a0, b0), (h1, a1, b1) in zip(prof[:-1], prof[1:]):
        for q in range(seg):
            t0, t1 = 2 * math.pi * q / seg, 2 * math.pi * (q + 1) / seg
            k.face(s, [V(a0 * math.cos(t0), b0 * math.sin(t0), h0), V(a0 * math.cos(t1), b0 * math.sin(t1), h0), V(a1 * math.cos(t1), b1 * math.sin(t1), h1), V(a1 * math.cos(t0), b1 * math.sin(t0), h1)], (math.cos((t0 + t1) / 2), math.sin((t0 + t1) / 2), 0), smooth=True)
    for i in range(6):                                                    # buttons and sash knot
        ball((0.0, -0.128, 0.98 + i * 0.075), (0.013, 0.013, 0.013), 5, 3)
    ball((0.10, -0.12, 0.9), (0.05, 0.03, 0.09), 7, 4)
    # Mantle: hangs from the shoulders to the ground behind, open in front, in deep folds.
    n, rows = 26, [(1.47, 0.20, 0.13), (1.3, 0.245, 0.17), (1.0, 0.26, 0.20), (0.6, 0.285, 0.235), (0.05, 0.33, 0.29)]
    def fold(r_, q):
        t = math.radians(-32 + 244 * q / n)
        h, a, b = rows[r_]
        w = 1 + (0.02 + 0.085 * r_ / 4) * math.sin(q * 1.9 + r_ * 0.35)
        return V(a * w * math.cos(t), b * w * math.sin(t), h)
    for r_ in range(len(rows) - 1):
        for q in range(n):
            t = math.radians(-32 + 244 * (q + 0.5) / n)
            quad = [fold(r_, q), fold(r_, q + 1), fold(r_ + 1, q + 1), fold(r_ + 1, q)]
            k.face(s, quad, (math.cos(t), math.sin(t), 0), smooth=True)
            k.face(s, [tuple(np.array(v) * (0.97, 0.97, 1)) for v in quad], (-math.cos(t), -math.sin(t), 0))
    k.lathe(s, *V(0, 0.01, 0)[:2], V(0, 0, 1.44)[2], [(0.215 * U, 0), (0.20 * U, 0.06 * U), (0.11 * U, 0.13 * U)], 14, caps=False)
    # Arms: right lowered and slightly out, left bent to the breast.
    limb([((-0.205, 0.0, 1.41), 0.07), ((-0.275, 0.015, 1.13), 0.058), ((-0.27, -0.07, 0.87), 0.042)])
    ball((-0.27, -0.09, 0.82), (0.04, 0.045, 0.06), 8, 4)
    limb([((0.205, 0.0, 1.41), 0.07), ((0.285, -0.03, 1.15), 0.058), ((0.13, -0.18, 1.24), 0.042)])
    ball((0.09, -0.19, 1.26), (0.055, 0.035, 0.04), 8, 4)
    # Head: high forehead, hair at the sides.
    ball((0.0, -0.005, 1.735), (0.078, 0.098, 0.122), 14, 10)
    ball((0.0, 0.02, 1.75), (0.086, 0.09, 0.098), 12, 8)
    ball((0.0, -0.104, 1.725), (0.013, 0.024, 0.028), 6, 4)
    ball((0.0, -0.075, 1.655), (0.045, 0.035, 0.03), 8, 4)


def merlons(k: SteelKit, m: str, f: Frame, z: float, w: float, gap: float, h: float, d0: float, d1: float, cap: str | None = None) -> None:
    n = max(1, round((f.length + gap) / (w + gap)))
    pitch = (f.length + gap) / n
    for i in range(n):
        k.fbox(m, f, i * pitch, i * pitch + pitch - gap, z, z + h, d0, d1)
        if cap:
            k.fbox(cap, f, i * pitch - 0.06, i * pitch + pitch - gap + 0.06, z + h, z + h + 0.14, d0 - 0.06, d1 + 0.06)


def castle_keep(k: SteelKit, ref) -> None:
    """Henry II's keep, 1168-78, with the battlements of 1809. +X is west, +Y south.
    LiDAR: walls 25 m, corner turrets 27 m, north-west turret 31 m."""
    stone, worn, dark, slit = mat('Ashlar', 'b8996a'), mat('Ashlar', 'a88b60'), mat('Trim', '7d6c50'), mat('Plain', '211f1c')
    k.slab(stone, rect(-8.6, 9.2, -8.6, 8.7), -1, 24.0, FLAT)
    lean = [(-1, 1.3, 0.55), (1.3, 1.5, 0.35), (1.5, 9.8, 0.2), (9.8, 10.05, 0.3)]
    k_body = rect(-8.6, 9.2, -8.6, 8.7)
    for z0, z1, o in lean:
        k.band(worn, k_body, z0, z1, o)
    turrets = [(5.0, 10.55, -9.75, -4.0, 29.9, True), (-9.9, -4.2, -10.0, -3.4, 25.9, False), (-9.9, -4.6, 4.0, 10.2, 25.9, False), (5.2, 10.6, 4.0, 10.4, 25.7, False)]
    for a, b, c, d, top, tall in turrets:
        r = rect(a, b, c, d)
        k.slab(stone, r, -1, top, FLAT)
        for z0, z1, o in ((-1, 1.3, 0.35), (1.3, 1.5, 0.18), (9.8, 10.05, 0.12), (top - 1.35, top - 0.75, 0.22), (top - 0.75, top, 0.42)):
            k.band(dark if z0 > 20 else worn, r, z0, z1, o)
        p = ccw(r)
        for q0, q1 in zip(p, p[1:] + p[:1]):
            f = Frame(q0, q1)
            for i in range(int(f.length / 0.75)):                          # corbels under the parapet
                k.fbox(dark, f, 0.2 + i * 0.75, 0.5 + i * 0.75, top - 1.25, top - 0.75, 0, 0.36)
            merlons(k, dark, f, top, 1.15, 0.75, 1.15, 0.0, 0.42)
            for z in (6.4, 13.6, 19.8):
                k.fbox(slit, f, f.length / 2 - 0.11, f.length / 2 + 0.11, z, z + 1.35, 0, 0.02)
                k.fbox(worn, f, f.length / 2 - 0.3, f.length / 2 + 0.3, z + 1.35, z + 1.6, 0, 0.05)
    p = ccw(k_body)
    for q0, q1 in zip(p, p[1:] + p[:1]):
        f = Frame(q0, q1)
        k.fbox(dark, f, 5.0, f.length - 5.0, 23.2, 24.0, 0, 0.35)
        merlons(k, dark, Frame(f(5.2, 0, 0)[:2], f(f.length - 5.2, 0, 0)[:2]), 24.0, 1.15, 0.75, 1.1, -0.1, 0.35)
        k.fbox(stone, f, f.length / 2 - 1.5, f.length / 2 + 1.5, -1, 22.8, 0, 0.55)   # central pilaster buttress
        for s in (f.length / 2 - 3.0, f.length / 2 + 3.0):
            for z, h in ((4.2, 1.6), (12.2, 2.3), (18.0, 2.0)):
                k.sprite(mat('ChurchWindow', 'b8996a') if z > 5 else slit, f, s - (0.6 if z > 5 else 0.12), s + (0.6 if z > 5 else 0.12), z, z + h, 0.03)
    k.beam(mat('Plain', 'e8e6de'), (7.6, -7.0, 29.9), (7.6, -7.0, 37.5), 0.07, 6)
    for q in (1, -1):
        k.face(mat('Plain', 'dcdcd6'), [(7.7, -7.0, 36.1), (9.7, -7.05, 36.0), (9.7, -7.05, 37.2), (7.7, -7.0, 37.3)], (0, q, 0))
    # Forebuilding with the external stair on the east side (LiDAR 8-14 m).
    k.slab(worn, rect(-12.6, -9.7, -8.4, -3.2), -1, 13.2, FLAT)
    k.slab(worn, rect(-12.4, -9.7, 3.4, 8.2), -1, 11.6, FLAT)
    for r, z in ((rect(-12.6, -9.7, -8.4, -3.2), 13.2), (rect(-12.4, -9.7, 3.4, 8.2), 11.6)):
        p = ccw(r)
        for q0, q1 in zip(p, p[1:] + p[:1]):
            merlons(k, dark, Frame(q0, q1), z, 0.9, 0.6, 0.8, -0.35, 0.05)
    n = 22
    for i in range(n):
        y = 8.2 - 11.4 * i / n
        k.box(worn, -12.3, -9.7, y - 11.4 / n, y, -1, 0.3 + (i + 1) * 0.36)
    k.box(worn, -12.75, -12.3, -3.2, 3.4, -1, 9.0)


def cathedral(k: SteelKit, ref) -> None:
    """St Nicholas's: long medieval church with a west tower and crown spire. +X west, +Y south.
    LiDAR: nave ridge 14.5 m, aisles 9 m, tower parapet 36 m, lantern at least 51.8 m above the churchyard.
    The needle above that is thinner than the survey can see; its 59 m tip follows the usual quoted height."""
    stone, trim, dark = mat('Ashlar', 'b29a70'), mat('Trim', 'c0aa82'), mat('Ashlar', '9b8560')
    glass = mat('ChurchWindow', 'b29a70')
    # Aisles and chapels first, then the taller nave, chancel and transepts.
    aisles = [(-38.7, -4.0, -11.0, 11.0, 8.6), (5.0, 28.0, -11.0, 11.7, 8.8), (-31.0, -13.2, 11.0, 17.1, 10.4), (28.0, 34.5, -13.1, 15.4, 10.2), (34.0, 39.0, 8.6, 15.4, 9.6), (34.0, 39.0, -13.1, -2.8, 9.8),
              (-11.8, -4.0, -22.4, -10.5, 9.4), (17.1, 23.2, 11.5, 17.4, 8.4), (-36.0, -24.6, -15.2, -11.0, 5.4), (3.5, 9.0, -17.4, -10.9, 8.6)]
    for a, b, c, d, h in aisles:
        r = rect(a, b, c, d)
        k.slab(stone, r, -1.5, h - 0.7, LEAD)
        k.band(trim, r, h - 0.95, h - 0.7, 0.16)
        p = ccw(r)
        for q0, q1 in zip(p, p[1:] + p[:1]):
            f = Frame(q0, q1)
            merlons(k, stone, f, h - 0.7, 0.9, 0.55, 0.75, -0.3, 0.05)
            mid = ((q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2)
            if abs(mid[1]) < 5 and abs(mid[0]) < 30 or f.length < 3:
                continue
            n = max(1, int(f.length // 5.2))
            for i in range(n + 1):
                s = f.length * i / n
                k.fbox(dark, f, max(0, s - 0.35), min(f.length, s + 0.35), -1.5, h - 2.2, 0, 0.85)
                k.fbox(trim, f, max(0, s - 0.35), min(f.length, s + 0.35), h - 2.2, h - 1.6, 0, 0.4)
            for i in range(n):
                s = f.length * (i + 0.5) / n
                w = min(2.7, f.length / n * 0.55)
                k.sprite(glass, f, s - w / 2, s + w / 2, 1.8, h - 1.9, 0.04)
                k.fbox(trim, f, s - w / 2 - 0.15, s + w / 2 + 0.15, 1.55, 1.8, 0, 0.18)
    def gabled(a, b, c, d, wall, ridge, along: str):
        r = rect(a, b, c, d)
        k.slab(stone, r, -1.5, wall)
        k.band(trim, r, wall - 0.3, wall, 0.14)
        if along == 'x':
            m = (c + d) / 2
            for y, o in ((c, -1), (d, 1)):
                k.face(LEAD, [(a, y, wall), (b, y, wall), (b, m, ridge), (a, m, ridge)], (0, o * 0.4, 1))
            for x, o in ((a, -1), (b, 1)):
                k.face(stone, [(x, c, wall), (x, d, wall), (x, m, ridge)], (o, 0, 0))
            sides = [Frame((a, c), (b, c)), Frame((b, d), (a, d))]
        else:
            m = (a + b) / 2
            for x, o in ((a, -1), (b, 1)):
                k.face(LEAD, [(x, c, wall), (x, d, wall), (m, d, ridge), (m, c, ridge)], (o * 0.4, 0, 1))
            for y, o in ((c, -1), (d, 1)):
                k.face(stone, [(a, y, wall), (b, y, wall), (m, y, ridge)], (0, o, 0))
            sides = [Frame((b, c), (b, d)), Frame((a, d), (a, c))]
        for f in sides:
            merlons(k, stone, f, wall, 0.95, 0.6, 0.7, -0.25, 0.08)
            n = int(f.length // 4.4)
            for i in range(n):
                s = f.length * (i + 0.5) / n
                k.sprite(glass, f, s - 0.95, s + 0.95, wall - 3.6, wall - 0.9, 0.04)
    gabled(-38.9, 28.6, -2.9, 5.4, 13.3, 14.7, 'x')
    gabled(-4.3, 3.6, -22.4, 18.7, 13.2, 14.9, 'y')
    f = Frame((-38.95, 5.4), (-38.95, -2.9))                                # great east window
    k.sprite(glass, f, 1.6, f.length - 1.6, 2.4, 11.8, 0.06)
    for f in (Frame((-4.3, -22.45), (3.6, -22.45)), Frame((3.6, 18.75), (-4.3, 18.75))):
        k.sprite(glass, f, 1.7, f.length - 1.7, 2.6, 11.6, 0.06)
    # Tower with clasping corner turrets, tall belfry openings and pierced parapet.
    cx, cy, w, top = 33.3, 2.75, 5.0, 34.6
    t = rect(cx - w, cx + w, cy - w, cy + w)
    k.slab(stone, t, -1.5, top, LEAD)
    for z0, z1, o in ((-1.5, 1.2, 0.35), (10.8, 11.1, 0.2), (17.6, 17.9, 0.2), (21.9, 22.2, 0.2), (top - 1.0, top - 0.6, 0.35)):
        k.band(trim, t, z0, z1, o)
    p = ccw(t)
    for q0, q1 in zip(p, p[1:] + p[:1]):
        f = Frame(q0, q1)
        c = f.length / 2
        for s in (c - 1.55, c + 1.55):                                      # paired belfry lights with louvres
            k.sprite(mat('ChurchWindow', 'b29a70'), f, s - 1.05, s + 1.05, 23.0, 32.4, 0.05)
            for i in range(7):
                k.fbox(dark, f, s - 0.75, s + 0.75, 23.7 + i, 23.85 + i, 0.05, 0.16)
        k.fbox(trim, f, c - 0.25, c + 0.25, 22.2, 33.4, 0, 0.3)
        k.sprite(glass, f, c - 1.0, c + 1.0, 12.4, 16.8, 0.05)
        merlons(k, trim, f, top + 0.25, 0.5, 0.4, 1.15, -0.25, 0.05)
        k.fbox(trim, f, 0, f.length, top - 0.6, top + 0.25, -0.25, 0.1)
        k.fbox(trim, f, 0, f.length, top + 1.4, top + 1.6, -0.3, 0.12)
    for d in ((0, -1), (0, 1), (1, 0)):                                      # clock faces
        a = (cx + d[0] * (w + 0.02), cy + d[1] * (w + 0.02))
        k.beam(mat('Plain', '26303a'), (*a, 19.8), (a[0] + d[0] * 0.18, a[1] + d[1] * 0.18, 19.8), 1.15, 20, caps=True)
        k.beam(mat('Plain', 'cda449'), (a[0] + d[0] * 0.1, a[1] + d[1] * 0.1, 19.8), (a[0] + d[0] * 0.21, a[1] + d[1] * 0.21, 19.8), 0.16, 10, caps=True)
        side = (d[1], d[0])
        for ang, l in ((0.9, 0.85), (2.6, 0.6)):
            o = (a[0] + d[0] * 0.21, a[1] + d[1] * 0.21, 19.8)
            k.beam(mat('Plain', 'cda449'), o, (o[0] + side[0] * l * math.cos(ang), o[1] + side[1] * l * math.cos(ang), 19.8 + l * math.sin(ang)), 0.05, 4)
    gold = mat('Plain', 'c99b3f')
    def pinnacle(x, y, z, r, h, fin=1.2):
        k.lathe(stone, x, y, z, [(r, 0), (r, h * 0.4), (r * 1.25, h * 0.42), (r * 1.25, h * 0.46), (r * 0.8, h * 0.48), (0.06, h)], 8, caps=False)
        for i in range(4):                                                  # crockets
            for j in range(4):
                a = math.pi / 4 + j * math.pi / 2
                zz, rr = z + h * (0.55 + 0.1 * i), r * (0.72 - 0.16 * i)
                k.ellipsoid(stone, (x + rr * math.cos(a), y + rr * math.sin(a), zz), (0.12, 0.12, 0.12), 5, 3)
        if fin:                                                             # gilded vane
            k.beam(IRON, (x, y, z + h - 0.1), (x, y, z + h + fin), 0.035, 4)
            k.strut(gold, (x - fin * 0.3, y, z + h + fin * 0.7), (x + fin * 0.3, y, z + h + fin * 0.7), 0.05, 0.16)
            k.strut(gold, (x, y - fin * 0.2, z + h + fin * 0.95), (x, y + fin * 0.2, z + h + fin * 0.95), 0.05, 0.1, (1, 0, 0))
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = cx + sx * (w - 0.2), cy + sy * (w - 0.2)
            k.lathe(stone, x, y, -1.5, [(1.55, 0), (1.55, 12.4), (1.4, 12.7), (1.4, 24), (1.3, 24.3), (1.3, top + 3.0), (1.5, top + 3.2), (1.5, top + 3.6)], 8)
            pinnacle(x, y, top + 2.1, 0.95, 7.4)
            # Flying rib from each corner turret to the lantern: the crown.
            N = 10
            arc = []
            for i in range(N + 1):
                a = math.pi / 2 * i / N
                g = math.sin(a)
                arc.append(((x + (cx + sx * 1.35 - x) * (1 - math.cos(a)), y + (cy + sy * 1.35 - y) * (1 - math.cos(a)), top + 0.6 + 6.6 * g)))
            side = (-sy, sx, 0)
            for a, b in zip(arc[:-1], arc[1:]):
                k.strut(stone, a, b, 0.75, 0.85, side)
                k.strut(trim, (a[0], a[1], a[2] + 0.5), (b[0], b[1], b[2] + 0.5), 0.5, 0.3, side)
            m = arc[5]
            pinnacle(m[0], m[1], m[2] + 0.4, 0.32, 3.4, 0.6)
    z = top + 6.8                                                            # open lantern: 41.4 m
    L = rect(cx - 1.75, cx + 1.75, cy - 1.75, cy + 1.75)
    k.slab(trim, L, z, z + 0.7, bottom=True)
    for sx in (-1, 1):
        for sy in (-1, 1):
            k.box(stone, cx + sx * 1.35 - 0.33, cx + sx * 1.35 + 0.33, cy + sy * 1.35 - 0.33, cy + sy * 1.35 + 0.33, z + 0.7, z + 6.0)
            pinnacle(cx + sx * 1.5, cy + sy * 1.5, z + 6.2, 0.34, 3.6, 0.7)
    p = ccw(rect(cx - 1.35, cx + 1.35, cy - 1.35, cy + 1.35))
    for q0, q1 in zip(p, p[1:] + p[:1]):
        f = Frame(q0, q1)
        k.fbox(stone, f, f.length / 2 - 0.1, f.length / 2 + 0.1, z + 0.7, z + 6.0, -0.12, 0.12)
        k.arcade(stone, Frame(f(0.3, 0.1, 0)[:2], f(f.length - 0.3, 0.1, 0)[:2]), z + 4.0, z + 6.0, [(0.55, 0.85, z + 4.3), (1.55, 0.85, z + 4.3)], 0.25, 6)
        k.fbox(trim, f, 0, f.length, z + 2.9, z + 3.15, -0.12, 0.12)
    k.slab(trim, rect(cx - 1.8, cx + 1.8, cy - 1.8, cy + 1.8), z + 6.0, z + 6.6, bottom=True)
    pinnacle(cx, cy, z + 6.6, 1.15, 59.0 - z - 6.6, 1.6)
