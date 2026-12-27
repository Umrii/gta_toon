import * as THREE from 'three';
import type { Heightfield } from './Heightfield';
import { drapeFaces } from './stream/drape';
import type { ShoreChunk, ShoreFile } from './types';

/** Grid cells per drawn cell far away. Where streets are draped, the full grid is drawn. */
const COARSE = 4;
const IDENTITY = new THREE.Matrix4();

/**
 * Terrain chunk geometry. Coarse levels carry skirts so level changes never open cracks. Where water crosses the chunk,
 * `shore` replaces whole cells by land polygons cut along the exact bank, for drawing and for collision alike.
 */
export function terrainChunk(field: Heightfield, i0: number, j0: number, cells: number, step: number, shore?: ShoreChunk): THREE.BufferGeometry {
  const { nx, nz, spacing, x0, z0 } = field.meta, skip = new Set(shore?.skip);
  if (shore && step !== 1) throw new Error('Shoreline chunks need full detail');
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
    if (skip.has(j * cells + i)) continue;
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
  for (const rings of shore?.land ?? []) drapeFaces(field, rings, x0 + i0 * spacing, z0 + j0 * spacing, ({ points, y, normal, up }) => {
    const base = pos.length / 3;
    for (const p of points) { pos.push(p[0], y(p), p[1]); nrm.push(...normal); uv.push((p[0] - x0) / field.width, 1 - (p[1] - z0) / field.depth); }
    for (let k = 1; k + 1 < points.length; k++) idx.push(base, base + (up ? k : k + 1), base + (up ? k + 1 : k));
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Smaller vertices: packed normals and texture coordinates. Positions keep full floats. */
function compact(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.getAttribute('normal'), t = g.getAttribute('uv'), nrm = new Int8Array(n.count * 4), uv = new Uint16Array(t.count * 2);
  for (let i = 0; i < n.count; i++) {
    nrm.set([Math.round(n.getX(i) * 127), Math.round(n.getY(i) * 127), Math.round(n.getZ(i) * 127), 0], i * 4);
    uv.set([Math.round(Math.min(1, Math.max(0, t.getX(i))) * 65535), Math.round(Math.min(1, Math.max(0, t.getY(i))) * 65535)], i * 2);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  return g;
}

/** Full-detail chunks that memory is set aside for at first; more is added when a view needs it. */
const DETAIL_SLOTS = 40;

/**
 * Whole-map terrain in one draw call, with per-chunk culling. Every chunk has a coarse form (shoreline chunks: their exact
 * one). Full detail is built when a chunk near the viewer asks for it, in slots that are used again when it leaves.
 */
export class Terrain {
  readonly mesh: THREE.BatchedMesh;
  private readonly coarse = new Map<string, number>();
  private readonly detail = new Map<string, { readonly geometry: number; readonly instance: number }>();
  private readonly free: { readonly geometry: number; readonly instance: number }[] = [];
  private readonly cells: number;
  private readonly slot: { readonly vertices: number; readonly indices: number };

  constructor(private readonly field: Heightfield, chunkMetres: number, material: THREE.Material, shore: ShoreFile) {
    const { nx, nz, spacing } = field.meta, cells = this.cells = Math.round(chunkMetres / spacing), all: [string, THREE.BufferGeometry, boolean][] = [];
    for (let i = 0; i < nx - 1; i += cells) for (let j = 0; j < nz - 1; j += cells) {
      const key = `${i / cells}_${j / cells}`, bank = shore.chunks[key];
      all.push([key, compact(terrainChunk(field, i, j, cells, bank ? 1 : COARSE, bank)), !bank]);
    }
    let v = 0, x = 0;
    for (const [, g] of all) if (g.index!.count) { v += g.getAttribute('position').count; x += g.index!.count; }
    this.slot = { vertices: (cells + 1) ** 2, indices: cells * cells * 6 };
    this.mesh = new THREE.BatchedMesh(all.length + DETAIL_SLOTS, v + DETAIL_SLOTS * this.slot.vertices, x + DETAIL_SLOTS * this.slot.indices, material);
    this.mesh.name = 'terrain';
    this.mesh.sortObjects = false;
    this.mesh.receiveShadow = true;
    for (const [key, g, refinable] of all) {
      if (!g.index!.count) continue; // open water
      const id = this.mesh.addInstance(this.mesh.addGeometry(g));
      this.mesh.setMatrixAt(id, IDENTITY);
      if (refinable) this.coarse.set(key, id);
      g.dispose();
    }
    this.mesh.computeBoundingSphere();
    this.mesh.computeBoundingBox();
  }

  /** Full detail under chunks that show draped streets. */
  setDetailed(key: string, detailed: boolean): void {
    const coarse = this.coarse.get(key), had = this.detail.get(key);
    if (coarse === undefined || detailed === !!had) return;
    this.mesh.setVisibleAt(coarse, !detailed);
    if (had) {
      this.mesh.setVisibleAt(had.instance, false);
      this.detail.delete(key);
      this.free.push(had);
      return;
    }
    const [i, j] = key.split('_').map(Number) as [number, number], g = compact(terrainChunk(this.field, i * this.cells, j * this.cells, this.cells, 1));
    let slot = this.free.pop();
    if (slot) this.mesh.setGeometryAt(slot.geometry, g);
    else {
      if (this.mesh.unusedVertexCount < this.slot.vertices || this.mesh.unusedIndexCount < this.slot.indices) this.grow();
      const geometry = this.mesh.addGeometry(g, this.slot.vertices, this.slot.indices);
      slot = { geometry, instance: this.mesh.addInstance(geometry) };
      this.mesh.setMatrixAt(slot.instance, IDENTITY);
    }
    g.dispose();
    this.mesh.setVisibleAt(slot.instance, true);
    this.detail.set(key, slot);
  }

  private grow(): void {
    const { position } = this.mesh.geometry.attributes, more = DETAIL_SLOTS / 2;
    this.mesh.setInstanceCount(this.mesh.maxInstanceCount + more);
    this.mesh.setGeometrySize(position!.count + more * this.slot.vertices, this.mesh.geometry.index!.count + more * this.slot.indices);
  }
}
