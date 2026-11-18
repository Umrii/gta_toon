import * as THREE from 'three';

/**
 * Growable non-indexed triangle buffer. Static city geometry is accumulated per
 * material into one buffer, so each material costs a single draw call.
 */
export class MeshBuffer {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private alt: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /**
   * Add one triangle with a flat normal. Winding is fixed so the face points along
   * `facing` when supplied (dot > 0), otherwise counter-clockwise as given.
   */
  triangle(
    a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like,
    uva: readonly [number, number], uvb: readonly [number, number], uvc: readonly [number, number],
    colour: THREE.Color, altColour: THREE.Color, facing?: THREE.Vector3Like,
  ): void {
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return; // degenerate
    nx /= len; ny /= len; nz /= len;
    let p1 = b, p2 = c, t1 = uvb, t2 = uvc;
    if (facing && nx * facing.x + ny * facing.y + nz * facing.z < 0) {
      p1 = c; p2 = b; t1 = uvc; t2 = uvb;
      nx = -nx; ny = -ny; nz = -nz;
    }
    this.pos.push(a.x, a.y, a.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    for (let i = 0; i < 3; i++) {
      this.nrm.push(nx, ny, nz);
      this.col.push(colour.r, colour.g, colour.b);
      this.alt.push(altColour.r, altColour.g, altColour.b);
    }
    this.uv.push(uva[0], uva[1], t1[0], t1[1], t2[0], t2[1]);
  }

  /** Quad a-b-c-d (in order around the face) as two triangles. */
  quad(
    a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like,
    uva: readonly [number, number], uvb: readonly [number, number],
    uvc: readonly [number, number], uvd: readonly [number, number],
    colour: THREE.Color, altColour: THREE.Color, facing?: THREE.Vector3Like,
  ): void {
    this.triangle(a, b, c, uva, uvb, uvc, colour, altColour, facing);
    this.triangle(a, c, d, uva, uvc, uvd, colour, altColour, facing);
  }

  /** Build a BufferGeometry. `color` holds the display colour; `colorAlt` an alternative (debug) colouring. */
  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('colorAlt', new THREE.Float32BufferAttribute(this.alt, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    // Free the JS arrays; the GPU copy lives in the attributes now.
    this.pos = []; this.nrm = []; this.uv = []; this.col = []; this.alt = [];
    return g;
  }
}
