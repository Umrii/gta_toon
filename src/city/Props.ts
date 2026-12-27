import * as THREE from 'three';
import type { Heightfield } from './Heightfield';
import { hash01 } from './buildings/facadeLayout';
import { createLeafTexture } from './leafTexture';
import { KERB_M } from './stream/drape';
import type { PropKind, PropRecord } from './types';

/** How far each kind is drawn, and whether it stands on the road rather than the pavement. */
const RULES: Record<PropKind, { readonly range: number; readonly road?: true; readonly shadow?: true }> = {
  lamp: { range: 260, shadow: true }, signal: { range: 190, shadow: true }, beacon: { range: 160 }, bench: { range: 90 }, bin: { range: 90 }, bollard: { range: 90 },
  busstop: { range: 130 }, shelter: { range: 190, shadow: true }, tree: { range: 210, shadow: true }, shrub: { range: 110, shadow: true }, planter: { range: 130, shadow: true }, mooring: { range: 110 }, car: { range: 210, road: true, shadow: true },
};
const CAR_PAINT = [0xc9ccd0, 0x2b2e33, 0x7d868e, 0xf2f2ef, 0x27466e, 0x8c1f22, 0x4b5320, 0x1c1d1f, 0xa7b0b7, 0x5a6f86];
const FAR_TREES = 1500, TREE_MODELS = ['tree', 'tree_b', 'tree_c'] as const;
interface Placed { readonly r: PropRecord; readonly y: number }
/** Half extents of simple collision boxes, metres: along the heading, up, across. */
const SOLID: Partial<Record<PropKind, readonly [number, number, number]>> = {
  lamp: [0.09, 2, 0.09], signal: [0.09, 1.7, 0.09], beacon: [0.08, 1.4, 0.08], tree: [0.22, 1.5, 0.22], bin: [0.25, 0.5, 0.25], bench: [0.25, 0.4, 0.85], bollard: [0.09, 0.5, 0.09],
  planter: [0.8, 0.5, 0.8], mooring: [0.25, 0.38, 0.25], busstop: [0.06, 1.3, 0.06], car: [2.1, 0.7, 0.9],
};
export interface Obstacle { readonly x: number; readonly y: number; readonly z: number; readonly r: number; readonly half: readonly [number, number, number] }

/** Point leaf-card normals out from the crown's middle, so a tree is lit as one rounded mass. */
function roundNormals(g: THREE.BufferGeometry, y: number): void {
  const p = g.getAttribute('position'), n = new THREE.Vector3(), out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) n.set(p.getX(i), (p.getY(i) - y) * 1.1 + 0.6, p.getZ(i)).normalize().toArray(out, i * 3);
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

/**
 * Street furniture drawn with one instanced mesh per kind, refilled with the nearest objects as the
 * viewer moves. Models come from the Blender prop library, each a single vertex-coloured mesh.
 */
export class Props {
  readonly group = new THREE.Group();
  /** Meshes too small to matter in the river's mirror image. */
  readonly small: THREE.Object3D[] = [];
  private readonly meshes = new Map<string, THREE.InstancedMesh>();
  /** Leaf cards drawn with the same placements as a trunk or planter. */
  private readonly foliage = new Map<string, THREE.InstancedMesh>();
  /** Records by model: trees are spread over several shapes, everything else has one. */
  private readonly byModel = new Map<string, { kind: PropKind; list: Placed[] }>();
  private readonly at = new THREE.Vector2(Infinity, Infinity);
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
  private readonly leaves = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, alphaTest: 0.38, side: THREE.DoubleSide, map: createLeafTexture() });

  constructor(records: readonly PropRecord[], library: THREE.Object3D, field: Heightfield, private readonly range: number) {
    this.group.name = 'props';
    for (const r of records) {
      const model = r.k === 'tree' ? TREE_MODELS[Math.floor(hash01(`${r.x}:${r.z}`) * TREE_MODELS.length)]! : r.k;
      let m = this.byModel.get(model);
      if (!m) this.byModel.set(model, m = { kind: r.k, list: [] });
      m.list.push({ r, y: field.sample(r.x, r.z) + (RULES[r.k].road ? 0.03 : 0.03 + (r.s === 'inferred' && (r.k === 'tree' || r.k === 'shrub') ? 0 : KERB_M)) });
    }
    const model = (name: string): THREE.BufferGeometry | null => {
      const src = library.getObjectByName(name) as THREE.Mesh | undefined;
      if (!src?.isMesh) { console.warn(`[TYNE CITY] prop model "${name}" missing`); return null; }
      return src.geometry;
    };
    const trees = [...this.byModel.values()].reduce((n, m) => n + (m.kind === 'tree' ? m.list.length : 0), 0);
    for (const [name, { kind, list }] of [...this.byModel, ['tree_far', { kind: 'tree', list: { length: trees } }]] as [string, { kind: PropKind; list: { length: number } }][]) {
      const g = model(name), far = name === 'tree_far', leafy = kind === 'shrub';
      if (!g) continue;
      if (leafy) roundNormals(g, 0);
      const m = new THREE.InstancedMesh(g, leafy ? this.leaves : this.material, Math.max(1, Math.min(list.length, far ? 3000 : 900)));
      m.name = `prop:${name}`;
      m.count = 0;
      m.castShadow = !far && RULES[kind].shadow === true;
      m.receiveShadow = !far;
      if (kind === 'car') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count * 3).fill(1), 3);
      if (!far && kind !== 'tree') this.small.push(m);
      this.meshes.set(name, m);
      this.group.add(m);
      const crown = name.startsWith('tree') && !far ? model(name.replace('tree', 'leaf')) : kind === 'planter' ? model('shrub')?.clone().scale(1.05, 1.1, 1.05).translate(0, 0.72, 0) : null;
      if (!crown) continue;
      crown.computeBoundingBox();
      roundNormals(crown, crown.boundingBox!.min.y * 0.6 + crown.boundingBox!.max.y * 0.4);
      const f = new THREE.InstancedMesh(crown, this.leaves, m.instanceMatrix.count);
      f.instanceMatrix = m.instanceMatrix;
      f.name = `${m.name}:leaves`;
      f.count = 0;
      f.castShadow = f.receiveShadow = true;
      this.foliage.set(name, f);
      this.group.add(f);
    }
  }

  /** Refill after the viewer has moved a few metres. Returns true when instances changed. */
  update(x: number, z: number, height: number): boolean {
    if (Math.hypot(x - this.at.x, z - this.at.y) < 14) return false;
    this.at.set(x, z);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    const near = Math.max(0, 1 - height / 400), far = this.meshes.get('tree_far');
    let f = 0;
    for (const [name, { kind, list }] of this.byModel) {
      const mesh = this.meshes.get(name), range = RULES[kind].range * this.range * near;
      let n = 0;
      for (const { r, y } of list) {
        const d = Math.hypot(r.x - x, r.z - z), distant = d >= range;
        const target = !distant ? mesh : kind === 'tree' && d < FAR_TREES ? far : undefined, i = distant ? f : n;
        if (!target || i >= target.instanceMatrix.count) continue;
        const k = kind === 'tree' || kind === 'shrub' ? r.v ?? 1 : 1;
        target.setMatrixAt(i, m.compose(p.set(r.x, y, r.z), q.setFromAxisAngle(up, -r.r), s.set(k, k, k)));
        if (kind === 'car') target.setColorAt(i, c.setHex(CAR_PAINT[(r.v ?? 0) % CAR_PAINT.length]!));
        if (distant) f++; else n++;
      }
      this.show(mesh, n);
      this.show(this.foliage.get(name), n);
    }
    this.show(far, f);
    return true;
  }

  private show(mesh: THREE.InstancedMesh | undefined, count: number): void {
    if (!mesh) return;
    mesh.count = count;
    mesh.visible = count > 0; // empty kinds cost no draw call
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }

  /** Simple collision boxes near a point. */
  obstacles(x: number, z: number, radius: number): Obstacle[] {
    const out: Obstacle[] = [];
    for (const { kind, list } of this.byModel.values()) {
      const half = SOLID[kind];
      if (half) for (const { r, y } of list) if (Math.abs(r.x - x) < radius && Math.abs(r.z - z) < radius) out.push({ x: r.x, y: y + half[1], z: r.z, r: r.r, half });
    }
    return out;
  }

  dispose(): void {
    for (const m of [...this.meshes.values(), ...this.foliage.values()]) { m.dispose(); m.geometry.dispose(); }
    this.leaves.map?.dispose();
    this.leaves.dispose();
    this.material.dispose();
  }
}
