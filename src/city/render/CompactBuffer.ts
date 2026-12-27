import type * as THREE from 'three';
import { TILE_M } from './layers';

/** Transferable geometry in world coordinates; see CityMaterial for how the attributes are read. */
export interface PackedGeometry {
  readonly position: Float32Array;
  /** xyz = normal, w = height-source index for the inspection view. */
  readonly normal: Int8Array;
  readonly uv: Float32Array;
  /** rgb = sRGB tint, a = texture layer. */
  readonly tint: Uint8Array;
  readonly index: Uint32Array;
}

type UV = readonly [number, number];

/** The drawing surface the façade helpers write to. */
export interface FaceSink {
  triangle(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, uva: UV, uvb: UV, uvc: UV, colour: THREE.Color, facing?: THREE.Vector3Like): void;
  quad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like, uva: UV, uvb: UV, uvc: UV, uvd: UV, colour: THREE.Color, facing?: THREE.Vector3Like): void;
}

const toSrgb = (c: number): number => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));

/** Growable indexed buffer with 28 bytes per vertex; quads share their four corners. */
export class CompactBuffer {
  /** Height-source index written to every following vertex (inspection view). */
  source = 0;
  private cap = 4096;
  private icap = 8192;
  private n = 0;
  private i = 0;
  private pos = new Float32Array(this.cap * 3);
  private nrm = new Int8Array(this.cap * 4);
  private uvs = new Float32Array(this.cap * 2);
  private col = new Uint8Array(this.cap * 4);
  private idx = new Uint32Array(this.icap);
  private lr = -1; private lg = -1; private lb = -1;
  private r8 = 0; private g8 = 0; private b8 = 0;

  get vertexCount(): number { return this.n; }
  get triangleCount(): number { return this.i / 3; }

  /** View that writes one texture layer; tiling layers scale metre UVs to tiles. */
  layer(layer: number): FaceSink {
    const s = 1 / (TILE_M[layer] ?? 1);
    return {
      triangle: (a, b, c, ua, ub, uc, colour, facing) => this.face([a, b, c], [ua, ub, uc], colour, layer, s, facing),
      quad: (a, b, c, d, ua, ub, uc, ud, colour, facing) => this.face([a, b, c, d], [ua, ub, uc, ud], colour, layer, s, facing),
    };
  }

  private face(p: readonly THREE.Vector3Like[], uv: readonly UV[], colour: THREE.Color, layer: number, s: number, facing?: THREE.Vector3Like): void {
    const a = p[0]!, b = p[1]!, c = p[2]!, d = p[3];
    // Diagonals give a stable normal for quads, including ones with a collapsed corner.
    const e = d ?? c, f = d ? c : b;
    const ux = d ? f.x - a.x : b.x - a.x, uy = d ? f.y - a.y : b.y - a.y, uz = d ? f.z - a.z : b.z - a.z;
    const vx = d ? e.x - b.x : c.x - a.x, vy = d ? e.y - b.y : c.y - a.y, vz = d ? e.z - b.z : c.z - a.z;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    nx /= len; ny /= len; nz /= len;
    const flip = facing !== undefined && nx * facing.x + ny * facing.y + nz * facing.z < 0;
    if (flip) { nx = -nx; ny = -ny; nz = -nz; }
    if (colour.r !== this.lr || colour.g !== this.lg || colour.b !== this.lb) {
      this.lr = colour.r; this.lg = colour.g; this.lb = colour.b;
      this.r8 = toSrgb(colour.r); this.g8 = toSrgb(colour.g); this.b8 = toSrgb(colour.b);
    }
    const base = this.n;
    for (let k = 0; k < p.length; k++) {
      const q = p[k]!, t = uv[k]!;
      this.vertex(q.x, q.y, q.z, nx, ny, nz, t[0] * s, t[1] * s, this.r8, this.g8, this.b8, layer);
    }
    if (flip) this.tri(base, base + 2, base + 1); else this.tri(base, base + 1, base + 2);
    if (d) { if (flip) this.tri(base, base + 3, base + 2); else this.tri(base, base + 2, base + 3); }
  }

  /** Raw vertex; returns its index. */
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, r: number, g: number, b: number, layer: number): number {
    if (this.n === this.cap) this.grow();
    const i = this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.nrm[i * 4] = nx * 127; this.nrm[i * 4 + 1] = ny * 127; this.nrm[i * 4 + 2] = nz * 127; this.nrm[i * 4 + 3] = this.source;
    this.uvs[i * 2] = u; this.uvs[i * 2 + 1] = v;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = layer;
    return i;
  }

  tri(a: number, b: number, c: number): void {
    if (this.i + 3 > this.icap) {
      this.icap *= 2;
      const next = new Uint32Array(this.icap); next.set(this.idx); this.idx = next;
    }
    this.idx[this.i++] = a; this.idx[this.i++] = b; this.idx[this.i++] = c;
  }

  private grow(): void {
    this.cap *= 2;
    const p = new Float32Array(this.cap * 3); p.set(this.pos); this.pos = p;
    const n = new Int8Array(this.cap * 4); n.set(this.nrm); this.nrm = n;
    const u = new Float32Array(this.cap * 2); u.set(this.uvs); this.uvs = u;
    const c = new Uint8Array(this.cap * 4); c.set(this.col); this.col = c;
  }

  pack(): PackedGeometry | null {
    if (!this.i) return null;
    return {
      position: this.pos.slice(0, this.n * 3), normal: this.nrm.slice(0, this.n * 4), uv: this.uvs.slice(0, this.n * 2),
      tint: this.col.slice(0, this.n * 4), index: this.idx.slice(0, this.i),
    };
  }
}

export function transferables(g: PackedGeometry | null | undefined): ArrayBuffer[] {
  return g ? [g.position, g.normal, g.uv, g.tint, g.index].map((a) => a.buffer as ArrayBuffer) : [];
}
