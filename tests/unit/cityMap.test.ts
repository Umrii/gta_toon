import { describe, expect, it } from 'vitest';
import { clampView, fitView, joinLines, labelSpots, scaleBar, toScreen, toWorld, zoomAt, type Size } from '../../src/game/mapView';

const area = { x0: -1400, z0: -2400, width: 3200, depth: 3400 }, size: Size = [1280, 960];

describe('map view', () => {
  it('opens on the whole city, north up', () => {
    const v = fitView(area, size, 10);
    const nw = toScreen(v, size, area.x0, area.z0), se = toScreen(v, size, area.x0 + area.width, area.z0 + area.depth);
    expect(nw[0]).toBeGreaterThanOrEqual(0);
    expect(nw[1]).toBeCloseTo(10);
    expect(se[1]).toBeCloseTo(950);
    expect(se[0]).toBeGreaterThan(nw[0]);
  });
  it('puts a point back where it came from', () => {
    const v = { x: 12, z: -40, scale: 1.7 }, [sx, sy] = toScreen(v, size, 105, -260), [x, z] = toWorld(v, size, sx, sy);
    expect(x).toBeCloseTo(105);
    expect(z).toBeCloseTo(-260);
  });
  it('zooms around the pointer', () => {
    const v = { x: 0, z: 0, scale: 1 }, before = toWorld(v, size, 200, 700), after = toWorld(zoomAt(v, size, 200, 700, 2.5), size, 200, 700);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });
  it('cannot be dragged or zoomed off the city', () => {
    const v = clampView({ x: 99999, z: -99999, scale: 2 }, area, size, 10, 6);
    expect(toScreen(v, size, area.x0 + area.width, 0)[0]).toBeCloseTo(1270);
    expect(toScreen(v, size, 0, area.z0)[1]).toBeCloseTo(10);
    expect(clampView({ x: 0, z: 0, scale: 50 }, area, size, 10, 6).scale).toBe(6);
    expect(clampView({ x: 0, z: 0, scale: 0 }, area, size, 10, 6)).toEqual(fitView(area, size, 10));
  });
});

describe('street names on the map', () => {
  it('joins pieces of a street whichever way they were drawn', () => {
    const l = joinLines([[0, 0, 10, 0], [30, 0, 20, 0], [10, 0, 20, 0], [0, 50, 5, 50]]);
    expect(l.map((p) => p.length).sort()).toEqual([4, 8]);
  });
  it('fits names on straight stretches only, never upside down', () => {
    expect(labelSpots([100, 0, 0, 0], 60, 2, 500)).toEqual([{ x: 50, z: 0, angle: 0 }]);
    expect(labelSpots([0, 0, 40, 0], 60, 2, 500)).toEqual([]);
    expect(labelSpots([0, 0, 40, 0, 40, 40], 60, 2, 500)).toEqual([]);
    expect(labelSpots([0, 0, 1000, 0], 60, 2, 250)).toHaveLength(4);
  });
  it('uses round scale-bar distances', () => {
    expect(scaleBar(0.28, 160).metres).toBe(500);
    expect(scaleBar(2, 160).metres).toBe(50);
  });
});
