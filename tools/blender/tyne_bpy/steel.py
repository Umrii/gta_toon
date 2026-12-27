"""Structural steelwork, railings and lamps shared by the bridge models."""
from __future__ import annotations

import math
from typing import Callable, Sequence

from mathutils import Vector

from .kit import Kit

Pt = tuple[float, float, float]


class SteelKit(Kit):
    def strut(self, m: str, a: Pt, b: Pt, w: float, h: float, side: Pt = (0, 1, 0), caps: bool = False) -> None:
        """Rectangular member from a to b: `w` along `side`, `h` square to both."""
        a_, b_ = Vector(a), Vector(b)
        d = b_ - a_
        if d.length < 1e-4:
            return
        d.normalize()
        s = Vector(side)
        s = (s - d * s.dot(d))
        s = s.normalized() if s.length > 1e-4 else d.orthogonal().normalized()
        n = d.cross(s)
        S, N = s * w / 2, n * h / 2
        for p, q, o in ((S + N, S - N, s), (-S + N, -S - N, -s), (S + N, -S + N, n), (S - N, -S - N, -n)):
            self.face(m, (a_ + p, a_ + q, b_ + q, b_ + p), tuple(o))
        if caps:
            for c, o in ((a_, -d), (b_, d)):
                self.face(m, (c + S + N, c - S + N, c - S - N, c + S - N), tuple(o))

    def extrude(self, m: str | Sequence[str], xs: Sequence[float], profile: Callable[[float], Sequence[tuple[float, float]]], closed: bool = True, smooth: bool = False, caps: bool = False) -> None:
        """Section (y, z) carried along x. List points clockwise with y to the right and z up."""
        secs = [profile(x) for x in xs]
        n = len(secs[0])
        for i in range(len(xs) - 1):
            for j in range(n if closed else n - 1):
                (ya, za), (yb, zb) = secs[i][j], secs[i][(j + 1) % n]
                (yc, zc), (yd, zd) = secs[i + 1][j], secs[i + 1][(j + 1) % n]
                self.face(m if isinstance(m, str) else m[j], [(xs[i], ya, za), (xs[i], yb, zb), (xs[i + 1], yd, zd), (xs[i + 1], yc, zc)], (0, za - zb, yb - ya), smooth=smooth)
        if caps:
            mm = m if isinstance(m, str) else m[0]
            self.face(mm, [(xs[0], y, z) for y, z in secs[0]], (-1, 0, 0))
            self.face(mm, [(xs[-1], y, z) for y, z in secs[-1]], (1, 0, 0))

    def strip(self, m: str, a: Pt, b: Pt, w: float, across: Pt, normal: Pt) -> None:
        """Flat bar seen from both sides."""
        s = Vector(across).normalized() * w / 2
        a_, b_ = Vector(a), Vector(b)
        for q in (1, -1):
            self.face(m, (a_ - s, a_ + s, b_ + s, b_ - s), tuple(Vector(normal) * q))

    def railing(self, m: str, pts: Sequence[Pt], h: float = 1.15, bar: float = 0.4, bar_w: float = 0.05, top: float = 0.07, post: float = 3.0, post_w: float = 0.12, lattice: bool = False, low: float = 0.12) -> None:
        """Handrail, bottom rail, posts and bars (or a lattice) along a polyline of floor points."""
        run, next_bar, next_post = 0.0, 0.0, 0.0
        for a, b in zip(pts[:-1], pts[1:]):
            a_, b_ = Vector(a), Vector(b)
            L = (b_ - a_).length
            if L < 1e-3:
                continue
            t = (b_ - a_) / L
            n = Vector((t.y, -t.x, 0)).normalized()
            up = lambda p, z: (p.x, p.y, p.z + z)  # noqa: E731
            self.strut(m, up(a_, h), up(b_, h), top * 1.4, top, tuple(n))
            self.strut(m, up(a_, low), up(b_, low), top, top * 0.7, tuple(n))
            while next_post <= run + L + 1e-6:
                p = a_ + t * (next_post - run)
                self.strut(m, up(p, 0), up(p, h + 0.04), post_w, post_w, tuple(n), caps=True)
                next_post += post
            while next_bar <= run + L + 1e-6:
                p = a_ + t * (next_bar - run)
                if lattice:
                    q = p + t * bar
                    for z0, z1 in ((low, h), (h, low)):
                        self.strip(m, up(p, z0), up(q, z1), bar_w, (0, 0, 1), tuple(n))
                else:
                    self.strip(m, up(p, low), up(p, h), bar_w, tuple(t), tuple(n))
                next_bar += bar
            run += L

    def standard(self, m: str, x: float, y: float, z: float, h: float, glass: str, arms: int = 2, along: Pt = (0, 1, 0), base: str | None = None) -> None:
        """Cast lamp standard: moulded base, tapering shaft and lanterns (a central one plus arms)."""
        self.lathe(base or m, x, y, z, [(0.24, 0), (0.24, 0.35), (0.15, 0.5), (0.18, 0.9), (0.11, 1.05)], 8, caps=False)
        self.beam(m, (x, y, z + 1.0), (x, y, z + h), 0.085, 6, 0.05)
        a = Vector(along)
        for q in ((-1, 1) if arms == 2 else ()):
            e = Vector((x, y, z + h * 0.86)) + a * 0.55 * q
            self.beam(m, (x, y, z + h * 0.74), tuple(e), 0.035, 4)
            self.lathe(glass, e.x, e.y, e.z, [(0.09, 0), (0.17, 0.32)], 6, caps=False)
            self.lathe(m, e.x, e.y, e.z + 0.32, [(0.2, 0), (0.03, 0.2)], 6)
        self.lathe(glass, x, y, z + h, [(0.1, 0), (0.2, 0.4)], 6, caps=False)
        self.lathe(m, x, y, z + h + 0.4, [(0.24, 0), (0.12, 0.16), (0.03, 0.42)], 6)


def interp(table: Sequence[tuple[float, float]]) -> Callable[[float], float]:
    def f(x: float) -> float:
        if x <= table[0][0]:
            return table[0][1]
        for (x0, y0), (x1, y1) in zip(table[:-1], table[1:]):
            if x <= x1:
                return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
        return table[-1][1]
    return f


def steps(a: float, b: float, d: float) -> list[float]:
    n = max(1, math.ceil(abs(b - a) / d))
    return [a + (b - a) * i / n for i in range(n + 1)]
