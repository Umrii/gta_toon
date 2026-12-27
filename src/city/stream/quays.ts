import * as THREE from 'three';
import { insideFootprint } from '../buildings/neighbours';
import type { Heightfield } from '../Heightfield';
import { densify } from '../geometry/ribbon';
import type { CompactBuffer, FaceSink } from '../render/CompactBuffer';
import { Layer } from '../render/layers';
import type { WaterRecord, WayRecord } from '../types';

const STEP = 4, COPING = 0.55, RAIL_TOP = 1.15, BED = 1.6, TIDE = 1.5;
const UP = { x: 0, y: 1, z: 0 };

/** Bridge decks meeting the bank at street level, where a railing would block the way across. */
export function deckNear(ways: readonly WayRecord[], x: number, y: number, z: number): boolean {
  for (const w of ways) {
    if (!w.b || !w.y) continue;
    for (let i = 0; i + 1 < w.y.length; i++) {
      if (Math.min(Math.abs(w.y[i]! - y), Math.abs(w.y[i + 1]! - y)) > 3) continue;
      const x0 = w.p[2 * i]!, z0 = w.p[2 * i + 1]!, dx = w.p[2 * i + 2]! - x0, dz = w.p[2 * i + 3]! - z0;
      const t = Math.min(1, Math.max(0, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - x0 - dx * t, z - z0 - dz * t) < w.w / 2 + STEP) return true;
    }
  }
  return false;
}

/** Stone walls and coping along every mapped water edge, with railings beside rivers (inferred). Islands are bridge piers, so they get none. */
export function buildQuays(buf: CompactBuffer, water: readonly WaterRecord[], field: Heightfield, ways: readonly WayRecord[]): void {
  const stone = new THREE.Color(0xa39c8d), cap = new THREE.Color(0xc2bbab), iron = new THREE.Color(0x3a4246), weed = new THREE.Color(0x4f5344);
  const wall = buf.layer(Layer.Ashlar), top = buf.layer(Layer.Kerb), metal = buf.layer(Layer.Plain), bridges = ways.filter((w) => w.b && w.y);
  const { nx, nz, spacing, x0, z0 } = field.meta, x1 = x0 + (nx - 1) * spacing, z1 = z0 + (nz - 1) * spacing;
  const rail = (sink: FaceSink, a: THREE.Vector3Like, b: THREE.Vector3Like, o: { x: number; z: number }, h: number, half: number): void => {
    for (const s of [1, -1]) sink.quad({ x: a.x, y: a.y + h - half, z: a.z }, { x: b.x, y: b.y + h - half, z: b.z }, { x: b.x, y: b.y + h + half, z: b.z }, { x: a.x, y: a.y + h + half, z: a.z }, [0, 0], [1, 0], [1, 1], [0, 1], iron, { x: o.x * s, y: 0, z: o.z * s });
    sink.quad({ x: a.x - o.x * half, y: a.y + h + half, z: a.z - o.z * half }, { x: b.x - o.x * half, y: b.y + h + half, z: b.z - o.z * half }, { x: b.x + o.x * half, y: b.y + h + half, z: b.z + o.z * half }, { x: a.x + o.x * half, y: a.y + h + half, z: a.z + o.z * half }, [0, 0], [1, 0], [1, 1], [0, 1], iron, UP);
  };
  for (const w of water) for (const [r, ring] of w.p.entries()) {
    const pts = densify([...ring, ring[0]!, ring[1]!], STEP);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i]!, [bx, bz] = pts[i + 1]!, l = Math.hypot(bx - ax, bz - az), mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (l < 0.05) continue;
      let nxv = (bz - az) / l, nzv = -(bx - ax) / l; // towards land
      if (insideFootprint(w.p, mx + nxv * 0.3, mz + nzv * 0.3)) { nxv = -nxv; nzv = -nzv; }
      const lx = mx + nxv * 3, lz = mz + nzv * 3;
      if (lx < x0 + 4 || lx > x1 - 4 || lz < z0 + 4 || lz > z1 - 4) continue; // the map's own edge
      if (water.some((q) => q !== w && insideFootprint(q.p, lx, lz))) continue; // two mapped reaches of one river
      const h = (x: number, z: number): number => Math.max(w.y + 0.25, field.sample(x + nxv * 1.2, z + nzv * 1.2)) + 0.08;
      const ya = h(ax, az), yb = h(bx, bz), y0 = w.y - BED, out = { x: -nxv, y: 0, z: -nzv }, land = { x: nxv, y: 0, z: nzv };
      const A = { x: ax, y: ya, z: az }, B = { x: bx, y: yb, z: bz };
      const u = i * STEP;
      // Below high water the stone is dark with weed and silt.
      const tide = Math.min(w.y + (w.k === 'river' ? TIDE : 0.2), ya - 0.1, yb - 0.1);
      wall.quad({ ...A, y: y0 }, { ...B, y: y0 }, { ...B, y: tide }, { ...A, y: tide }, [u, y0], [u + l, y0], [u + l, tide], [u, tide], weed, out);
      wall.quad({ ...A, y: tide }, { ...B, y: tide }, B, A, [u, tide], [u + l, tide], [u + l, yb], [u, ya], stone, out);
      const Ai = { x: ax + nxv * COPING, y: ya, z: az + nzv * COPING }, Bi = { x: bx + nxv * COPING, y: yb, z: bz + nzv * COPING };
      top.quad(A, B, Bi, Ai, [u, 0], [u + l, 0], [u + l, COPING], [u, COPING], cap, UP);
      top.quad({ ...Ai, y: ya - 0.6 }, { ...Bi, y: yb - 0.6 }, Bi, Ai, [u, 0], [u + l, 0], [u + l, 0.6], [u, 0.6], cap, land);
      if (r > 0 || w.k !== 'river' || deckNear(bridges, mx, ya, mz)) continue;
      const P = { x: ax + nxv * 0.25, y: ya, z: az + nzv * 0.25 }, Q = { x: bx + nxv * 0.25, y: yb, z: bz + nzv * 0.25 };
      rail(metal, P, Q, out, RAIL_TOP, 0.035);
      rail(metal, P, Q, out, 0.62, 0.02);
      const t = { x: (bx - ax) / l * 0.04, z: (bz - az) / l * 0.04 };
      for (const s of [1, -1]) metal.quad({ x: P.x - t.x, y: ya, z: P.z - t.z }, { x: P.x + t.x, y: ya, z: P.z + t.z }, { x: P.x + t.x, y: ya + RAIL_TOP, z: P.z + t.z }, { x: P.x - t.x, y: ya + RAIL_TOP, z: P.z - t.z }, [0, 0], [1, 0], [1, 1], [0, 1], iron, { x: out.x * s, y: 0, z: out.z * s });
    }
  }
}
