import type { TerrainMeta } from './types';

/**
 * Regular terrain grid in local metres. Row 0 is the northern edge (smallest z).
 * `sample` interpolates on the same two triangles per cell that the terrain mesh
 * uses (diagonal from top-left to bottom-right), so draped roads match the mesh.
 */
export class Heightfield {
  readonly width: number;
  readonly depth: number;

  constructor(
    readonly meta: Pick<TerrainMeta, 'nx' | 'nz' | 'spacing' | 'x0' | 'z0'>,
    readonly heights: Float32Array,
  ) {
    if (heights.length !== meta.nx * meta.nz) throw new Error('Heightfield size mismatch');
    this.width = (meta.nx - 1) * meta.spacing;
    this.depth = (meta.nz - 1) * meta.spacing;
  }

  at(ix: number, iz: number): number {
    const x = Math.min(Math.max(ix, 0), this.meta.nx - 1);
    const z = Math.min(Math.max(iz, 0), this.meta.nz - 1);
    return this.heights[z * this.meta.nx + x] ?? 0;
  }

  sample(x: number, z: number): number {
    const { spacing, x0, z0, nx, nz } = this.meta;
    const gx = Math.min(Math.max((x - x0) / spacing, 0), nx - 1.000001);
    const gz = Math.min(Math.max((z - z0) / spacing, 0), nz - 1.000001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const h00 = this.at(ix, iz);
    const h10 = this.at(ix + 1, iz);
    const h01 = this.at(ix, iz + 1);
    const h11 = this.at(ix + 1, iz + 1);
    // Triangles: (00, 01, 11) when fz >= fx, else (00, 11, 10).
    if (fz >= fx) return h00 + (h11 - h01) * fx + (h01 - h00) * fz;
    return h00 + (h10 - h00) * fx + (h11 - h10) * fz;
  }

  contains(x: number, z: number): boolean {
    return x >= this.meta.x0 && x <= this.meta.x0 + this.width && z >= this.meta.z0 && z <= this.meta.z0 + this.depth;
  }
}
