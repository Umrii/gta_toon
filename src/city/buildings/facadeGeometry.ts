import type * as THREE from 'three';
import type { FaceSink } from '../render/CompactBuffer';

/**
 * Edge-local frame for façade geometry. A point is addressed by
 * u (metres along the edge), y (absolute height) and out (metres along the outward normal;
 * negative values are inside the wall, e.g. window recesses).
 */
export class EdgeFrame {
  readonly t: THREE.Vector3Like;
  readonly n: THREE.Vector3Like;

  constructor(
    readonly ax: number, readonly az: number,
    readonly tx: number, readonly tz: number,
    readonly nx: number, readonly nz: number,
    readonly length: number,
    /** Running perimeter distance, so wall textures continue around corners. */
    readonly uOffset = 0,
  ) {
    this.t = { x: tx, y: 0, z: tz };
    this.n = { x: nx, y: 0, z: nz };
  }

  /** Frame for an edge from a to b with the given outward normal. */
  static fromEdge(ax: number, az: number, bx: number, bz: number, nx: number, nz: number, uOffset = 0): EdgeFrame {
    const len = Math.hypot(bx - ax, bz - az) || 1;
    return new EdgeFrame(ax, az, (bx - ax) / len, (bz - az) / len, nx, nz, len, uOffset);
  }

  /** Local kit frame: x = u, z = out. */
  static readonly LOCAL = new EdgeFrame(0, 0, 1, 0, 0, 1, 1, 0);

  at(u: number, y: number, out: number): THREE.Vector3Like {
    return { x: this.ax + this.tx * u + this.nx * out, y, z: this.az + this.tz * u + this.nz * out };
  }

  /** World x/z of a point on the façade line, offset `out` metres. */
  xz(u: number, out = 0): [number, number] {
    return [this.ax + this.tx * u + this.nx * out, this.az + this.tz * u + this.nz * out];
  }
}

export interface Rect {
  readonly u0: number;
  readonly u1: number;
  readonly y0: number;
  readonly y1: number;
}

export interface BoxFaces {
  readonly front?: boolean;
  readonly back?: boolean;
  readonly top?: boolean;
  readonly bottom?: boolean;
  readonly left?: boolean;
  readonly right?: boolean;
}

const FIVE: BoxFaces = { front: true, top: true, bottom: true, left: true, right: true };
export const ALL_FACES: BoxFaces = { ...FIVE, back: true };

const UP = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
const neg = (v: THREE.Vector3Like) => ({ x: -v.x, y: -v.y, z: -v.z });

/** Axis-aligned box in the edge frame. The back face (against the wall) is omitted by default. */
export function box(
  buf: FaceSink, f: EdgeFrame,
  u0: number, u1: number, y0: number, y1: number, o0: number, o1: number,
  colour: THREE.Color, faces: BoxFaces = FIVE,
): void {
  if (u1 - u0 < 1e-4 || y1 - y0 < 1e-4 || o1 - o0 < 1e-4) return;
  const U = f.uOffset;
  const P = (u: number, y: number, o: number) => f.at(u, y, o);
  if (faces.front) {
    buf.quad(P(u0, y0, o1), P(u1, y0, o1), P(u1, y1, o1), P(u0, y1, o1),
      [U + u0, y0], [U + u1, y0], [U + u1, y1], [U + u0, y1], colour, f.n);
  }
  if (faces.back) {
    buf.quad(P(u1, y0, o0), P(u0, y0, o0), P(u0, y1, o0), P(u1, y1, o0),
      [U + u1, y0], [U + u0, y0], [U + u0, y1], [U + u1, y1], colour, neg(f.n));
  }
  if (faces.top) {
    buf.quad(P(u0, y1, o0), P(u1, y1, o0), P(u1, y1, o1), P(u0, y1, o1),
      [U + u0, o0], [U + u1, o0], [U + u1, o1], [U + u0, o1], colour, UP);
  }
  if (faces.bottom) {
    buf.quad(P(u0, y0, o1), P(u1, y0, o1), P(u1, y0, o0), P(u0, y0, o0),
      [U + u0, o1], [U + u1, o1], [U + u1, o0], [U + u0, o0], colour, DOWN);
  }
  if (faces.left) {
    buf.quad(P(u0, y0, o0), P(u0, y0, o1), P(u0, y1, o1), P(u0, y1, o0),
      [o0, y0], [o1, y0], [o1, y1], [o0, y1], colour, neg(f.t));
  }
  if (faces.right) {
    buf.quad(P(u1, y0, o1), P(u1, y0, o0), P(u1, y1, o0), P(u1, y1, o1),
      [o1, y0], [o0, y0], [o0, y1], [o1, y1], colour, f.t);
  }
}

/** Triangular prism (pediment) sitting on y0, apex at y0 + h, spanning u0..u1 and o0..o1. */
export function pediment(
  buf: FaceSink, f: EdgeFrame, u0: number, u1: number, y0: number, h: number, o0: number, o1: number,
  colour: THREE.Color,
): void {
  const um = (u0 + u1) / 2, y1 = y0 + h;
  const P = (u: number, y: number, o: number) => f.at(u, y, o);
  buf.triangle(P(u0, y0, o1), P(u1, y0, o1), P(um, y1, o1), [u0, y0], [u1, y0], [um, y1], colour, f.n);
  // Sloping tops face outward-up; MeshBuffer fixes the winding from the facing hint.
  const left = { x: -f.t.x * h + 0, y: (u1 - u0) / 2, z: -f.t.z * h };
  const right = { x: f.t.x * h, y: (u1 - u0) / 2, z: f.t.z * h };
  buf.quad(P(u0, y0, o0), P(u0, y0, o1), P(um, y1, o1), P(um, y1, o0), [0, 0], [1, 0], [1, 1], [0, 1], colour, left);
  buf.quad(P(um, y1, o0), P(um, y1, o1), P(u1, y0, o1), P(u1, y0, o0), [0, 1], [1, 1], [1, 0], [0, 0], colour, right);
  buf.quad(P(u0, y0, o1), P(u0, y0, o0), P(u1, y0, o0), P(u1, y0, o1), [0, 0], [0, 1], [1, 1], [1, 0], colour, DOWN);
}

/**
 * Flat wall rectangle at out = 0 with rectangular holes, decomposed into a grid and merged into
 * horizontal runs. Holes must lie inside the rectangle; overlapping holes are allowed.
 */
export function wallWithHoles(
  buf: FaceSink, f: EdgeFrame, rect: Rect, holes: readonly Rect[], colour: THREE.Color,
): number {
  const clipped = holes
    .map((h) => ({ u0: Math.max(h.u0, rect.u0), u1: Math.min(h.u1, rect.u1), y0: Math.max(h.y0, rect.y0), y1: Math.min(h.y1, rect.y1) }))
    .filter((h) => h.u1 - h.u0 > 1e-3 && h.y1 - h.y0 > 1e-3);
  const us = uniqueSorted([rect.u0, rect.u1, ...clipped.flatMap((h) => [h.u0, h.u1])]);
  const ys = uniqueSorted([rect.y0, rect.y1, ...clipped.flatMap((h) => [h.y0, h.y1])]);
  const U = f.uOffset;
  let quads = 0;
  for (let j = 0; j + 1 < ys.length; j++) {
    const y0 = ys[j]!, y1 = ys[j + 1]!, ym = (y0 + y1) / 2;
    let runStart: number | null = null;
    for (let i = 0; i + 1 < us.length; i++) {
      const um = (us[i]! + us[i + 1]!) / 2;
      const solid = !clipped.some((h) => um > h.u0 && um < h.u1 && ym > h.y0 && ym < h.y1);
      if (solid && runStart === null) runStart = us[i]!;
      const runEnds = runStart !== null && (!solid || i + 2 === us.length);
      if (runEnds) {
        const end = solid ? us[i + 1]! : us[i]!;
        const s = runStart!;
        buf.quad(f.at(s, y0, 0), f.at(end, y0, 0), f.at(end, y1, 0), f.at(s, y1, 0),
          [U + s, y0], [U + end, y0], [U + end, y1], [U + s, y1], colour, f.n);
        quads++;
        runStart = null;
      }
    }
  }
  return quads;
}

/** Inner faces of an opening recessed `depth` metres into the wall. */
export function reveals(
  buf: FaceSink, f: EdgeFrame, r: Rect, depth: number, colour: THREE.Color, withSill = true,
): void {
  const { u0, u1, y0, y1 } = r;
  const d = -depth;
  const P = (u: number, y: number, o: number) => f.at(u, y, o);
  // Jambs face into the opening; the head faces down and the sill faces up.
  buf.quad(P(u0, y0, 0), P(u0, y0, d), P(u0, y1, d), P(u0, y1, 0), [0, y0], [depth, y0], [depth, y1], [0, y1], colour, f.t);
  buf.quad(P(u1, y0, d), P(u1, y0, 0), P(u1, y1, 0), P(u1, y1, d), [depth, y0], [0, y0], [0, y1], [depth, y1], colour, neg(f.t));
  buf.quad(P(u0, y1, 0), P(u1, y1, 0), P(u1, y1, d), P(u0, y1, d), [u0, 0], [u1, 0], [u1, depth], [u0, depth], colour, DOWN);
  if (withSill) {
    buf.quad(P(u0, y0, d), P(u1, y0, d), P(u1, y0, 0), P(u0, y0, 0), [u0, depth], [u1, depth], [u1, 0], [u0, 0], colour, UP);
  }
}

/** Flat quad recessed `depth` metres behind the façade plane, facing outward (glass, door leaves). */
export function recessedPanel(
  buf: FaceSink, f: EdgeFrame, r: Rect, depth: number, colour: THREE.Color,
): void {
  const d = -depth;
  buf.quad(f.at(r.u0, r.y0, d), f.at(r.u1, r.y0, d), f.at(r.u1, r.y1, d), f.at(r.u0, r.y1, d),
    [r.u0, r.y0], [r.u1, r.y0], [r.u1, r.y1], [r.u0, r.y1], colour, f.n);
}

function uniqueSorted(values: number[]): number[] {
  const sorted = values.slice().sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) if (!out.length || v - out[out.length - 1]! > 1e-4) out.push(v);
  return out;
}
