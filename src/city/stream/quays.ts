import * as THREE from 'three';
import { insideFootprint } from '../buildings/neighbours';
import type { Heightfield } from '../Heightfield';
import type { CompactBuffer, FaceSink } from '../render/CompactBuffer';
import { Layer } from '../render/layers';
import type { WaterRecord, WayRecord } from '../types';
import { DeckIndex } from './bridges';
import { SURFACES, gridSplits } from './drape';

const POST = 4, FINE = 0.5, RAIL_TOP = 1.15, BED = 1.6, TIDE = 1.5;
const UP = { x: 0, y: 1, z: 0 };

/** Openings where a deck meets the bank at walking level, so a railing never blocks the way across. */
export class Gates {
  private readonly decks: DeckIndex;
  /** `shapes` are flat rings from the landmark models, whose decks differ from the mapped centrelines. */
  constructor(ways: readonly WayRecord[], private readonly shapes: readonly (readonly number[])[] = []) { this.decks = new DeckIndex(ways); }
  open(x: number, y: number, z: number): boolean { return this.shapes.some((s) => insideFootprint([s], x, z)) || this.decks.covers(x, y, z, 1.3, 0.1, undefined, 2); }
}

/**
 * Stone walls along every mapped water edge, with railings beside rivers (inferred). The wall top follows the terrain mesh
 * exactly, and meets the coping stones that the pipeline lays as a street surface. Islands are bridge piers: no railings.
 */
export function buildQuays(buf: CompactBuffer, water: readonly WaterRecord[], field: Heightfield, gates: Gates): void {
  const stone = new THREE.Color(0xa39c8d), iron = new THREE.Color(0x3a4246), weed = new THREE.Color(0x4f5344);
  const wall = buf.layer(Layer.Ashlar), metal = buf.layer(Layer.Plain);
  const { nx, nz, spacing, x0, z0 } = field.meta, x1 = x0 + (nx - 1) * spacing, z1 = z0 + (nz - 1) * spacing;
  const rail = (sink: FaceSink, a: THREE.Vector3Like, b: THREE.Vector3Like, o: { x: number; z: number }, h: number, half: number): void => {
    for (const s of [1, -1]) sink.quad({ x: a.x, y: a.y + h - half, z: a.z }, { x: b.x, y: b.y + h - half, z: b.z }, { x: b.x, y: b.y + h + half, z: b.z }, { x: a.x, y: a.y + h + half, z: a.z }, [0, 0], [1, 0], [1, 1], [0, 1], iron, { x: o.x * s, y: 0, z: o.z * s });
    sink.quad({ x: a.x - o.x * half, y: a.y + h + half, z: a.z - o.z * half }, { x: b.x - o.x * half, y: b.y + h + half, z: b.z - o.z * half }, { x: b.x + o.x * half, y: b.y + h + half, z: b.z + o.z * half }, { x: a.x + o.x * half, y: a.y + h + half, z: a.z + o.z * half }, [0, 0], [1, 0], [1, 1], [0, 1], iron, UP);
  };
  for (const w of water) for (const [r, ring] of w.p.entries()) {
    let walked = 0, nextPost = 0;
    for (let e = 0; e < ring.length; e += 2) {
      const ex = ring[e]!, ez = ring[e + 1]!, fx = ring[(e + 2) % ring.length]!, fz = ring[(e + 3) % ring.length]!, L = Math.hypot(fx - ex, fz - ez);
      if (L < 0.02) continue;
      const mx = (ex + fx) / 2, mz = (ez + fz) / 2, tx = (fx - ex) / L, tz = (fz - ez) / L;
      let nxv = tz, nzv = -tx; // towards land
      if (insideFootprint(w.p, mx + nxv * 0.05, mz + nzv * 0.05)) { nxv = -nxv; nzv = -nzv; }
      const out = { x: -nxv, y: 0, z: -nzv }, lift = SURFACES.c.lift;
      const height = (x: number, z: number): number => Math.max(w.y + 0.1, field.sample(x, z));
      const splits = gridSplits(field, ex, ez, fx, fz);
      for (let i = 0; i + 1 < splits.length; i++) {
        const s0 = splits[i]! * L, s1 = splits[i + 1]! * L, l = s1 - s0;
        if (l < 1e-3) continue;
        const ax = ex + tx * s0, az = ez + tz * s0, bx = ex + tx * s1, bz = ez + tz * s1, lx = (ax + bx) / 2 + nxv * 0.4, lz = (az + bz) / 2 + nzv * 0.4;
        if (lx < x0 + 0.5 || lx > x1 - 0.5 || lz < z0 + 0.5 || lz > z1 - 0.5) continue; // the map's own edge
        if (water.some((q) => q !== w && insideFootprint(q.p, lx, lz))) continue; // two mapped reaches of one river
        const ga = height(ax, az), gb = height(bx, bz), open = gates.open(ax, ga, az) || gates.open(bx, gb, bz) || gates.open((ax + bx) / 2, (ga + gb) / 2, (az + bz) / 2);
        const cap = open ? 0.1 : lift, ya = ga + cap, yb = gb + cap, y0 = w.y - BED, u = walked + s0;
        const A = { x: ax, y: ya, z: az }, B = { x: bx, y: yb, z: bz };
        // Below high water the stone is dark with weed and silt.
        const tide = Math.min(w.y + (w.k === 'river' ? TIDE : 0.2), ya - 0.1, yb - 0.1);
        wall.quad({ ...A, y: y0 }, { ...B, y: y0 }, { ...B, y: tide }, { ...A, y: tide }, [u, y0], [u + l, y0], [u + l, tide], [u, tide], weed, out);
        wall.quad({ ...A, y: tide }, { ...B, y: tide }, B, A, [u, tide], [u + l, tide], [u + l, yb], [u, ya], stone, out);
        if (r > 0 || w.k !== 'river') continue;
        const parts = open ? Math.max(1, Math.ceil(l / FINE)) : 1, at = (t: number) => ({ x: ax + (bx - ax) * t + nxv * 0.25, y: ga + (gb - ga) * t + lift, z: az + (bz - az) * t + nzv * 0.25 });
        let run: number | null = null;
        for (let k = 0; k <= parts; k++) {
          const m = at((k + 0.5) / parts), shut = k < parts && !gates.open(m.x, m.y - lift, m.z);
          if (shut && run === null) run = k;
          if (shut || run === null) continue;
          const P = at(run / parts), Q = at(k / parts);
          rail(metal, P, Q, out, RAIL_TOP, 0.035);
          rail(metal, P, Q, out, 0.62, 0.02);
          run = null;
        }
        for (; nextPost < u + l; nextPost += POST) {
          if (nextPost < u) continue;
          const c = at((nextPost - u) / l);
          if (gates.open(c.x, c.y - lift, c.z)) continue;
          const px = tx * 0.04, pz = tz * 0.04;
          for (const s of [1, -1]) metal.quad({ x: c.x - px, y: c.y, z: c.z - pz }, { x: c.x + px, y: c.y, z: c.z + pz }, { x: c.x + px, y: c.y + RAIL_TOP, z: c.z + pz }, { x: c.x - px, y: c.y + RAIL_TOP, z: c.z - pz }, [0, 0], [1, 0], [1, 1], [0, 1], iron, { x: out.x * s, y: 0, z: out.z * s });
        }
      }
      walked += L;
    }
  }
}
