import type { StreamLevel } from './protocol';

export interface LodDistances { readonly near: number; readonly mid: number }

/** Distance from a point to an axis-aligned square chunk, including height above the ground. */
export function chunkDistance(x: number, z: number, height: number, ox: number, oz: number, size: number): number {
  const dx = Math.max(ox - x, 0, x - ox - size), dz = Math.max(oz - z, 0, z - oz - size);
  return Math.hypot(dx, dz, height);
}

/** Level for a distance. The current level is kept until 15% past its limit, so chunks do not flicker at a boundary. */
export function levelFor(distance: number, current: StreamLevel | 'far', lod: LodDistances): StreamLevel | 'far' {
  const keep = 1.15;
  if (distance < lod.near * (current === 'near' ? keep : 1)) return 'near';
  if (distance < lod.mid * (current !== 'far' ? keep : 1)) return 'mid';
  return 'far';
}
