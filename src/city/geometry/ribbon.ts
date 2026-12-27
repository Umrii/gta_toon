/**
 * Road/rail ribbon generation from a centreline polyline. Pure: no Three.js
 * objects, so it can be unit-tested.
 */
export interface RibbonPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Insert points so no segment is longer than `maxSegment` metres. */
export function densify(flat: readonly number[], maxSegment: number): [number, number][] {
  const out: [number, number][] = [];
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const x = flat[2 * i] ?? 0;
    const z = flat[2 * i + 1] ?? 0;
    if (i > 0) {
      const px = flat[2 * i - 2] ?? 0;
      const pz = flat[2 * i - 1] ?? 0;
      const steps = Math.ceil(Math.hypot(x - px, z - pz) / maxSegment);
      for (let s = 1; s < steps; s++) out.push([px + ((x - px) * s) / steps, pz + ((z - pz) * s) / steps]);
    }
    out.push([x, z]);
  }
  return out;
}

/**
 * Left/right edge vertices for a ribbon of the given width. Uses mitred joins,
 * clamped so sharp corners do not spike.
 */
export function ribbonEdges(points: readonly RibbonPoint[], width: number, maxMiter = 2.5): { left: RibbonPoint[]; right: RibbonPoint[] } {
  const left: RibbonPoint[] = [];
  const right: RibbonPoint[] = [];
  const half = width / 2;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const prev = points[Math.max(i - 1, 0)]!;
    const next = points[Math.min(i + 1, n - 1)]!;
    let d1x = p.x - prev.x, d1z = p.z - prev.z;
    let d2x = next.x - p.x, d2z = next.z - p.z;
    const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z);
    if (l1 > 1e-6) { d1x /= l1; d1z /= l1; } else { d1x = d2x / (l2 || 1); d1z = d2z / (l2 || 1); }
    if (l2 > 1e-6) { d2x /= l2; d2z /= l2; } else { d2x = d1x; d2z = d1z; }
    let tx = d1x + d2x, tz = d1z + d2z;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-6) { tx = d1x; tz = d1z; } else { tx /= tl; tz /= tl; }
    // Left normal of the tangent in the x/z plane.
    const nx = -tz, nz = tx;
    const cos = nx * -d1z + nz * d1x || 1;
    const miter = Math.min(1 / Math.max(Math.abs(cos), 1e-3), maxMiter) * half;
    left.push({ x: p.x + nx * miter, y: p.y, z: p.z + nz * miter });
    right.push({ x: p.x - nx * miter, y: p.y, z: p.z - nz * miter });
  }
  return { left, right };
}

/** Linear interpolation of per-vertex elevations onto densified points by distance along the line. */
export function interpolateAlong(original: readonly number[], ys: readonly number[], dense: readonly [number, number][]): number[] {
  const n = original.length / 2;
  const cumulative: number[] = [0];
  for (let i = 1; i < n; i++) {
    cumulative.push((cumulative[i - 1] ?? 0) + Math.hypot((original[2 * i] ?? 0) - (original[2 * i - 2] ?? 0), (original[2 * i + 1] ?? 0) - (original[2 * i - 1] ?? 0)));
  }
  const out: number[] = [];
  let travelled = 0;
  let seg = 0;
  for (let k = 0; k < dense.length; k++) {
    if (k > 0) travelled += Math.hypot(dense[k]![0] - dense[k - 1]![0], dense[k]![1] - dense[k - 1]![1]);
    while (seg < n - 2 && travelled > (cumulative[seg + 1] ?? 0)) seg++;
    const a = cumulative[seg] ?? 0, b = cumulative[seg + 1] ?? a;
    const t = b > a ? Math.min(Math.max((travelled - a) / (b - a), 0), 1) : 0;
    out.push((ys[seg] ?? 0) + ((ys[seg + 1] ?? ys[seg] ?? 0) - (ys[seg] ?? 0)) * t);
  }
  return out;
}
