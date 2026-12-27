import * as THREE from 'three';
import type { EdgeKind } from './AmbientTypes';
import type { PedestrianNavigation } from './PedestrianNavigation';

const COLOUR: Record<EdgeKind, number> = { p: 0x2f6fe0, s: 0xb03fc0, f: 0x2fa050, x: 0xe03030, m: 0xf08a20, l: 0x20b8b8, d: 0x202020 };

/** Development view of the walking network: one colour per kind of edge, within 150 m. */
export class NavigationOverlay {
  readonly group = new THREE.Group();
  private lines: THREE.LineSegments | null = null;

  constructor(private readonly nav: PedestrianNavigation) {}

  toggle(x: number, z: number): void {
    if (this.lines) { this.dispose(); return; }
    const p: number[] = [], c: number[] = [], colour = new THREE.Color();
    for (const e of this.nav.near(x, z, 150)) {
      colour.setHex(COLOUR[e.kind]);
      for (let k = 4; k < e.pts.length; k += 4) for (const o of [k - 4, k]) { const px = e.pts[o]!, pz = e.pts[o + 1]!; p.push(px, (e.kind === 'd' ? 0 : this.nav.ground.sample(px, pz)) + e.pts[o + 2]! + 0.12, pz); c.push(colour.r, colour.g, colour.b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
    this.group.add(this.lines);
  }

  dispose(): void {
    if (!this.lines) return;
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    (this.lines.material as THREE.Material).dispose();
    this.lines = null;
  }
}
