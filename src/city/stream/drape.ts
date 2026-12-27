import * as THREE from 'three';
import type { Heightfield } from '../Heightfield';
import type { CompactBuffer } from '../render/CompactBuffer';
import { Layer, TILE_M, type LayerId } from '../render/layers';
import type { StreetPolygon, SurfaceCode } from '../types';

interface SurfaceStyle { readonly layer: LayerId; readonly rgb: readonly [number, number, number]; /** Height above the terrain, metres. */ readonly lift: number; readonly skirt?: true }

const rgb = (hex: number): [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
export const KERB_M = 0.13;
export const SURFACES: Record<SurfaceCode, SurfaceStyle> = {
  a: { layer: Layer.Asphalt, rgb: rgb(0x77787c), lift: 0.03 },
  f: { layer: Layer.Path, rgb: rgb(0x9a948a), lift: 0.05 },
  l: { layer: Layer.Ballast, rgb: rgb(0xa39a8c), lift: 0.05 },
  y: { layer: Layer.Paint, rgb: rgb(0xf0c040), lift: 0.05 },
  w: { layer: Layer.Paint, rgb: rgb(0xf6f5ee), lift: 0.055 },
  p: { layer: Layer.Paving, rgb: rgb(0xc4bdb0), lift: 0.03 + KERB_M, skirt: true },
  s: { layer: Layer.Setts, rgb: rgb(0xbfb29c), lift: 0.03 + KERB_M, skirt: true },
  k: { layer: Layer.Kerb, rgb: rgb(0xc2c0ba), lift: 0.03 + KERB_M, skirt: true },
  i: { layer: Layer.Grass, rgb: rgb(0x7f9c52), lift: 0.03 + KERB_M, skirt: true },
  t: { layer: Layer.Paving, rgb: rgb(0xd9b47c), lift: 0.05 + KERB_M },
  c: { layer: Layer.Kerb, rgb: rgb(0xc2bbab), lift: 0.07 + KERB_M, skirt: true },
};
export const SURFACE_CODES = Object.keys(SURFACES) as SurfaceCode[];

type P2 = [number, number];

/** Keep the part of a convex polygon where sign * (axis distance) >= 0. */
function cut(poly: readonly P2[], d: (p: P2) => number, sign: 1 | -1): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!, a = d(p) * sign, b = d(q) * sign;
    if (a >= 0) out.push(p);
    if ((a > 1e-7 && b < -1e-7) || (a < -1e-7 && b > 1e-7)) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}

/** Where a line crosses the terrain's grid lines and diagonals, as fractions of its length including 0 and 1. */
export function gridSplits(field: Heightfield, ax: number, az: number, bx: number, bz: number): number[] {
  const { spacing: s, x0, z0 } = field.meta, u0 = (ax - x0) / s, u1 = (bx - x0) / s, v0 = (az - z0) / s, v1 = (bz - z0) / s, out = [0, 1];
  for (const [p, q] of [[u0, u1], [v0, v1], [v0 - u0, v1 - u1]] as const) for (let k = Math.ceil(Math.min(p, q)); k <= Math.max(p, q); k++) { const t = (k - p) / (q - p); if (t > 1e-6 && t < 1 - 1e-6) out.push(t); }
  return out.sort((a, b) => a - b);
}

export interface DrapedFace { readonly points: readonly P2[]; readonly y: (p: P2) => number; /** Upward surface normal. */ readonly normal: readonly [number, number, number]; /** True when the points run counter-clockwise from above. */ readonly up: boolean }

/**
 * Lay flat polygons exactly on the terrain mesh: every triangle is cut along the terrain's grid lines and
 * cell diagonals, so each piece is coplanar with the terrain triangle below it.
 */
export function drapeFaces(field: Heightfield, rings: StreetPolygon, ox: number, oz: number, sink: (f: DrapedFace) => void): void {
  const loops = rings.map((r) => { const v: THREE.Vector2[] = []; for (let i = 0; i + 1 < r.length; i += 2) v.push(new THREE.Vector2(ox + r[i]! / 100, oz + r[i + 1]! / 100)); return v; });
  const outer = loops[0];
  if (!outer || outer.length < 3) return;
  const faces = THREE.ShapeUtils.triangulateShape(outer, loops.slice(1));
  const verts = loops.flat();
  const { spacing: s, x0, z0 } = field.meta;

  const emit = (poly: readonly P2[], ci: number, cj: number, lower: boolean): void => {
    // Plane of this terrain triangle; see Heightfield for the diagonal convention.
    const h00 = field.at(ci, cj), h10 = field.at(ci + 1, cj), h01 = field.at(ci, cj + 1), h11 = field.at(ci + 1, cj + 1);
    const gx = (lower ? h11 - h01 : h10 - h00) / s, gz = (lower ? h01 - h00 : h11 - h10) / s;
    const cx = x0 + ci * s, cz = z0 + cj * s, len = Math.hypot(gx, 1, gz);
    let area = 0;
    for (let k = 0; k < poly.length; k++) { const p = poly[k]!, q = poly[(k + 1) % poly.length]!; area += q[0] * p[1] - p[0] * q[1]; }
    if (Math.abs(area) < 1e-7) return;
    sink({ points: poly, y: ([x, z]) => h00 + gx * (x - cx) + gz * (z - cz), normal: [-gx / len, 1 / len, -gz / len], up: area > 0 });
  };

  for (const [i, j, k] of faces) {
    const tri: P2[] = [i!, j!, k!].map((n) => [verts[n]!.x, verts[n]!.y]);
    const xs = tri.map((p) => p[0]), zs = tri.map((p) => p[1]);
    if (Math.abs((tri[1]![0] - tri[0]![0]) * (tri[2]![1] - tri[0]![1]) - (tri[2]![0] - tri[0]![0]) * (tri[1]![1] - tri[0]![1])) < 1e-6) continue;
    const i0 = Math.floor((Math.min(...xs) - x0) / s + 1e-6), i1 = Math.ceil((Math.max(...xs) - x0) / s - 1e-6) - 1;
    const j0 = Math.floor((Math.min(...zs) - z0) / s + 1e-6), j1 = Math.ceil((Math.max(...zs) - z0) / s - 1e-6) - 1;
    for (let ci = i0; ci <= Math.max(i0, i1); ci++) {
      const lx = x0 + ci * s;
      let col: P2[] = tri;
      if (i1 > i0) { col = cut(col, (p) => p[0] - lx, 1); col = cut(col, (p) => p[0] - lx - s, -1); }
      if (col.length < 3) continue;
      for (let cj = j0; cj <= Math.max(j0, j1); cj++) {
        const lz = z0 + cj * s;
        let cell = col;
        if (j1 > j0) { cell = cut(cell, (p) => p[1] - lz, 1); cell = cut(cell, (p) => p[1] - lz - s, -1); }
        if (cell.length < 3) continue;
        const diagonal = (p: P2): number => (p[1] - lz) - (p[0] - lx);
        const a = cut(cell, diagonal, 1), c = cut(cell, diagonal, -1);
        if (a.length > 2) emit(a, ci, cj, true);
        if (c.length > 2) emit(c, ci, cj, false);
      }
    }
  }
}

/** Draw a draped polygon in a street style, and add it to the collision mesh when one is given. */
export function drapePolygon(buf: CompactBuffer, field: Heightfield, rings: StreetPolygon, ox: number, oz: number, style: SurfaceStyle, collider?: { position: number[]; index: number[] }): void {
  const tile = 1 / (TILE_M[style.layer] ?? 1), [r, g, b] = style.rgb;
  drapeFaces(field, rings, ox, oz, ({ points, y, normal, up }) => {
    const base = buf.vertexCount, cbase = collider ? collider.position.length / 3 : 0;
    for (const p of points) {
      const h = y(p) + style.lift;
      buf.vertex(p[0], h, p[1], ...normal, p[0] * tile, p[1] * tile, r, g, b, style.layer);
      collider?.position.push(p[0], h, p[1]);
    }
    for (let k = 1; k + 1 < points.length; k++) {
      buf.tri(base, base + (up ? k : k + 1), base + (up ? k + 1 : k));
      collider?.index.push(cbase, cbase + (up ? k : k + 1), cbase + (up ? k + 1 : k));
    }
  });
}

/** Short vertical faces around raised surfaces: kerb fronts and pavement edges. */
export function skirt(buf: CompactBuffer, field: Heightfield, rings: StreetPolygon, ox: number, oz: number, style: SurfaceStyle, size: number): void {
  const [r, g, b] = style.rgb, tile = 1 / (TILE_M[style.layer] ?? 1), edge = size * 100 - 2;
  rings.forEach((ring, ringIndex) => {
    const n = ring.length / 2;
    let area = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += ring[2 * i]! * ring[2 * j + 1]! - ring[2 * j]! * ring[2 * i + 1]!; }
    const sign = (area > 0 ? 1 : -1) * (ringIndex > 0 ? -1 : 1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = ring[2 * i]!, az = ring[2 * i + 1]!, bx = ring[2 * j]!, bz = ring[2 * j + 1]!;
      // Cuts along the chunk border are not real edges.
      if ((ax < 2 && bx < 2) || (az < 2 && bz < 2) || (ax > edge && bx > edge) || (az > edge && bz > edge)) continue;
      const len = Math.hypot(bx - ax, bz - az) / 100;
      if (len < 0.03) continue;
      const steps = Math.max(1, Math.ceil(len / 4)), nx = (sign * (bz - az)) / 100 / len, nz = (-sign * (bx - ax)) / 100 / len;
      for (let k = 0; k < steps; k++) {
        const p = [k / steps, (k + 1) / steps].map((t) => { const x = ox + (ax + (bx - ax) * t) / 100, z = oz + (az + (bz - az) * t) / 100; return [x, field.sample(x, z) + style.lift, z, len * t] as const; });
        const v = p.flatMap(([x, y, z, u]) => [buf.vertex(x, y, z, nx, 0, nz, u * tile, 0.1, r * 0.92, g * 0.92, b * 0.92, style.layer), buf.vertex(x, y - 0.2, z, nx, 0, nz, u * tile, 0, r * 0.7, g * 0.7, b * 0.7, style.layer)]);
        if (sign > 0) { buf.tri(v[0]!, v[2]!, v[1]!); buf.tri(v[1]!, v[2]!, v[3]!); } else { buf.tri(v[0]!, v[1]!, v[2]!); buf.tri(v[1]!, v[3]!, v[2]!); }
      }
    }
  });
}
