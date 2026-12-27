import { describe, expect, it } from 'vitest';
import type { BuildingRecord } from '../../src/city/types';
import { PROFILES, classifyProfile } from '../../src/city/buildings/profiles';
import { hash01, bayCentres, floorBands, layoutEdge, verticalZones } from '../../src/city/buildings/facadeLayout';
import { NeighbourIndex, pointInRing } from '../../src/city/buildings/neighbours';
import { generateBuildings, segmentsExcluding } from '../../src/city/buildings/ProceduralBuildingGenerator';
import type { PackedGeometry } from '../../src/city/render/CompactBuffer';
import { rangeRoof } from '../../src/city/buildings/roofs';
import { Layer } from '../../src/city/render/layers';

function record(over: Partial<BuildingRecord> = {}): BuildingRecord {
  return {
    id: 'way/1', role: 'outline', t: 'yes', b: 40, h: 20, mh: 0, src: 'lidar_estimate', conf: 'medium',
    lv: 6, lvs: 'estimated_from_height', m: 'stone', ms: 'heuristic_historic_core_zone', shop: true,
    // 30 m x 18 m rectangle, counter-clockwise in x/z.
    p: [[0, 0, 30, 0, 30, 18, 0, 18]],
    ...over,
  };
}

const classical = PROFILES.grainger_classical;

describe('classifyProfile', () => {
  it('follows the documented rule order', () => {
    expect(classifyProfile(record()).profile).toBe('grainger_classical');
    expect(classifyProfile(record({ t: 'retail' })).profile).toBe('retail_shopfront');
    expect(classifyProfile(record({ t: 'retail' })).wallMaterial).toBe('stone');
    expect(classifyProfile(record({ m: 'brick', ms: 'osm_building_material' })).profile).toBe('victorian_brick');
    expect(classifyProfile(record({ m: 'concrete' })).profile).toBe('modern_commercial');
    expect(classifyProfile(record({ h: 55 })).profile).toBe('modern_commercial');
    expect(classifyProfile(record({ pf: 'georgian' }))).toMatchObject({ profile: 'georgian', reason: 'pipeline' });
    expect(classifyProfile(record(), 'victorian_brick')).toMatchObject({ profile: 'victorian_brick', reason: 'qa_override' });
  });
});

describe('floorBands', () => {
  it('fills the façade from street level to the cornice without gaps', () => {
    const bands = floorBands(40, 59, classical, null);
    expect(bands[0]!.y0).toBe(40);
    expect(bands[bands.length - 1]!.y1).toBeCloseTo(59, 6);
    for (let i = 1; i < bands.length; i++) expect(bands[i]!.y0).toBeCloseTo(bands[i - 1]!.y1, 6);
  });

  it('uses the recorded level count only when it gives a plausible storey height', () => {
    expect(floorBands(0, 19, classical, 6)).toHaveLength(6);
    // 20 levels in 19 m would be < 1 m per storey: ignored, profile storey height used instead.
    const fallback = floorBands(0, 19, classical, 20);
    expect(fallback.length).toBeLessThan(8);
    for (const b of fallback.slice(1)) expect(b.y1 - b.y0).toBeGreaterThanOrEqual(2.6);
  });
});

describe('layoutEdge', () => {
  const zones = verticalZones(40, 60, true, classical);
  const base = {
    length: 30, profile: classical, zones, base: 40, levels: 6, party: false, rear: false, shop: true,
    groundAt: () => 40.5, seed: 'way/1:0:0',
  };

  it('keeps every opening on the edge and inside its storey, without overlaps', () => {
    const layout = layoutEdge(base);
    expect(layout.openings.length).toBeGreaterThan(10);
    for (const o of layout.openings) {
      expect(o.u0).toBeGreaterThanOrEqual(0);
      expect(o.u1).toBeLessThanOrEqual(30);
      const unit = layout.units[o.unit]!;
      const band = unit.floors[o.floor]!;
      expect(o.y0).toBeGreaterThanOrEqual(band.y0 - 1e-6);
      expect(o.y1).toBeLessThanOrEqual(band.y1 + 1e-6);
    }
    // Windows on one storey share sill and head heights within a frontage unit (aligned rows).
    const firstFloor = layout.openings.filter((o) => o.floor === 2 && o.unit === 0);
    expect(new Set(firstFloor.map((o) => o.y0.toFixed(3))).size).toBe(1);
    const sorted = layout.openings.filter((o) => o.floor === 2).sort((a, b) => a.u0 - b.u0);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.u0).toBeGreaterThan(sorted[i - 1]!.u1);
  });

  it('gives party walls no openings and is deterministic', () => {
    expect(layoutEdge({ ...base, party: true }).openings).toHaveLength(0);
    expect(JSON.stringify(layoutEdge(base))).toBe(JSON.stringify(layoutEdge(base)));
  });

  it('places bays inside the margins', () => {
    const c = bayCentres(30, classical);
    expect(c.length).toBe(Math.floor((30 - 2 * classical.edgeMargin) / classical.bayWidth));
    expect(c[0]! - classical.windowWidth / 2).toBeGreaterThan(0);
  });
});

/** Triangles of one texture layer as [a, b, c, normal]. */
function faces(g: PackedGeometry, layer: number): { p: [number, number, number][]; n: [number, number, number] }[] {
  const out: { p: [number, number, number][]; n: [number, number, number] }[] = [];
  for (let i = 0; i < g.index.length; i += 3) {
    const v = [g.index[i]!, g.index[i + 1]!, g.index[i + 2]!];
    if (g.tint[v[0]! * 4 + 3] !== layer) continue;
    out.push({ p: v.map((k) => [g.position[k * 3]!, g.position[k * 3 + 1]!, g.position[k * 3 + 2]!]), n: [0, 1, 2].map((a) => g.normal[v[0]! * 4 + a]! / 127) as [number, number, number] });
  }
  return out;
}
const top = (g: PackedGeometry): number => { let y = -Infinity; for (let i = 1; i < g.position.length; i += 3) y = Math.max(y, g.position[i]!); return y; };

describe('generateBuildings', () => {
  const ring = record().p[0]!;
  const distToRing = (x: number, z: number): number => {
    let best = Infinity;
    const n = ring.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = ring[2 * i]!, az = ring[2 * i + 1]!, dx = ring[2 * j]! - ax, dz = ring[2 * j + 1]! - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
    }
    return best;
  };
  const plain = (r: BuildingRecord): PackedGeometry => generateBuildings([r], 'near').buffer.pack()!;

  it('keeps walls on or inside the footprint, and relief within a cornice depth of it', () => {
    const g = plain(record());
    for (const f of faces(g, Layer.Ashlar)) for (const [x, , z] of f.p) if (!pointInRing(ring, x, z)) expect(distToRing(x, z)).toBeLessThan(1e-3);
    for (let i = 0; i < g.position.length; i += 3) {
      const x = g.position[i]!, z = g.position[i + 2]!;
      if (!pointInRing(ring, x, z)) expect(distToRing(x, z)).toBeLessThanOrEqual(classical.cornice.depth * 1.5 + 0.1);
    }
  });

  it('points façade faces outward, with winding that matches the normals', () => {
    let checked = 0;
    for (const { p, n } of faces(plain(record()), Layer.Ashlar)) {
      const [a, b, c] = p as [[number, number, number], [number, number, number], [number, number, number]];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
      const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      expect(w[0]! * n[0] + w[1]! * n[1] + w[2]! * n[2]).toBeGreaterThan(0);
      const cx = (a[0] + b[0] + c[0]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
      if (Math.abs(n[1]) > 0.1 || distToRing(cx, cz) > 1e-3) continue;
      expect(pointInRing(ring, cx + n[0] * 0.05, cz + n[2] * 0.05)).toBe(false);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('is deterministic and gives each level less geometry than the one before', () => {
    expect(Array.from(plain(record()).position)).toEqual(Array.from(plain(record()).position));
    expect(hash01('way/1')).toBe(hash01('way/1'));
    expect(hash01('way/1')).not.toBe(hash01('way/2'));
    const [near, mid, far] = (['near', 'mid', 'far'] as const).map((l) => generateBuildings([record()], l).buffer.triangleCount) as [number, number, number];
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
    expect(far).toBeLessThan(40);
    const info = generateBuildings([record()], 'near').buildings[0]!;
    expect(info.windows).toBeGreaterThan(30);
    expect(info.doors + info.shopfronts).toBeGreaterThan(0);
    expect(info).toMatchObject({ id: 'way/1', profile: 'grainger_classical', heightSource: 'lidar_estimate' });
  });

  it('adds chimney stacks for brick buildings too', () => {
    const b = generateBuildings([record({ m: 'brick', ms: 'osm_building_material', p: [[0, 0, 60, 0, 60, 18, 0, 18]] })], 'near').buildings[0]!;
    expect(b.profile).toBe('victorian_brick');
    expect(b.chimneys).toBeGreaterThan(0);
  });

  it('builds the same detail for a clockwise footprint', () => {
    const cw = record({ p: [[0, 0, 0, 18, 30, 18, 30, 0]] });
    const a = generateBuildings([cw], 'near').buildings[0]!, b = generateBuildings([record()], 'near').buildings[0]!;
    // Edges are numbered differently, so only the seeded ground-floor choice of door, shop or window may change.
    expect(a.storeys).toBe(b.storeys);
    expect(a.facadeEdges).toBe(b.facadeEdges);
    expect(Math.abs(a.windows - b.windows)).toBeLessThanOrEqual(8);
  });

  it('treats edges shared with a neighbour as blank party walls', () => {
    const neighbours = new NeighbourIndex([record(), record({ id: 'way/2', p: [[30, 0, 50, 0, 50, 18, 30, 18]] })]);
    expect(generateBuildings([record()], 'near', { neighbours }).buildings[0]!.partyEdges).toBe(1);
  });

  it('puts slate ranges behind the parapet of historic blocks, inside the outline', () => {
    const outer = [0, 0, 30, 0, 30, 18, 0, 18], roof = rangeRoof(outer, () => false)!;
    for (const [x, z] of roof.inner) expect(pointInRing(outer, x, z)).toBe(true);
    expect(roof.rise).toBeGreaterThan(1);
    expect(faces(plain(record()), Layer.Slate).length).toBeGreaterThan(4);
    expect(rangeRoof([0, 0, 30, 0, 30, 3, 0, 3], () => false)).toBeNull(); // too narrow to inset
    expect(rangeRoof(outer, () => true)).toBeNull(); // walled in on every side
    const party = rangeRoof(outer, (ax, _az, bx) => ax === 30 && bx === 30)!;
    expect(party.inner.some(([x]) => Math.abs(x - 30) < 1e-6)).toBe(true); // the end wall stays vertical
  });

  it('raises a gabled roof to the recorded height, following its planes', () => {
    // Ridge along x at z = 9: eaves 16 m, ridge 20 m above base 40.
    const gabled = record({ roof: { s: 'gabled', h: 4, pl: [[0, 4 / 9, 16], [0, -4 / 9, 24]] }, ea: 16, pf: 'tyneside_terrace' });
    const slates = faces(plain(gabled), Layer.Slate).filter((f) => f.n[1] > 0.3);
    expect(slates.length).toBeGreaterThan(1);
    expect(Math.max(...slates.flatMap((f) => f.p.map((q) => q[1])))).toBeCloseTo(60, 1);
    expect(top(generateBuildings([gabled], 'far').buffer.pack()!)).toBeCloseTo(60, 1);
  });

  it('gives raised parts an underside', () => {
    const under = faces(generateBuildings([record({ mh: 6, role: 'part' })], 'mid').buffer.pack()!, Layer.Concrete).concat(faces(generateBuildings([record({ mh: 6, role: 'part' })], 'mid').buffer.pack()!, Layer.FlatRoof), faces(generateBuildings([record({ mh: 6, role: 'part' })], 'mid').buffer.pack()!, Layer.Plain));
    expect(under.some((f) => f.n[1] < -0.9 && Math.abs(f.p[0]![1] - 46) < 0.01)).toBe(true);
  });
});

describe('segmentsExcluding', () => {
  it('returns the uncovered pieces', () => {
    expect(segmentsExcluding(0, 10, [[2, 3], [5, 6]])).toEqual([[0, 2], [3, 5], [6, 10]]);
    expect(segmentsExcluding(0, 10, [[-1, 11]])).toEqual([]);
  });
});
