import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { packLandmark, parseMaterialName } from '../../src/city/landmarkModel';
import { Heightfield } from '../../src/city/Heightfield';
import { TREES } from '../../src/city/Props';
import { setOverlayVisible } from '../../src/city/overlay';
import { CompactBuffer } from '../../src/city/render/CompactBuffer';
import { Layer } from '../../src/city/render/layers';
import { ChunkBuilder } from '../../src/city/stream/ChunkBuilder';
import { chunkDistance, levelFor } from '../../src/city/stream/lod';
import { buildQuays, Gates } from '../../src/city/stream/quays';
import { StreetNames } from '../../src/city/streetNames';
import { terrainChunk } from '../../src/city/Terrain';
import type { BuildingRecord, StreetFile, WaterRecord, WayRecord } from '../../src/city/types';
import { compass, damp, dampAngle, moveDirection } from '../../src/game/movement';

const slope = (): Heightfield => { const n = 33, h = new Float32Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = i * 0.5 + j * 0.25; return new Heightfield({ nx: n, nz: n, spacing: 8, x0: 0, z0: 0 }, h); };
const way = (o: Partial<WayRecord>): WayRecord => ({ kind: 'road', c: 'residential', w: 8, p: [0, 0, 100, 0], ...o }) as WayRecord;

describe('labels', () => {
  it('hides the overlay element itself, so stale labels cannot stay on screen', () => {
    // Regression: L stopped label rendering but left the last frame of the CSS overlay visible.
    const el = { style: { visibility: '' } };
    setOverlayVisible(el, false);
    expect(el.style.visibility).toBe('hidden');
    setOverlayVisible(el, true);
    expect(el.style.visibility).toBe('');
  });
});

describe('level of detail', () => {
  const lod = { near: 60, mid: 280 };
  it('measures to the chunk edge and counts height', () => {
    expect(chunkDistance(64, 64, 0, 0, 0, 128)).toBe(0);
    expect(chunkDistance(158, 64, 40, 0, 0, 128)).toBeCloseTo(50);
  });
  it('switches in order and holds its level just past a limit', () => {
    expect([10, 100, 400].map((d) => levelFor(d, 'far', lod))).toEqual(['near', 'mid', 'far']);
    expect(levelFor(65, 'near', lod)).toBe('near');
    expect(levelFor(65, 'mid', lod)).toBe('mid');
    expect(levelFor(300, 'mid', lod)).toBe('mid');
    expect(levelFor(300, 'far', lod)).toBe('far');
  });
});

describe('ChunkBuilder', () => {
  const field = slope();
  const building = (id: string, x: number): BuildingRecord => ({ id, role: 'outline', t: 'yes', b: 5, h: 12, mh: 0, src: 'lidar_estimate', conf: 'medium', lv: 3, lvs: 'osm', m: 'brick', ms: 'heuristic', shop: false, p: [[x, 20, x + 20, 20, x + 20, 40, x, 40]] }) as BuildingRecord;
  const streets: StreetFile = { size: 128, chunks: { '0_0': { a: [[[1000, 6000, 9000, 6000, 9000, 7000, 1000, 7000]]] } } };
  const make = (hidden: string[] = []): ChunkBuilder => new ChunkBuilder({ field, buildings: [building('way/1', 10), building('way/1@2', 60), building('way/9', 140)], streets, ways: [], water: [], decks: { groups: [] }, hidden: new Set(hidden) });

  it('gives every building to exactly one chunk', () => {
    const b = make();
    expect([...b.byChunk].map(([k, v]) => [k, v.length])).toEqual([['0_0', 2], ['1_0', 1]]);
  });
  it('leaves out every height part of a building replaced by a landmark', () => {
    expect([...make(['way/1']).byChunk.keys()]).toEqual(['1_0']);
  });
  it('drapes streets on the terrain without sinking below it', () => {
    const g = make().streets('0_0', 'near')!;
    let n = 0;
    for (let i = 0; i < g.position.length; i += 3) { const d = g.position[i + 1]! - field.sample(g.position[i]!, g.position[i + 2]!); expect(d).toBeGreaterThan(-0.001); expect(d).toBeLessThan(0.3); n++; }
    expect(n).toBeGreaterThan(20);
  });
  it('provides collision for walls and streets', () => {
    const c = make().collider('0_0')!;
    expect(c.index.length % 3).toBe(0);
    expect(Math.max(...c.index)).toBeLessThan(c.position.length / 3);
  });
});

describe('terrain chunks', () => {
  it('match the height samples and meet at shared edges', () => {
    const f = slope(), a = terrainChunk(f, 0, 0, 16, 1).getAttribute('position'), b = terrainChunk(f, 16, 0, 16, 1).getAttribute('position');
    const edge = (p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): string[] => Array.from({ length: p.count }, (_, i) => i).filter((i) => p.getX(i) === 128).map((i) => `${p.getZ(i)}:${p.getY(i)}`);
    expect(edge(a)).toEqual(edge(b));
    for (let i = 0; i < a.count; i++) expect(a.getY(i)).toBeCloseTo(f.sample(a.getX(i), a.getZ(i)), 4);
  });
});

describe('quays', () => {
  const water: WaterRecord[] = [{ id: 'w', k: 'river', y: 1, p: [[60, 60, 180, 60, 180, 120, 60, 120]] } as unknown as WaterRecord];
  it('walls the bank from the river bed to street level, and rails it', () => {
    const buf = new CompactBuffer(), f = slope();
    buildQuays(buf, water, f, new Gates([]));
    const g = buf.pack()!;
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < g.position.length; i += 3) { lo = Math.min(lo, g.position[i]!); hi = Math.max(hi, g.position[i]!); }
    expect(lo).toBeLessThan(1);
    expect(hi).toBeGreaterThan(f.sample(180, 120) + 1);
  });
  it('leaves a gap only for decks at street level', () => {
    const deck = [way({ b: true, y: [5, 5], p: [0, 0, 100, 0] } as Partial<WayRecord>)];
    expect(new Gates(deck).open(50, 5.5, 3)).toBe(true);
    expect(new Gates(deck).open(50, 30, 3)).toBe(false);
    expect(new Gates(deck).open(50, 5, 40)).toBe(false);
  });
});

describe('street names', () => {
  const names = new StreetNames([way({ n: 'Grey Street' }), way({ n: 'Tyne Bridge', b: true, y: [30, 30], p: [0, 5, 100, 5] } as Partial<WayRecord>)]);
  it('ignores a bridge passing overhead', () => {
    expect(names.nearest(50, 4, 5)).toBe('Grey Street');
    expect(names.nearest(50, 30, 6)).toBe('Tyne Bridge');
    expect(names.nearest(50, 4, 500)).toBeNull();
  });
});

describe('movement', () => {
  const k = (s: string) => ({ forward: s.includes('w'), back: s.includes('s'), left: s.includes('a'), right: s.includes('d') });
  it('moves relative to the camera at equal speed in every direction', () => {
    const near = (a: [number, number], b: [number, number]): void => { expect(a[0]).toBeCloseTo(b[0]); expect(a[1]).toBeCloseTo(b[1]); };
    near(moveDirection(k('w'), 0), [0, -1]);
    near(moveDirection(k('d'), 0), [1, 0]);
    near(moveDirection(k('w'), Math.PI / 2), [-1, 0]);
    expect(Math.hypot(...moveDirection(k('wd'), 0.7))).toBeCloseTo(1);
    expect(moveDirection(k('ws'), 1)).toEqual([0, 0]);
  });
  it('smooths independently of frame rate and turns the short way', () => {
    let a = 0;
    for (let i = 0; i < 4; i++) a = damp(a, 10, 8, 1 / 120);
    expect(a).toBeCloseTo(damp(0, 10, 8, 1 / 30), 6);
    expect(dampAngle(3, -3, 1000, 1)).toBeCloseTo(2 * Math.PI - 3);
    expect([0, Math.PI / 2, Math.PI, -Math.PI / 2].map(compass)).toEqual(['N', 'W', 'S', 'E']);
  });
});

describe('landmark models', () => {
  const dir = new URL('../../public/assets/blender/', import.meta.url);
  const index = JSON.parse(new TextDecoder().decode(readFileSync(new URL('landmarks.json', dir)))) as { models: { name: string; file: string; x: number; z: number }[]; library: { file: string; triangles: number; transform_problems: string[]; degenerate_faces: number; version: string }[] };
  const gltf = (file: string) => { const b = readFileSync(new URL(file, dir)); const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + v.getUint32(12, true)))) as { materials: { name: string }[]; meshes: { name: string }[]; nodes: { name: string }[]; animations?: { name: string }[] }; };

  it('covers the twelve landmarks with clean, versioned exports', () => {
    expect(index.models.map((m) => m.name)).toEqual(['greys_monument', 'theatre_royal', 'central_station', 'civic_centre', 'baltic', 'millennium_bridge', 'glasshouse', 'tyne_bridge', 'swing_bridge', 'high_level_bridge', 'cathedral', 'castle_keep']);
    for (const a of index.library) { expect(a.transform_problems).toEqual([]); expect(a.degenerate_faces).toBe(0); expect(a.version).toMatch(/^\d+\.\d+\.\d+$/); expect(a.triangles).toBeLessThan(50000); }
  });
  it('uses only material names the game can map to a texture layer', () => {
    for (const m of index.models) for (const mat of gltf(m.file).materials) expect(parseMaterialName(mat.name), `${m.file}: ${mat.name}`).not.toBeNull();
    expect(parseMaterialName('Marble_ffffff')).toBeNull();
    expect(parseMaterialName('Ashlar_c4a677')).toEqual({ layer: Layer.Ashlar, rgb: [0xc4, 0xa6, 0x77] });
  });
  it('has a model for every kind of street furniture, and the three character clips', () => {
    const nodes = gltf('props.glb').nodes.map((n) => n.name);
    for (const kind of ['lamp', 'signal', 'beacon', 'bench', 'bin', 'bollard', 'busstop', 'shelter', ...TREES.flatMap((t) => [t.model, t.model.replace('tree', 'treemid')]), 'tree_far', 'shrub', 'planter', 'mooring', 'car']) expect(nodes).toContain(kind);
    expect(gltf('character.glb').animations?.map((a) => a.name).sort()).toEqual(['idle', 'run', 'walk']);
  });
  it('places geometry by heading in the map frame', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2).translate(10, 1, 0), new THREE.MeshBasicMaterial({ name: 'Trim_ffffff' }));
    const g = packLandmark(mesh, { x: 100, y: 5, z: 200, heading: Math.PI / 2 })!; // +x of the model points south (+z)
    let x = 0, z = 0;
    for (let i = 0; i < g.position.length; i += 3) { x += g.position[i]!; z += g.position[i + 2]!; }
    expect(x / (g.position.length / 3)).toBeCloseTo(100);
    expect(z / (g.position.length / 3)).toBeCloseTo(210);
  });
});
