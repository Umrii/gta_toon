import type { BuildingRecord } from '../types';
import type { EdgeFrame } from './facadeGeometry';

const CELL = 32;
const PROBE_M = 0.35;

interface Entry { readonly id: string; readonly rings: BuildingRecord['p']; readonly top: number; readonly bottom: number; readonly box: readonly [number, number, number, number] }

export function pointInRing(ring: readonly number[], x: number, z: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i]!, zi = ring[2 * i + 1]!, xj = ring[2 * j]!, zj = ring[2 * j + 1]!;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function insideFootprint(rings: BuildingRecord['p'], x: number, z: number): boolean {
  const [outer, ...holes] = rings;
  return !!outer && pointInRing(outer, x, z) && !holes.some((h) => pointInRing(h, x, z));
}

export function ringBox(ring: readonly number[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    a = Math.min(a, ring[i]!); c = Math.max(c, ring[i]!); b = Math.min(b, ring[i + 1]!); d = Math.max(d, ring[i + 1]!);
  }
  return [a, b, c, d];
}

/** Spatial lookup of all footprints, used to find walls hidden by neighbours. */
export class NeighbourIndex {
  private readonly cells = new Map<number, Entry[]>();

  constructor(records: readonly BuildingRecord[]) {
    for (const r of records) {
      const ring = r.p[0];
      if (!ring || ring.length < 6) continue;
      const box = ringBox(ring);
      const e: Entry = { id: r.id, rings: r.p, top: r.b + (r.ea ?? r.h), bottom: r.b + r.mh, box };
      for (let i = Math.floor(box[0] / CELL); i <= Math.floor(box[2] / CELL); i++) {
        for (let j = Math.floor(box[1] / CELL); j <= Math.floor(box[3] / CELL); j++) {
          const k = i * 4096 + j, list = this.cells.get(k);
          if (list) list.push(e); else this.cells.set(k, [e]);
        }
      }
    }
  }

  at(x: number, z: number, exceptId: string): Entry | undefined {
    for (const e of this.cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? []) {
      if (e.id !== exceptId && x >= e.box[0] && x <= e.box[2] && z >= e.box[1] && z <= e.box[3] && insideFootprint(e.rings, x, z)) return e;
    }
    return undefined;
  }

  /**
   * For one wall: the top (m ODN) of a building standing directly in front of it at u, or -Infinity where it is open.
   * Undefined when no other building comes near. Candidates are gathered once, as callers ask at many points.
   */
  cover(id: string, f: EdgeFrame, bottom: number): ((u: number) => number) | undefined {
    const [ax, az] = f.xz(0, PROBE_M), [bx, bz] = f.xz(f.length, PROBE_M), x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
    const near = new Set<Entry>();
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
      for (const e of this.cells.get(i * 4096 + j) ?? []) if (e.id !== id && e.box[0] <= x1 && e.box[2] >= x0 && e.box[1] <= z1 && e.box[3] >= z0) near.add(e);
    }
    if (!near.size) return undefined;
    return (u) => {
      const [x, z] = f.xz(u, PROBE_M);
      for (const e of near) if (x >= e.box[0] && x <= e.box[2] && z >= e.box[1] && z <= e.box[3] && insideFootprint(e.rings, x, z)) return e.bottom < bottom + 2.5 ? e.top : -Infinity;
      return -Infinity;
    };
  }

  /** Height (m ODN) up to which a neighbour hides this wall, or -Infinity when it is open to the street. */
  blockedTop(id: string, f: EdgeFrame, bottom: number): number {
    let top = Infinity, hits = 0;
    for (const t of [0.2, 0.5, 0.8]) {
      const [x, z] = f.xz(f.length * t, PROBE_M);
      const e = this.at(x, z, id);
      if (e && e.bottom < bottom + 2.5) { hits++; top = Math.min(top, e.top); }
    }
    return hits >= 2 ? top : -Infinity;
  }
}
