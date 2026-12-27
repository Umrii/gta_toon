import * as THREE from 'three';
import { toBufferGeometry } from '../render/CityMaterial';
import type { ProfileId } from '../types';
import { chunkDistance, levelFor, type LodDistances } from './lod';
import type { StreamLevel, TriangleSoup, WorkerReply, WorkerRequest } from './protocol';

type Base = Extract<WorkerReply, { type: 'base' }>;

interface Built { readonly meshes: THREE.Mesh[]; readonly triangles: number; used: number }
interface Chunk {
  readonly key: string;
  readonly ox: number;
  readonly oz: number;
  readonly buildings: number;
  shown: StreamLevel | 'far';
  want: StreamLevel | 'far';
  farId: number;
  readonly built: Partial<Record<StreamLevel, Built>>;
}
interface Slot { readonly worker: Worker; job: string | null }

export interface StreamerOptions {
  readonly baseUrl: string;
  readonly origin: readonly [number, number];
  readonly columns: number;
  readonly rows: number;
  readonly size: number;
  readonly hidden: readonly string[];
  readonly gates: readonly (readonly number[])[];
  readonly material: THREE.Material;
  readonly streetMaterial: THREE.Material;
  readonly lod: LodDistances;
  readonly workers: number;
  /** Detailed chunks kept after they go out of use, so turning back does not rebuild them. */
  readonly cache: number;
  readonly profileOverride?: ProfileId;
}

export interface StreamStats { near: number; mid: number; far: number; pending: number; built: number; lastBuildMs: number; buildingsNear: number; buildingsMid: number; buildingsFar: number }

/**
 * Keeps detailed chunks loaded around the viewer. Workers build geometry; this class only uploads it.
 * A chunk shows its old level until the new one is ready, so the city never has holes.
 */
export class CityStreamer {
  readonly group = new THREE.Group();
  readonly chunks = new Map<string, Chunk>();
  readonly stats: StreamStats = { near: 0, mid: 0, far: 0, pending: 0, built: 0, lastBuildMs: 0, buildingsNear: 0, buildingsMid: 0, buildingsFar: 0 };
  /** Called when visible geometry changed (shadows must be refreshed). */
  onChange: () => void = () => undefined;
  lod: LodDistances;
  /** Bridge decks and parapets for collision. */
  bridgeSoup: TriangleSoup | null = null;
  private readonly slots: Slot[] = [];
  private far: THREE.BatchedMesh | null = null;
  private readonly ready: Extract<WorkerReply, { type: 'chunk' }>[] = [];
  private readonly colliders = new Map<string, { resolve(s: TriangleSoup | null): void }>();
  private readonly colliderQueue: string[] = [];
  private clock = 0;
  private visible = true;
  private failed: string | null = null;

  private constructor(private readonly o: StreamerOptions) {
    this.lod = o.lod;
    this.group.name = 'city';
  }

  static async create(o: StreamerOptions, onProgress: (label: string) => void): Promise<CityStreamer> {
    const s = new CityStreamer(o);
    onProgress('map data');
    await Promise.all(Array.from({ length: o.workers }, () => new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), { type: 'module' });
      const slot: Slot = { worker, job: null };
      s.slots.push(slot);
      worker.onmessage = (e: MessageEvent<WorkerReply>) => {
        if (e.data.type === 'ready') { worker.onmessage = (m: MessageEvent<WorkerReply>) => s.receive(slot, m.data); resolve(); } else reject(new Error(e.data.type === 'error' ? e.data.message : 'Unexpected worker reply'));
      };
      worker.onerror = (e) => reject(new Error(e.message));
      s.post(slot, { type: 'init', baseUrl: new URL(o.baseUrl, location.href).href, hidden: o.hidden, gates: o.gates, ...(o.profileOverride ? { profileOverride: o.profileOverride } : {}) });
    })));
    onProgress('city volumes');
    const parts = await Promise.all(s.slots.map((slot, part) => new Promise<Base>((resolve, reject) => {
      const next = slot.worker.onmessage;
      slot.worker.onmessage = (e: MessageEvent<WorkerReply>) => {
        slot.worker.onmessage = next;
        if (e.data.type !== 'base') { reject(new Error(e.data.type === 'error' ? e.data.message : 'Unexpected worker reply')); return; }
        resolve(e.data);
      };
      s.post(slot, { type: 'base', part, of: s.slots.length });
    })));
    s.addBase({ type: 'base', far: parts.flatMap((p) => p.far), bridges: parts[0]!.bridges });
    return s;
  }

  private post(slot: Slot, m: WorkerRequest): void { slot.worker.postMessage(m); }

  private addBase(base: Base): void {
    const { origin: [x0, z0], size, columns, rows } = this.o;
    let verts = 0, idx = 0;
    for (const f of base.far) { verts += f.geometry.position.length / 3; idx += f.geometry.index.length; }
    const far = new THREE.BatchedMesh(base.far.length, verts, idx, this.o.material);
    far.name = 'city:far';
    far.sortObjects = false;
    far.receiveShadow = true;
    const ids = new Map<string, { id: number; buildings: number }>();
    for (const f of base.far) {
      const g = toBufferGeometry(f.geometry), id = far.addInstance(far.addGeometry(g));
      far.setMatrixAt(id, new THREE.Matrix4());
      ids.set(f.key, { id, buildings: f.buildings });
      g.dispose();
    }
    far.computeBoundingSphere();
    far.computeBoundingBox();
    this.far = far;
    this.group.add(far);
    if (base.bridges) {
      this.bridgeSoup = { position: base.bridges.position, index: base.bridges.index };
      const m = new THREE.Mesh(toBufferGeometry(base.bridges), this.o.material);
      m.name = 'city:bridges'; m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    }
    for (let cx = 0; cx < columns; cx++) for (let cz = 0; cz < rows; cz++) {
      const key = `${cx}_${cz}`, f = ids.get(key);
      this.chunks.set(key, { key, ox: x0 + cx * size, oz: z0 + cz * size, buildings: f?.buildings ?? 0, shown: 'far', want: 'far', farId: f?.id ?? -1, built: {} });
    }
  }

  private receive(slot: Slot, m: WorkerReply): void {
    slot.job = null;
    if (m.type === 'chunk') this.ready.push(m);
    else if (m.type === 'collider') { this.colliders.get(m.key)?.resolve(m.soup); this.colliders.delete(m.key); } else if (m.type === 'error') { this.failed = m.message; console.error(`[TYNE CITY] chunk worker: ${m.message}`); }
    this.dispatch();
  }

  /** Simplified collision geometry for one chunk; jumps the queue because the player waits for it. */
  collider(key: string): Promise<TriangleSoup | null> {
    return new Promise((resolve) => { this.colliders.set(key, { resolve }); this.colliderQueue.push(key); this.dispatch(); });
  }

  private viewer = { x: 0, z: 0, h: 0 };

  /** Choose levels around the viewer, upload at most `uploads` finished chunks, and start new jobs. */
  update(x: number, z: number, heightAboveGround: number, uploads = 1): void {
    this.clock++;
    this.viewer = { x, z, h: heightAboveGround };
    for (const c of this.chunks.values()) c.want = levelFor(this.distance(c), c.want, this.lod);
    for (let i = 0; i < uploads && this.ready.length; i++) this.upload(this.ready.shift()!);
    let changed = false;
    for (const c of this.chunks.values()) changed = this.show(c) || changed;
    if (changed) { this.evict(); this.onChange(); }
    this.dispatch();
    this.count();
  }

  private distance(c: Chunk): number { return chunkDistance(this.viewer.x, this.viewer.z, this.viewer.h, c.ox, c.oz, this.o.size); }

  /** Show the wanted level if built, else the closest built level, else the far volume. */
  private show(c: Chunk): boolean {
    const pickLevel: StreamLevel | 'far' = c.want === 'far' ? 'far' : c.built[c.want] ? c.want : c.want === 'near' && c.built.mid ? 'mid' : c.shown !== 'far' && c.built[c.shown] ? c.shown : 'far';
    const b = pickLevel === 'far' ? undefined : c.built[pickLevel];
    if (b) b.used = this.clock;
    if (pickLevel === c.shown) return false;
    for (const l of ['near', 'mid'] as const) for (const m of c.built[l]?.meshes ?? []) m.visible = this.visible && l === pickLevel;
    if (c.farId >= 0) this.far?.setVisibleAt(c.farId, pickLevel === 'far');
    c.shown = pickLevel;
    return true;
  }

  private upload(m: Extract<WorkerReply, { type: 'chunk' }>): void {
    const c = this.chunks.get(m.key);
    if (!c || c.built[m.level]) return;
    const meshes: THREE.Mesh[] = [];
    let triangles = 0;
    for (const [g, street] of [[m.buildings, false], [m.streets, true]] as const) {
      if (!g) continue;
      const mesh = new THREE.Mesh(toBufferGeometry(g), street ? this.o.streetMaterial : this.o.material);
      mesh.name = `city:${street ? 'streets' : 'buildings'}:${m.level}:${m.key}`;
      mesh.castShadow = !street;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      meshes.push(mesh);
      triangles += g.index.length / 3;
    }
    c.built[m.level] = { meshes, triangles, used: this.clock };
    this.stats.built++;
    this.stats.lastBuildMs = Math.round(m.ms);
  }

  private inFlight(key: string, level: StreamLevel): boolean {
    const job = `${key}:${level}`;
    return this.slots.some((s) => s.job === job) || this.ready.some((r) => r.key === key && r.level === level);
  }

  private dispatch(): void {
    for (const slot of this.slots) {
      if (slot.job) continue;
      const collider = this.colliderQueue.shift();
      if (collider !== undefined) { slot.job = `${collider}:collider`; this.post(slot, { type: 'collider', key: collider }); continue; }
      let best: Chunk | null = null, score = Infinity, level: StreamLevel = 'mid';
      for (const c of this.chunks.values()) {
        if (c.want === 'far') continue;
        // Fill gaps with mid detail first, then sharpen the nearest chunks.
        const target: StreamLevel = c.want === 'near' && !c.built.mid && !c.built.near && this.distance(c) > 40 ? 'mid' : c.want;
        if (c.built[target] || this.inFlight(c.key, target)) continue;
        const s = this.distance(c) + (c.shown === 'far' ? 0 : 60);
        if (s < score) { best = c; score = s; level = target; }
      }
      if (!best) return;
      slot.job = `${best.key}:${level}`;
      this.post(slot, { type: 'chunk', key: best.key, level });
    }
  }

  private evict(): void {
    const idle: { c: Chunk; l: StreamLevel; b: Built }[] = [];
    for (const c of this.chunks.values()) for (const l of ['near', 'mid'] as const) { const b = c.built[l]; if (b && c.shown !== l && c.want !== l) idle.push({ c, l, b }); }
    idle.sort((p, q) => q.b.used - p.b.used);
    for (const { c, l, b } of idle.slice(this.o.cache)) {
      for (const m of b.meshes) { this.group.remove(m); m.geometry.dispose(); }
      delete c.built[l];
    }
  }

  private count(): void {
    const s = this.stats;
    s.near = s.mid = s.far = s.pending = s.buildingsNear = s.buildingsMid = s.buildingsFar = 0;
    for (const c of this.chunks.values()) {
      s[c.shown]++;
      if (c.shown === 'near') s.buildingsNear += c.buildings; else if (c.shown === 'mid') s.buildingsMid += c.buildings; else s.buildingsFar += c.buildings;
      if (c.shown !== c.want) s.pending++;
    }
  }

  /** True while some chunk near the viewer still shows a coarser level than it should. */
  get busy(): boolean { return this.stats.pending > 0 && !this.failed; }

  /** True while a chunk within `metres` has no detailed geometry yet. */
  busyNear(metres: number): boolean {
    for (const c of this.chunks.values()) if (c.want !== 'far' && c.shown === 'far' && this.distance(c) < metres) return true;
    return false;
  }

  setVisible(on: boolean): void {
    this.visible = on;
    for (const c of this.chunks.values()) for (const l of ['near', 'mid'] as const) for (const m of c.built[l]?.meshes ?? []) if (m.name.startsWith('city:buildings')) m.visible = on && c.shown === l;
    if (this.far) this.far.visible = on;
    this.onChange();
  }

  dispose(): void {
    for (const s of this.slots) s.worker.terminate();
    this.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    this.far?.dispose();
  }
}
