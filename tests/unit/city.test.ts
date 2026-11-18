import { describe, expect, it } from 'vitest';
import { Heightfield } from '../../src/city/Heightfield';
import { densify, interpolateAlong, ribbonEdges } from '../../src/city/geometry/ribbon';
import { outwardNormal, signedArea, triangulate } from '../../src/city/geometry/polygon';
import { buildBuildings, floorCount, hash01 } from '../../src/city/BuildingBuilder';
import type { BuildingRecord } from '../../src/city/types';

describe('Heightfield', () => {
  // 3 x 2 grid, spacing 10, origin (-10, -5): row 0 is north (z = -5).
  const field = new Heightfield({ nx: 3, nz: 2, spacing: 10, x0: -10, z0: -5 }, new Float32Array([0, 10, 20, 5, 15, 25]));

  it('returns exact node values', () => {
    expect(field.sample(-10, -5)).toBeCloseTo(0);
    expect(field.sample(10, -5)).toBeCloseTo(20);
    expect(field.sample(0, 5)).toBeCloseTo(15);
  });

  it('interpolates within cells on the mesh triangles', () => {
    expect(field.sample(-5, -5)).toBeCloseTo(5); // along north edge
    expect(field.sample(-10, 0)).toBeCloseTo(2.5); // along west edge
    expect(field.sample(-5, 0)).toBeCloseTo(7.5); // cell centre on the diagonal
  });

  it('clamps outside the grid', () => {
    expect(field.sample(-1000, -1000)).toBeCloseTo(0);
    expect(field.contains(0, 0)).toBe(true);
    expect(field.contains(50, 0)).toBe(false);
  });

  it('rejects mismatched data', () => {
    expect(() => new Heightfield({ nx: 2, nz: 2, spacing: 1, x0: 0, z0: 0 }, new Float32Array(3))).toThrow();
  });
});

describe('ribbon helpers', () => {
  it('densifies long segments', () => {
    const pts = densify([0, 0, 20, 0], 6);
    expect(pts.length).toBe(5);
    expect(pts[pts.length - 1]).toEqual([20, 0]);
  });

  it('offsets a straight line by half the width', () => {
    const { left, right } = ribbonEdges([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }], 4);
    expect(Math.abs(left[0]!.z - right[0]!.z)).toBeCloseTo(4);
    expect(left[0]!.x).toBeCloseTo(0);
  });

  it('keeps width at a right-angle corner via mitre', () => {
    const { left, right } = ribbonEdges([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 10 }], 2);
    const d = Math.hypot(left[1]!.x - right[1]!.x, left[1]!.z - right[1]!.z);
    expect(d).toBeCloseTo(2 * Math.SQRT2, 3);
  });

  it('interpolates bridge elevations by distance', () => {
    const ys = interpolateAlong([0, 0, 10, 0], [5, 15], densify([0, 0, 10, 0], 2.5));
    expect(ys[0]).toBeCloseTo(5);
    expect(ys[2]).toBeCloseTo(10);
    expect(ys[ys.length - 1]).toBeCloseTo(15);
  });
});

describe('polygon helpers', () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10];

  it('computes signed area', () => {
    expect(signedArea(square)).toBeCloseTo(100);
    expect(signedArea([0, 0, 0, 10, 10, 10, 10, 0])).toBeCloseTo(-100);
  });

  it('points wall normals away from the solid', () => {
    // Bottom edge of a positively oriented square: outward is -z (math "down").
    expect(outwardNormal(0, 0, 10, 0, 100, false)).toEqual([0, -1]);
    // Same edge as part of a hole: outward points into the hole (+z).
    expect(outwardNormal(0, 0, 10, 0, 100, true)).toEqual([-0, 1]);
  });

  it('triangulates polygons with holes', () => {
    const outer = [0, 0, 10, 0, 10, 10, 0, 10];
    const hole = [3, 3, 3, 7, 7, 7, 7, 3];
    const { triangles } = triangulate([outer, hole]);
    expect(triangles.length).toBe(8);
  });
});

describe('building geometry', () => {
  const base: BuildingRecord = {
    id: 'way/1', role: 'outline', t: 'yes', b: 40, h: 12, mh: 0, src: 'osm_height', conf: 'high',
    lv: 4, lvs: 'osm', m: 'stone', ms: 'heuristic', shop: false, p: [[0, 0, 10, 0, 10, 20, 0, 20]],
  };

  it('uses OSM levels when they give plausible storeys', () => {
    expect(floorCount({ lv: 4 }, 12, 3.8)).toBe(4);
    expect(floorCount({ lv: 30 }, 12, 3.8)).toBe(3); // 0.4 m storeys rejected
    expect(floorCount({ lv: null }, 12, 3.0)).toBe(4);
  });

  it('is deterministic per id', () => {
    expect(hash01('way/1')).toBe(hash01('way/1'));
    expect(hash01('way/1')).not.toBe(hash01('way/2'));
  });

  it('extrudes walls between base and top with a flat roof', () => {
    const { geometries, stats } = buildBuildings([base]);
    expect(stats.volumes).toBe(1);
    expect(stats.walls).toBe(4);
    const walls = geometries.get('stone')!;
    const pos = walls.getAttribute('position');
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) { minY = Math.min(minY, pos.getY(i)); maxY = Math.max(maxY, pos.getY(i)); }
    expect(minY).toBeCloseTo(40);
    expect(maxY).toBeCloseTo(52);
    const roof = geometries.get('roof')!;
    expect(roof.getAttribute('position').count).toBe(6); // two triangles
    expect(roof.getAttribute('normal').getY(0)).toBeCloseTo(1);
  });

  it('wall normals face outward', () => {
    const { geometries } = buildBuildings([base]);
    const walls = geometries.get('stone')!;
    const pos = walls.getAttribute('position');
    const nrm = walls.getAttribute('normal');
    for (let i = 0; i < pos.count; i += 3) {
      const cx = pos.getX(i) - 5, cz = pos.getZ(i) - 10;
      expect(cx * nrm.getX(i) + cz * nrm.getZ(i)).toBeGreaterThan(0);
    }
  });

  it('builds a gabled roof that peaks at the total height', () => {
    const gabled: BuildingRecord = { ...base, roof: { s: 'gabled', h: 4, obb: [5, 10, Math.PI / 2, 20, 10] } };
    const { geometries, stats } = buildBuildings([gabled]);
    expect(stats.pitchedRoofs).toBe(1);
    const roof = geometries.get('roof')!.getAttribute('position');
    let maxY = -Infinity;
    for (let i = 0; i < roof.count; i++) maxY = Math.max(maxY, roof.getY(i));
    expect(maxY).toBeCloseTo(52);
    const walls = geometries.get('stone')!.getAttribute('position');
    let wallTop = -Infinity;
    for (let i = 0; i < walls.count; i++) wallTop = Math.max(wallTop, walls.getY(i));
    expect(wallTop).toBeCloseTo(52); // gable-end triangles reach the ridge
  });

  it('adds an underside for raised parts', () => {
    const raised: BuildingRecord = { ...base, mh: 6, role: 'part' };
    const { geometries } = buildBuildings([raised]);
    expect(geometries.get('roof')!.getAttribute('position').count).toBe(12); // top + underside
  });
});
