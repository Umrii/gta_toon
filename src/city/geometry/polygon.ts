import * as THREE from 'three';

export type Ring = readonly number[];

/** Signed area of a flat [x, z, ...] ring in the x/z plane (positive = counter-clockwise with z up). */
export function signedArea(ring: Ring): number {
  let a = 0;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += (ring[2 * i] ?? 0) * (ring[2 * j + 1] ?? 0) - (ring[2 * j] ?? 0) * (ring[2 * i + 1] ?? 0);
  }
  return a / 2;
}

export function toVec2(ring: Ring): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) out.push(new THREE.Vector2(ring[i], ring[i + 1]));
  return out;
}

/**
 * Triangulate an outer ring with holes. Returns triangles as index triples into the
 * returned vertex list (outer first, then holes in order).
 */
export function triangulate(rings: readonly Ring[]): { vertices: THREE.Vector2[]; triangles: number[][] } {
  const [outer, ...holes] = rings;
  if (!outer || outer.length < 6) return { vertices: [], triangles: [] };
  const contour = toVec2(outer);
  const holeVecs = holes.filter((h) => h.length >= 6).map(toVec2);
  const triangles = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
  return { vertices: [...contour, ...holeVecs.flat()], triangles };
}

/** Outward horizontal normal of edge a->b for a ring of given orientation. */
export function outwardNormal(
  ax: number, az: number, bx: number, bz: number, ringArea: number, isHole: boolean,
): [number, number] {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  // Right-hand normal (dz, -dx) points outward for a positively oriented outer ring.
  const sign = (ringArea > 0 ? 1 : -1) * (isHole ? -1 : 1);
  return [(sign * dz) / len, (sign * -dx) / len];
}
