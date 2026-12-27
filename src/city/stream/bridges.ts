import * as THREE from 'three';
import type { Heightfield } from '../Heightfield';
import { densify, interpolateAlong, ribbonEdges, type RibbonPoint } from '../geometry/ribbon';
import type { CompactBuffer } from '../render/CompactBuffer';
import { Layer } from '../render/layers';
import type { WaterRecord, WayRecord } from '../types';
import { insideFootprint } from '../buildings/neighbours';

const DECK = 1.2, PARAPET = 1.05;
const FOOT = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway']);
const UP = { x: 0, y: 1, z: 0 };

/** Every bridge deck in the map: surface, edge beams, parapets and piers. Always loaded; there are few. */
export function buildBridges(buf: CompactBuffer, ways: readonly WayRecord[], field: Heightfield, water: readonly WaterRecord[], noPiers: RegExp): void {
  const concrete = new THREE.Color(0xa9a59b), asphalt = new THREE.Color(0x77787c), paving = new THREE.Color(0xb9b3a6), stone = new THREE.Color(0xa99a80), ballast = new THREE.Color(0xa39a8c);
  const wet = (x: number, z: number): boolean => water.some((w) => insideFootprint(w.p, x, z));
  for (const w of ways) {
    if (!w.b || !w.y || w.y.length * 2 !== w.p.length || w.p.length < 4) continue;
    const foot = FOOT.has(w.c), rail = w.kind === 'rail';
    const dense = densify(w.p, 8), ys = interpolateAlong(w.p, w.y, dense);
    const pts: RibbonPoint[] = dense.map(([x, z], i) => ({ x, z, y: ys[i]! + (foot ? 0.16 : 0.06) }));
    const { left, right } = ribbonEdges(pts, Math.max(w.w, foot ? 2 : 4) + (foot ? 0 : 0.6));
    const top = buf.layer(foot ? Layer.Paving : rail ? Layer.Ballast : Layer.Asphalt), side = buf.layer(rail ? Layer.Ashlar : Layer.Concrete), beam = rail ? stone : concrete;
    let v = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = left[i]!, b = right[i]!, c = right[i + 1]!, d = left[i + 1]!, seg = Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.z - pts[i]!.z), W = Math.hypot(a.x - b.x, a.z - b.z);
      top.quad(a, b, c, d, [0, v], [W, v], [W, v + seg], [0, v + seg], foot ? paving : rail ? ballast : asphalt, UP);
      const down = (p: RibbonPoint, h: number) => ({ x: p.x, y: p.y + h, z: p.z });
      const out = { x: a.x - b.x, y: 0, z: a.z - b.z }, inn = { x: -out.x, y: 0, z: -out.z };
      const uv = [[v, 0], [v + seg, 0], [v + seg, 2], [v, 2]] as const;
      side.quad(down(a, -DECK), down(b, -DECK), down(c, -DECK), down(d, -DECK), ...uv, beam, { x: 0, y: -1, z: 0 });
      for (const [p, q, o] of [[a, d, out], [b, c, inn]] as const) {
        side.quad(down(p, -DECK), down(q, -DECK), down(q, PARAPET), down(p, PARAPET), ...uv, beam, o);
        side.quad(down(p, 0), down(q, 0), down(q, PARAPET), down(p, PARAPET), ...uv, beam, { x: -o.x, y: 0, z: -o.z });
      }
      v += seg;
      // Piers under long, high decks on land.
      if (noPiers.test(w.n ?? '') || foot) continue;
      const m = pts[i]!, ground = field.sample(m.x, m.z);
      if (i > 0 && i % 4 === 0 && m.y - ground > 5 && !wet(m.x, m.z)) {
        const t = { x: (d.x - a.x) / seg, z: (d.z - a.z) / seg }, n = { x: out.x / W, z: out.z / W }, hw = W * 0.32, hd = 0.7, y1 = m.y - DECK, y0 = ground - 1;
        const corner = (s: number, u: number, y: number) => ({ x: m.x + n.x * hw * s + t.x * hd * u, y, z: m.z + n.z * hw * s + t.z * hd * u });
        for (const [s0, u0, s1, u1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) {
          const f = { x: n.x * (s0 + s1) + t.x * (u0 + u1), y: 0, z: n.z * (s0 + s1) + t.z * (u0 + u1) };
          buf.layer(rail ? Layer.Ashlar : Layer.Concrete).quad(corner(s0, u0, y0), corner(s1, u1, y0), corner(s1, u1, y1), corner(s0, u0, y1), [0, y0], [hw * 2, y0], [hw * 2, y1], [0, y1], rail ? stone : concrete, f);
        }
      }
    }
  }
}
