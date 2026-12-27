import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Regression checks on the Blender-exported GLB (tools/blender). Parses the GLB container directly
 * so the test runs in Node without WebGL. Regenerate the asset with `npm run assets:blender`.
 */
interface Accessor { count: number; min?: number[]; max?: number[] }
interface Primitive { attributes: Record<string, number>; indices?: number; material?: number }
interface Gltf {
  asset: { generator?: string };
  meshes: { primitives: Primitive[] }[];
  nodes: { name?: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[]; extras?: Record<string, unknown> }[];
  materials: { name: string; pbrMetallicRoughness?: { baseColorTexture?: unknown; metallicRoughnessTexture?: unknown }; normalTexture?: unknown }[];
  images: { mimeType?: string }[];
  accessors: Accessor[];
}

function readGlb(url: URL): { json: Gltf; bytes: number } {
  const buf = readFileSync(url);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67); // 'glTF'
  expect(view.getUint32(4, true)).toBe(2);
  const jsonLength = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a); // 'JSON'
  const text = new TextDecoder().decode(buf.subarray(20, 20 + jsonLength));
  return { json: JSON.parse(text) as Gltf, bytes: buf.byteLength };
}

describe('Blender asset: grainger_town_building.glb', () => {
  const { json, bytes } = readGlb(new URL('../../public/assets/blender/grainger_town_building.glb', import.meta.url));
  const primitives = json.meshes.flatMap((m) => m.primitives);

  it('keeps draw calls, triangles and file size within the proof-of-concept budget', () => {
    expect(primitives.length).toBeLessThanOrEqual(12); // one primitive per material
    const triangles = primitives.reduce((s, p) => s + (json.accessors[p.indices ?? -1]?.count ?? 0) / 3, 0);
    expect(triangles).toBeGreaterThan(8000); // detailed, not a box
    expect(triangles).toBeLessThan(60000);
    expect(bytes).toBeLessThan(4 * 1024 * 1024);
  });

  it('is authored in metres with the documented origin and orientation (front faces +Z)', () => {
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const p of primitives) {
      const a = json.accessors[p.attributes['POSITION']!]!;
      min = min.map((v, i) => Math.min(v, a.min![i]!));
      max = max.map((v, i) => Math.max(v, a.max![i]!));
    }
    // 16 m frontage plus cornice returns; walls 1 m below pavement; chimney pots ~24.3 m.
    expect(max[0]! - min[0]!).toBeCloseTo(17.32, 1);
    expect(min[1]).toBeCloseTo(-1, 2);
    expect(max[1]).toBeGreaterThan(23);
    expect(max[1]).toBeLessThan(26);
    // Front façade at z = 0 (cornice projects ~0.66 m forward); building extends ~14 m toward -Z.
    expect(max[2]).toBeGreaterThan(0.5);
    expect(max[2]).toBeLessThan(0.8);
    expect(min[2]).toBeLessThan(-14);
    // Transforms applied: mesh nodes carry no rotation or scale.
    for (const n of json.nodes) {
      expect(n.rotation ?? [0, 0, 0, 1]).toEqual([0, 0, 0, 1]);
      expect(n.scale ?? [1, 1, 1]).toEqual([1, 1, 1]);
    }
  });

  it('exports PBR materials with textures and normals', () => {
    expect(json.materials.length).toBe(9);
    const textured = json.materials.filter((m) => m.pbrMetallicRoughness?.baseColorTexture);
    expect(textured.map((m) => m.name).sort()).toEqual([
      'grainger_town_building_ashlar', 'grainger_town_building_brick', 'grainger_town_building_dressed', 'grainger_town_building_slate',
    ]);
    for (const m of textured) {
      expect(m.normalTexture).toBeDefined();
      expect(m.pbrMetallicRoughness?.metallicRoughnessTexture).toBeDefined();
    }
    expect(json.images.every((i) => i.mimeType === 'image/jpeg')).toBe(true);
    for (const p of primitives) {
      expect(p.attributes['NORMAL']).toBeDefined();
      expect(p.attributes['TEXCOORD_0']).toBeDefined();
    }
  });

  it('carries pipeline metadata for provenance', () => {
    const root = json.nodes.find((n) => n.extras?.['tyne_asset']);
    expect(root?.extras).toMatchObject({ tyne_asset: 'grainger_town_building', units: 'metres', front_axis_gltf: '+Z' });
  });
});
