/** Geometry integrity: façades, approach decks, shoreline, terrain detail and trees (Stage 3.1 regressions). */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { NeighbourIndex } from '../../src/city/buildings/neighbours';
import { generateBuildings, type EdgeReport } from '../../src/city/buildings/ProceduralBuildingGenerator';
import { PROFILES } from '../../src/city/buildings/profiles';
import { Heightfield } from '../../src/city/Heightfield';
import { coverage, leafMips } from '../../src/city/leafTexture';
import { TREES, treeShape } from '../../src/city/Props';
import { CompactBuffer } from '../../src/city/render/CompactBuffer';
import { buildBridges } from '../../src/city/stream/bridges';
import { Terrain, terrainChunk } from '../../src/city/Terrain';
import type { BuildingRecord, DeckFile, TunnelPortal, WayRecord } from '../../src/city/types';

const building = (over: Partial<BuildingRecord> = {}): BuildingRecord => ({
  id: 'way/1', role: 'outline', t: 'yes', b: 10, h: 14, mh: 0, src: 'lidar_estimate', conf: 'medium', lv: 4, lvs: 'osm', m: 'stone', ms: 'heuristic',
  shop: false, p: [[0, 0, 30, 0, 30, 18, 0, 18]], ...over,
});
type Options = Parameters<typeof generateBuildings>[2];
/** Every wall the generator lays out, in a stable order. */
function walls(records: BuildingRecord[], level: 'near' | 'mid' | 'far' = 'near', options: Options = {}): EdgeReport[] {
  const out: EdgeReport[] = [];
  generateBuildings(records, level, { ...options, onEdge: (e) => out.push(e) });
  return out;
}
const key = (e: EdgeReport): string => `${e.id}:${e.ring}:${e.edge}`;
const upper = (e: EdgeReport) => e.layout.openings.filter((o) => o.kind === 'window' && o.floor > 0);
const field = (height: (x: number, z: number) => number, n = 65, spacing = 4): Heightfield => {
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = height(i * spacing, j * spacing);
  return new Heightfield({ nx: n, nz: n, spacing, x0: 0, z0: 0 }, h);
};

describe('façades', () => {
  it('keep openings on their wall, clear of each other, for every profile', () => {
    for (const pf of Object.keys(PROFILES) as (keyof typeof PROFILES)[]) {
      const all = walls([building({ pf, shop: true })]);
      expect(all.some((e) => e.layout.openings.length), pf).toBe(true);
      for (const e of all) {
        const o = e.layout.openings;
        for (const q of o) {
          expect(q.u0, pf).toBeGreaterThan(-0.011);
          expect(q.u1, pf).toBeLessThan(e.frame.length + 0.011);
          expect(q.y1, pf).toBeLessThan(e.zones.corniceBottom + 0.011);
          expect(q.u1 - q.u0, pf).toBeGreaterThan(0.2);
        }
        o.forEach((a, i) => o.slice(i + 1).forEach((b) => expect(a.u1 <= b.u0 + 0.01 || b.u1 <= a.u0 + 0.01 || a.y1 <= b.y0 + 0.01 || b.y1 <= a.y0 + 0.01, `${pf} ${a.kind}/${b.kind}`).toBe(true)));
      }
    }
  });

  it('line up storeys on every side of a building, also on a slope', () => {
    const rows = walls([building({ pf: 'georgian' })], 'near', { groundAt: (x) => 10 + x * 0.06 }).filter((e) => upper(e).length).map((e) => new Map(upper(e).map((o) => [o.floor, o.y0.toFixed(2)])));
    expect(rows.length).toBeGreaterThan(2);
    const lines = new Set(rows.flatMap((m) => [...m.values()]));
    expect(lines.size).toBe(Math.max(...rows.map((m) => m.size)));
  });

  it('treat a curved front as one façade: bays are not restarted on every short edge', () => {
    const arc: number[] = [], n = 12, R = 14;
    for (let i = 0; i <= n; i++) { const a = Math.PI * (1 - i / n); arc.push(20 + Math.cos(a) * R, 14 - Math.sin(a) * R); }
    const front = walls([building({ pf: 'grainger_classical', p: [[...arc, 34, 30, 6, 30]] })]).filter((e) => e.frame.length < 5);
    expect(front.length).toBe(n);
    const windows = front.flatMap((e) => upper(e).filter((o) => o.floor === 1)), arcLength = front.reduce((s, e) => s + e.frame.length, 0), pitch = arcLength / windows.length;
    expect(windows.length).toBeGreaterThan(6);
    expect(pitch).toBeGreaterThan(2);
    expect(pitch).toBeLessThan(5);
  });

  it('give narrow walls sensible openings or none', () => {
    for (const w of [1.2, 2, 3, 4]) for (const e of walls([building({ p: [[0, 0, w, 0, w, 12, 0, 12]] })])) for (const o of upper(e)) {
      expect((o.y1 - o.y0) / (o.u1 - o.u0)).toBeLessThan(5);
      expect(o.u1 - o.u0).toBeLessThan(e.frame.length);
    }
  });

  it('put no window against a neighbour, even when the ground beside the wall falls away', () => {
    // Regression: walls drawn down to low ground also moved the base of the neighbour test, which then missed the neighbour.
    const a = building(), b = building({ id: 'way/2', b: 10, p: [[30, 0, 60, 0, 60, 18, 30, 18]] }), options = { neighbours: new NeighbourIndex([a, b]), groundAt: (_x: number, z: number) => (z > 17 ? 5 : 10) };
    const shared = walls([a], 'near', options).filter((e) => Math.abs(e.frame.nx - 1) < 1e-6);
    expect(shared).toHaveLength(1);
    expect(shared[0]!.party).toBe(true);
    expect(shared[0]!.layout.openings).toHaveLength(0);
  });

  it('draw walls down to the lowest ground beside them', () => {
    const g = generateBuildings([building()], 'far', { groundAt: (_x, z) => (z > 17 ? 6 : 10) }).buffer.pack()!;
    let low = Infinity;
    for (let i = 1; i < g.position.length; i += 3) low = Math.min(low, g.position[i]!);
    expect(low).toBeLessThan(6);
  });

  it('lay out the same façade at every level of detail, and the same way every time', () => {
    const r = [building({ pf: 'victorian_brick' })], plain = (l: 'near' | 'mid' | 'far') => walls(r, l).map((e) => [key(e), e.layout.openings.map((o) => [o.kind, o.u0, o.u1, o.y0, o.y1])]);
    expect(plain('mid')).toEqual(plain('near'));
    expect(plain('far')).toEqual(plain('near'));
    expect(plain('near')).toEqual(plain('near'));
  });

  it('open an archway where a mapped way runs through the building', () => {
    const e = walls([building({ shop: true })], 'near', { passages: { 'way/1': [15, 0, 4, 0, 1] } }).find((q) => q.frame.nz < -0.9)!, arch = e.layout.openings.filter((o) => o.kind === 'passage');
    expect(arch).toHaveLength(1);
    expect(arch[0]!.u1 - arch[0]!.u0).toBeCloseTo(4, 1);
    const mid = (arch[0]!.u0 + arch[0]!.u1) / 2, [x, z] = e.frame.xz(mid, 0);
    expect(Math.hypot(x - 15, z)).toBeLessThan(0.3);
  });
});

describe('decks and portals', () => {
  const flat = field(() => 0), square = [10, 10, 5, 40, 10, 5, 40, 20, 5, 10, 20, 5];
  const decks = (over: Partial<DeckFile['groups'][number]> = {}): DeckFile => ({ groups: [{ ways: ['way/d'], surfaces: { a: [[square]] }, edges: [square], kerbs: [], gates: [], ...over }] });
  const build = (d: DeckFile, models: WayRecord[] = []) => { const buf = new CompactBuffer(); buildBridges(buf, d, [], models, flat, [], /^$/); return buf.pack()!; };
  const highest = (g: { position: ArrayLike<number> }, inside: (x: number, z: number) => boolean): number => { let y = -Infinity; for (let i = 0; i < g.position.length; i += 3) if (inside(g.position[i]!, g.position[i + 2]!)) y = Math.max(y, g.position[i + 1]!); return y; };

  it('stand a parapet at a drop, and leave the way open where another way carries on', () => {
    expect(highest(build(decks()), () => true)).toBeGreaterThan(5.9);
    expect(highest(build(decks({ gates: [[10, 15, 30]] })), (x) => x < 12)).toBeLessThan(5.5);
  });

  it('raise no second parapet inside the ramp of a landmark model', () => {
    // Regression: the mapped approach of the Swing Bridge walled off half the footway of the model's own ramp.
    const model = { id: 'way/m', kind: 'road', c: 'tertiary', w: 8, b: true, n: 'Swing Bridge', p: [80, 15, 60, 15], y: [6, 5] } as unknown as WayRecord;
    expect(highest(build(decks(), [model]), (x) => x > 20 && x < 38)).toBeLessThan(5.5);
  });

  it('close a tunnel mouth with a block that stands on the ground and faces the road', () => {
    const p: TunnelPortal = { x: 100, z: 100, dx: 1, dz: 0, y: 0, top: 6, len: 10, half: 5, mouth: 3.5, way: 'way/t' }, g = build({ groups: [], portals: [p] });
    const inBlock = (x: number, z: number): boolean => x > 99 && x < 111 && Math.abs(z - 100) < 5.6;
    for (let i = 0; i < g.position.length; i += 3) expect(inBlock(g.position[i]!, g.position[i + 2]!)).toBe(true);
    expect(highest(g, () => true)).toBeGreaterThan(6);
  });
});

describe('terrain', () => {
  const hills = field((x, z) => Math.sin(x / 30) * 3 + z * 0.05);
  it('leaves no floor over water: skipped cells are replaced by the exact land polygons', () => {
    // One 4 m cell at (8, 8), of which only the west half is land.
    const g = terrainChunk(hills, 0, 0, 32, 1, { skip: [2 * 32 + 2], land: [[[800, 800, 1000, 800, 1000, 1200, 800, 1200]]] }), mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const floor = (x: number, z: number): THREE.Intersection | undefined => new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0];
    expect(floor(9.1, 10.2)!.point.y).toBeCloseTo(hills.sample(9.1, 10.2), 3);
    expect(floor(11.1, 10.2)).toBeUndefined();
    expect(floor(13.1, 10.2)!.point.y).toBeCloseTo(hills.sample(13.1, 10.2), 3);
  });

  it('builds full detail only where asked, and takes it away again', () => {
    const t = new Terrain(hills, 128, new THREE.MeshBasicMaterial(), { cells: 32, chunks: {} }), shown = (): number => { let n = 0; for (let i = 0; i < t.mesh.instanceCount; i++) if (t.mesh.getVisibleAt(i)) n++; return n; };
    const chunks = shown();
    expect(chunks).toBe(4);
    for (let round = 0; round < 3; round++) {
      for (const k of ['0_0', '1_0', '0_1', '1_1']) t.setDetailed(k, true);
      expect(shown()).toBe(chunks); // one form of each chunk, never both and never neither
      for (const k of ['0_0', '1_0', '0_1', '1_1']) t.setDetailed(k, false);
      expect(shown()).toBe(chunks);
    }
    expect(t.mesh.instanceCount).toBe(8); // slots are used again
  });
});

describe('trees', () => {
  const at = (i: number): { x: number; z: number } => ({ x: i * 3.7, z: i * 1.9 });
  it('get a steady shape that fits the room to the nearest wall', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const r = { ...at(i), s: 'osm', v: 1, c: (i % 80) / 10 } as const, t = treeShape(r);
      expect(treeShape(r)).toBe(t);
      expect(t.room * r.v <= r.c || t.model === 'tree_d').toBe(true); // the narrow form is the fallback
      seen.add(t.model);
    }
    expect(seen.size).toBe(TREES.length);
  });

  it('keep their leaves at a distance: every mip level passes the alpha test about as often', () => {
    const size = 128, leaves = Array.from({ length: 60 }, (_, i) => [(i * 47.3) % 128, (i * 81.7) % 128, 3 + (i % 5)] as const), data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) data.set([150, 170, 90, leaves.some(([x, y, r]) => Math.hypot((i % size) - x, Math.floor(i / size) - y) < r) ? 255 : 0], i * 4);
    const mips = leafMips({ data, width: size, height: size }), full = coverage(mips[0]!);
    for (const m of mips.slice(1, 5)) expect(Math.abs(coverage(m) - full)).toBeLessThan(0.12);
  });

  it('have near, mid and far models that share an outline and cost less with distance', () => {
    const b = readFileSync('public/assets/blender/props.glb'), json = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + new DataView(b.buffer, b.byteOffset).getUint32(12, true)))) as { nodes: { name: string; mesh: number }[]; meshes: { primitives: { indices: number; attributes: { POSITION: number } }[] }[]; accessors: { count: number; min: number[]; max: number[] }[] };
    const of = (name: string) => { const p = json.meshes[json.nodes.find((n) => n.name === name)!.mesh]!.primitives[0]!, a = json.accessors[p.attributes.POSITION]!; return { tris: json.accessors[p.indices]!.count / 3, height: a.max[1]!, width: a.max[0]! - a.min[0]! }; };
    for (const t of TREES) {
      const near = of(t.model), mid = of(t.model.replace('tree', 'treemid'));
      expect(near.height).toBeGreaterThan(t.height * 0.85);
      expect(near.height).toBeLessThan(t.height * 1.15);
      expect(Math.abs(mid.height - near.height)).toBeLessThan(near.height * 0.12);
      expect(mid.tris).toBeLessThan(near.tris * 0.6);
      expect(near.tris).toBeLessThan(2000);
    }
    expect(of('tree_far').tris).toBeLessThan(60);
  });
});
