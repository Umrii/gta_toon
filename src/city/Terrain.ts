import * as THREE from 'three';
import type { Heightfield } from './Heightfield';

/** Grid steps per terrain cell for each level: full where streets are draped, coarser far away. */
const STEPS = [1, 4] as const;

/** Terrain chunk geometry. Coarse levels carry skirts so level changes never open cracks. */
export function terrainChunk(field: Heightfield, i0: number, j0: number, cells: number, step: number): THREE.BufferGeometry {
  const { nx, nz, spacing, x0, z0 } = field.meta;
  const cols = Math.min(cells, nx - 1 - i0), rows = Math.min(cells, nz - 1 - j0);
  const xs: number[] = [], zs: number[] = [];
  for (let i = 0; i < cols; i += step) xs.push(i0 + i);
  xs.push(i0 + cols);
  for (let j = 0; j < rows; j += step) zs.push(j0 + j);
  zs.push(j0 + rows);
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const push = (i: number, j: number, drop: number): void => {
    pos.push(x0 + i * spacing, field.at(i, j) - drop, z0 + j * spacing);
    const nxv = field.at(i - 1, j) - field.at(i + 1, j), nzv = field.at(i, j - 1) - field.at(i, j + 1), l = Math.hypot(nxv, 2 * spacing, nzv);
    nrm.push(nxv / l, (2 * spacing) / l, nzv / l);
    uv.push(i / (nx - 1), 1 - j / (nz - 1));
  };
  for (const j of zs) for (const i of xs) push(i, j, 0);
  const w = xs.length, h = zs.length;
  for (let j = 0; j + 1 < h; j++) for (let i = 0; i + 1 < w; i++) {
    const a = j * w + i; // same diagonal as Heightfield.sample
    idx.push(a, a + w, a + w + 1, a, a + w + 1, a + 1);
  }
  if (step > 1) {
    const border: [number, number][] = [];
    for (let i = 0; i < w; i++) border.push([i, 0]);
    for (let j = 1; j < h; j++) border.push([w - 1, j]);
    for (let i = w - 2; i >= 0; i--) border.push([i, h - 1]);
    for (let j = h - 2; j > 0; j--) border.push([0, j]);
    const base = pos.length / 3;
    for (const [i, j] of border) push(xs[i]!, zs[j]!, 6);
    border.forEach(([i, j], k) => {
      const m = (k + 1) % border.length, [i2, j2] = border[m]!, a = j * w + i, b = j2 * w + i2;
      idx.push(a, b, base + k, b, base + m, base + k);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Whole-map terrain in one draw call, with per-chunk culling and two detail levels. */
export class Terrain {
  readonly mesh: THREE.BatchedMesh;
  private readonly ids = new Map<string, readonly number[]>();

  constructor(field: Heightfield, chunkMetres: number, material: THREE.Material) {
    const { nx, nz, spacing } = field.meta, cells = Math.round(chunkMetres / spacing), all: [string, THREE.BufferGeometry[]][] = [];
    for (let i = 0; i < nx - 1; i += cells) for (let j = 0; j < nz - 1; j += cells) all.push([`${i / cells}_${j / cells}`, STEPS.map((s) => terrainChunk(field, i, j, cells, s))]);
    let v = 0, x = 0;
    for (const [, gs] of all) for (const g of gs) { v += g.getAttribute('position').count; x += g.index!.count; }
    this.mesh = new THREE.BatchedMesh(all.length * STEPS.length, v, x, material);
    this.mesh.name = 'terrain';
    this.mesh.sortObjects = false;
    this.mesh.receiveShadow = true;
    const identity = new THREE.Matrix4();
    for (const [key, gs] of all) this.ids.set(key, gs.map((g, l) => { const id = this.mesh.addInstance(this.mesh.addGeometry(g)); this.mesh.setMatrixAt(id, identity); this.mesh.setVisibleAt(id, l === 1); g.dispose(); return id; }));
    this.mesh.computeBoundingSphere();
    this.mesh.computeBoundingBox();
  }

  /** Full detail under chunks that show draped streets. */
  setDetailed(key: string, detailed: boolean): void {
    const id = this.ids.get(key);
    if (id) { this.mesh.setVisibleAt(id[0]!, detailed); this.mesh.setVisibleAt(id[1]!, !detailed); }
  }
}
