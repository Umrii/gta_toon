import * as THREE from 'three';
import { triangulate } from '../geometry/polygon';
import type { FaceSink } from '../render/CompactBuffer';
import type { BuildingRecord } from '../types';

export type Plane = readonly [number, number, number];

/** Height of a roof envelope (relative to the building base) at a point. */
export function envelope(planes: readonly Plane[], x: number, z: number): number {
  let y = Infinity;
  for (const [a, b, c] of planes) y = Math.min(y, a * x + b * z + c);
  return y;
}

/** Wall-top profile along an edge: [distance, height above base], with a point wherever the roof plane changes. */
export function edgeProfile(planes: readonly Plane[], ax: number, az: number, bx: number, bz: number, length: number): [number, number][] {
  const cuts = [0, 1];
  const line = planes.map(([a, b, c]) => [a * ax + b * az + c, a * (bx - ax) + b * (bz - az)] as const);
  for (let i = 0; i < line.length; i++) for (let j = i + 1; j < line.length; j++) {
    const d = line[i]![1] - line[j]![1];
    const t = Math.abs(d) < 1e-9 ? -1 : (line[j]![0] - line[i]![0]) / d;
    if (t > 0.001 && t < 0.999) cuts.push(t);
  }
  const pts = cuts.sort((p, q) => p - q).map((t): [number, number] => [t * length, Math.min(...line.map(([o, s]) => o + s * t))]);
  // Drop points on a straight run so flat eaves stay a single quad.
  return pts.filter((p, i) => {
    const l = pts[i - 1], r = pts[i + 1];
    return !l || !r || Math.abs(l[1] + ((r[1] - l[1]) * (p[0] - l[0])) / (r[0] - l[0] || 1) - p[1]) > 0.02;
  });
}

/** Clip a convex x/z polygon to a*x + b*z + c <= 0. */
function clip(poly: readonly (readonly [number, number])[], a: number, b: number, c: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    const dp = a * p[0] + b * p[1] + c, dq = a * q[0] + b * q[1] + c;
    if (dp <= 0) out.push([p[0], p[1]]);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

const UP = { x: 0, y: 1, z: 0 };

/** Pitched roof surface over any footprint: each triangle is cut along the lines where the envelope changes plane. */
export function emitPitchedRoof(buf: FaceSink, r: BuildingRecord, planes: readonly Plane[], base: number, colour: THREE.Color): void {
  const { vertices, triangles } = triangulate(r.p);
  for (const [i, j, k] of triangles) {
    const a = vertices[i!], b = vertices[j!], c = vertices[k!];
    if (!a || !b || !c) continue;
    planes.forEach((p, m) => {
      let poly: [number, number][] = [[a.x, a.y], [b.x, b.y], [c.x, c.y]];
      for (let n = 0; n < planes.length && poly.length > 2; n++) {
        const q = planes[n]!;
        if (n !== m) poly = clip(poly, p[0] - q[0], p[1] - q[1], p[2] - q[2] + (n < m ? 1e-7 : 0));
      }
      if (poly.length < 3) return;
      // Slates run along the slope: u across it, v up it in true metres.
      const g = Math.hypot(p[0], p[1]) || 1, ux = -p[1] / g, uz = p[0] / g, stretch = Math.hypot(1, Math.hypot(p[0], p[1]));
      const at = ([x, z]: [number, number]) => ({ x, y: base + p[0] * x + p[1] * z + p[2], z });
      const uv = ([x, z]: [number, number]): [number, number] => [x * ux + z * uz, ((x * p[0] + z * p[1]) / g) * stretch];
      for (let q = 1; q + 1 < poly.length; q++) {
        buf.triangle(at(poly[0]!), at(poly[q]!), at(poly[q + 1]!), uv(poly[0]!), uv(poly[q]!), uv(poly[q + 1]!), colour, UP);
      }
    });
  }
}

export function flatCap(buf: FaceSink, rings: BuildingRecord['p'], y: number, colour: THREE.Color, up = true): void {
  const { vertices, triangles } = triangulate(rings);
  const facing = up ? UP : { x: 0, y: -1, z: 0 };
  for (const [i, j, k] of triangles) {
    const a = vertices[i!], b = vertices[j!], c = vertices[k!];
    if (a && b && c) buf.triangle({ x: a.x, y, z: a.y }, { x: b.x, y, z: b.y }, { x: c.x, y, z: c.y }, [a.x, a.y], [b.x, b.y], [c.x, c.y], colour, facing);
  }
}

export interface RangeRoof {
  /** Simplified outline, its inset copy, and the inset of each edge (0 along party walls). */
  readonly outer: readonly (readonly [number, number])[];
  readonly inner: readonly (readonly [number, number])[];
  readonly depth: readonly number[];
  readonly rise: number;
}

/** Rise per metre of a perimeter range roof: about 32 degrees, common for Welsh slate. */
export const RANGE_PITCH = 0.62;

const turn = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/**
 * Slate slopes rising inward from the parapet to a flat lead top, for historic blocks whose LiDAR gave
 * no clean roof planes. This is an inference about type, not a survey of that roof. Returns null when
 * the outline is too narrow or intricate to inset cleanly; such buildings keep a flat roof.
 */
export function rangeRoof(ring: readonly number[], isParty: (ax: number, az: number, bx: number, bz: number) => boolean): RangeRoof | null {
  let pts: [number, number][] = [];
  for (let i = 0; i < ring.length; i += 2) pts.push([ring[i]!, ring[i + 1]!]);
  // Drop short jogs and nearly straight corners; the parapet hides the difference.
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.filter((b, i) => {
      const a = pts[(i + pts.length - 1) % pts.length]!, c = pts[(i + 1) % pts.length]!;
      const la = Math.hypot(b[0] - a[0], b[1] - a[1]), lc = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      return la > 0.7 && Math.abs(turn(a, b, c)) / lc > 0.25;
    });
  }
  const n = pts.length;
  if (n < 3 || n > 48) return null;
  const area = pts.reduce((s, p, i) => { const q = pts[(i + 1) % n]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2, sign = area > 0 ? 1 : -1;
  const party = pts.map((p, i) => { const q = pts[(i + 1) % n]!; return isParty(p[0], p[1], q[0], q[1]); });
  if (party.every(Boolean)) return null;
  for (const d of [5.2, 4.2, 3.3, 2.5]) {
    const depth = party.map((v) => (v ? 0 : d));
    const line = pts.map((p, i) => {
      const q = pts[(i + 1) % n]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]), tx = (q[0] - p[0]) / l, tz = (q[1] - p[1]) / l;
      return { x: p[0] - tz * sign * depth[i]!, z: p[1] + tx * sign * depth[i]!, tx, tz };
    });
    const inner = pts.map((_, i): [number, number] => {
      const a = line[(i + n - 1) % n]!, b = line[i]!, det = a.tx * b.tz - a.tz * b.tx;
      if (Math.abs(det) < 0.12) return [b.x, b.z];
      const t = ((b.x - a.x) * b.tz - (b.z - a.z) * b.tx) / det;
      return [a.x + a.tx * t, a.z + a.tz * t];
    });
    if (validInset(pts, inner)) return { outer: pts, inner, depth, rise: d * RANGE_PITCH };
  }
  return null;
}

function validInset(outer: readonly (readonly [number, number])[], inner: readonly (readonly [number, number])[]): boolean {
  const n = inner.length;
  for (let i = 0; i < n; i++) {
    const a = inner[i]!, b = inner[(i + 1) % n]!, p = outer[i]!, q = outer[(i + 1) % n]!;
    if ((b[0] - a[0]) * (q[0] - p[0]) + (b[1] - a[1]) * (q[1] - p[1]) <= 0.05) return false; // an edge collapsed
    if (Math.hypot(a[0] - p[0], a[1] - p[1]) > 11) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = inner[j]!, e = inner[(j + 1) % n]!;
      if (turn(a, b, c) * turn(a, b, e) < 0 && turn(c, e, a) * turn(c, e, b) < 0) return false;
    }
  }
  return true;
}

/** Slopes in slate, party ends in wall material, flat lead top. */
export function emitRangeRoof(slate: FaceSink, wall: FaceSink, lead: FaceSink, r: RangeRoof, y: number, colour: THREE.Color, wallColour: THREE.Color, leadColour: THREE.Color): void {
  const n = r.outer.length, top = y + r.rise;
  let run = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = r.outer[i]!, b = r.outer[j]!, p = r.inner[i]!, q = r.inner[j]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
    const along = (v: readonly [number, number]): number => run + (v[0] - a[0]) * tx + (v[1] - a[1]) * tz;
    const s = Math.hypot(r.rise, r.depth[i]!), flat = r.depth[i]! < 0.01;
    const cx = (a[0] + b[0]) / 2 - (p[0] + q[0]) / 2, cz = (a[1] + b[1]) / 2 - (p[1] + q[1]) / 2;
    // Party ends lie in the wall plane: draw both sides so either neighbour sees them.
    for (const side of flat ? [1, -1] : [1]) {
      (flat ? wall : slate).quad({ x: a[0], y, z: a[1] }, { x: b[0], y, z: b[1] }, { x: q[0], y: top, z: q[1] }, { x: p[0], y: top, z: p[1] },
        [along(a), 0], [along(b), 0], [along(q), s], [along(p), s], flat ? wallColour : colour, flat ? { x: tz * side, y: 0, z: -tx * side } : { x: cx, y: 1, z: cz });
    }
    run += l;
  }
  flatCap(lead, [r.inner.flat() as number[]] as unknown as BuildingRecord['p'], top, leadColour);
}
