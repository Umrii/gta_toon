import * as THREE from 'three';
import { LEAD_LENGTH } from './Dog';

const SEGMENTS = 10, SIDES = 4, RADIUS = 0.009;

/** Points along a slack lead from hand to harness: straight when taut, hanging in a curve when not, never through the ground. */
export function leadCurve(hand: THREE.Vector3, harness: THREE.Vector3, floor: number, out: Float32Array): Float32Array {
  const d = hand.distanceTo(harness), sag = Math.min(0.55, Math.sqrt(Math.max(0, LEAD_LENGTH * LEAD_LENGTH - d * d)) * 0.3);
  for (let i = 0; i <= SEGMENTS; i++) {
    const u = i / SEGMENTS, y = hand.y + (harness.y - hand.y) * u - sag * 4 * u * (1 - u);
    out[i * 3] = hand.x + (harness.x - hand.x) * u;
    out[i * 3 + 1] = i === 0 || i === SEGMENTS ? y : Math.max(floor + 0.03, y);
    out[i * 3 + 2] = hand.z + (harness.z - hand.z) * u;
  }
  return out;
}
export const leadPoints = (): Float32Array => new Float32Array((SEGMENTS + 1) * 3);

/** All the leads in one mesh, rewritten each frame. */
export class Leads {
  readonly mesh: THREE.Mesh;
  private readonly position: THREE.BufferAttribute;
  private readonly points = leadPoints();
  private count = 0;

  constructor(private readonly most: number) {
    const ring = SEGMENTS + 1, g = new THREE.BufferGeometry(), index: number[] = [], normal = new Float32Array(most * ring * SIDES * 3);
    for (let l = 0; l < most; l++) for (let i = 0; i < ring; i++) for (let k = 0; k < SIDES; k++) {
      const v = (l * ring + i) * SIDES + k, a = (k / SIDES) * 2 * Math.PI;
      normal.set([Math.cos(a), Math.sin(a), 0], v * 3);
      if (i < SEGMENTS) { const n = (l * ring + i) * SIDES + ((k + 1) % SIDES); index.push(v, n, v + SIDES, n, n + SIDES, v + SIDES); }
    }
    this.position = new THREE.BufferAttribute(new Float32Array(most * ring * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    g.setAttribute('position', this.position);
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x7a2a26, roughness: 0.8, side: THREE.DoubleSide }));
    this.mesh.name = 'life:leads';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  add(hand: THREE.Vector3, harness: THREE.Vector3, floor: number): void {
    if (this.count >= this.most) return;
    const p = leadCurve(hand, harness, floor, this.points), dx = harness.x - hand.x, dz = harness.z - hand.z, l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l, base = this.count++ * (SEGMENTS + 1) * SIDES;
    for (let i = 0; i <= SEGMENTS; i++) for (let k = 0; k < SIDES; k++) {
      const a = (k / SIDES) * 2 * Math.PI, s = Math.cos(a) * RADIUS;
      this.position.setXYZ(base + i * SIDES + k, p[i * 3]! + sx * s, p[i * 3 + 1]! + Math.sin(a) * RADIUS, p[i * 3 + 2]! + sz * s);
    }
  }

  flush(): void {
    this.mesh.visible = this.count > 0;
    this.mesh.geometry.setDrawRange(0, this.count * SEGMENTS * SIDES * 6);
    this.position.needsUpdate = this.count > 0;
    this.count = 0;
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
