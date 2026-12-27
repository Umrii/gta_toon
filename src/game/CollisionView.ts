import * as THREE from 'three';
import type { TriangleSoup } from '../city/stream/protocol';
import type { WaterRecord } from '../city/types';

const COLOURS = { terrain: 0x57c26a, street: 0x4aa8ff, building: 0xff9f43, bridge: 0xffe14a, landmark: 0xd96bff, chunk: 0xffffff, water: 0xff3b3b } as const;
export type CollisionKind = keyof typeof COLOURS;

/**
 * Development only: draws what the player can actually stand on or bump into, straight from the arrays given to the
 * physics engine. White boxes are the loaded collision chunks; red lines are the water edges where the floor must end.
 */
export class CollisionView {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, THREE.Object3D[]>();
  private readonly materials = Object.fromEntries(Object.entries(COLOURS).map(([k, color]) => [k, new THREE.LineBasicMaterial({ color, transparent: true, opacity: k === 'building' ? 0.35 : 0.75, depthTest: true })])) as Record<CollisionKind, THREE.LineBasicMaterial>;

  constructor(private readonly origin: readonly [number, number], private readonly size: number, water: readonly WaterRecord[]) {
    this.group.name = 'collision-view';
    this.group.visible = false;
    const p: number[] = [];
    for (const w of water) for (const r of w.p) for (let i = 0; i < r.length; i += 2) p.push(r[i]!, w.y + 0.3, r[i + 1]!, r[(i + 2) % r.length]!, w.y + 0.3, r[(i + 3) % r.length]!);
    this.group.add(this.lines(p, 'water'));
  }

  private lines(p: number[], kind: CollisionKind): THREE.LineSegments {
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)), l = new THREE.LineSegments(g, this.materials[kind]);
    l.name = `collision:${kind}`;
    return l;
  }

  /** `parts` split one soup by kind: [first index, end index, kind]. */
  add(key: string, soup: TriangleSoup, parts: readonly (readonly [number, number, CollisionKind])[]): void {
    const made = this.chunks.get(key) ?? [];
    for (const [from, to, kind] of parts) {
      const p: number[] = [], { position: v, index } = soup;
      for (let i = from; i < to; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) { const m = index[i + a]! * 3, n = index[i + b]! * 3; p.push(v[m]!, v[m + 1]! + 0.02, v[m + 2]!, v[n]!, v[n + 1]! + 0.02, v[n + 2]!); }
      if (p.length) made.push(this.lines(p, kind));
    }
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    if (Number.isFinite(cz) && !this.chunks.has(key)) {
      const s = this.size, x = this.origin[0] + cx * s, z = this.origin[1] + cz * s, c = [[x, z], [x + s, z], [x + s, z + s], [x, z + s]] as const, p: number[] = [];
      c.forEach(([ax, az], i) => { const [bx, bz] = c[(i + 1) % 4]!; for (const y of [0, 90]) p.push(ax, y, az, bx, y, bz); p.push(ax, 0, az, ax, 90, az); });
      made.push(this.lines(p, 'chunk'));
    }
    this.group.add(...made);
    this.chunks.set(key, made);
  }

  keep(keys: { has(key: string): boolean }): void {
    for (const [key, made] of this.chunks) if (!keys.has(key)) { for (const m of made) { this.group.remove(m); (m as THREE.LineSegments).geometry.dispose(); } this.chunks.delete(key); }
  }
}
