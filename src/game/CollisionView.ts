import * as THREE from 'three';
import type { TriangleSoup } from '../city/stream/protocol';
import type { WaterRecord } from '../city/types';
import type { SolidKind, SolidShape } from './Physics';

const COLOURS = { terrain: 0x57c26a, street: 0x4aa8ff, building: 0xff9f43, bridge: 0xffe14a, landmark: 0xd96bff, chunk: 0xffffff, water: 0xff3b3b } as const;
export type CollisionKind = keyof typeof COLOURS;
/** Shapes that move or are boxes; drawn over the models so a collider can be compared with the body inside it. */
export const SOLID_COLOURS: Readonly<Record<SolidKind, number>> = { player: 0x00e5ff, person: 0xff2fa8, dog: 0xb6ff2e, furniture: 0xffffff };

/**
 * Development only: draws what the player can actually stand on or bump into, straight from the arrays given to the
 * physics engine. White boxes are the loaded collision chunks; red lines are the water edges where the floor must end.
 * The player is cyan, people pink, dogs lime and street furniture white, read back from the engine every frame.
 */
export class CollisionView {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<string, THREE.Object3D[]>();
  private readonly materials = Object.fromEntries(Object.entries(COLOURS).map(([k, color]) => [k, new THREE.LineBasicMaterial({ color, transparent: true, opacity: k === 'building' ? 0.35 : 0.75, depthTest: true })])) as Record<CollisionKind, THREE.LineBasicMaterial>;

  private readonly solids = Object.fromEntries(Object.entries(SOLID_COLOURS).map(([k, color]) => { const l = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: k === 'furniture' ? 0.45 : 0.95 })); l.name = `collision:${k}`; l.frustumCulled = false; l.renderOrder = 10; return [k, l]; })) as unknown as Record<SolidKind, THREE.LineSegments>;

  constructor(private readonly origin: readonly [number, number], private readonly size: number, water: readonly WaterRecord[]) {
    this.group.name = 'collision-view';
    this.group.visible = false;
    const p: number[] = [];
    for (const w of water) for (const r of w.p) for (let i = 0; i < r.length; i += 2) p.push(r[i]!, w.y + 0.3, r[i + 1]!, r[(i + 2) % r.length]!, w.y + 0.3, r[(i + 3) % r.length]!);
    this.group.add(this.lines(p, 'water'), ...Object.values(this.solids));
  }

  /** Redraw the moving shapes. Call only while the view is visible. */
  showSolids(shapes: readonly SolidShape[]): void {
    const p: Record<SolidKind, number[]> = { player: [], person: [], dog: [], furniture: [] };
    for (const s of shapes) outline(s, p[s.kind]);
    for (const k of Object.keys(p) as SolidKind[]) {
      const g = this.solids[k].geometry, old = g.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!old || old.array.length < p[k].length) { g.dispose(); this.solids[k].geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(300, p[k].length * 2)), 3)); }
      const at = this.solids[k].geometry, a = at.getAttribute('position') as THREE.BufferAttribute;
      (a.array as Float32Array).set(p[k]);
      a.needsUpdate = true;
      at.setDrawRange(0, p[k].length / 3);
    }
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

/** Rings round an upright rounded box, or a capsule, and lines joining them. */
function outline(s: SolidShape, out: number[]): void {
  const [hx, hy, hz] = s.half, r = s.round, q = new THREE.Quaternion(s.q.x, s.q.y, s.q.z, s.q.w), v = new THREE.Vector3(), n = r > 0 ? 4 : 1;
  const ring = (inset: number, y: number): [number, number, number][] => {
    const pts: [number, number, number][] = [], c = Math.max(0, r - inset);
    for (const [sx, sz, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const) for (let i = 0; i <= (r > 0 ? n : 0); i++) {
      const a = (a0 + i / n) * Math.PI / 2;
      v.set(sx * (hx - r) + Math.cos(a) * c, y, sz * (hz - r) + Math.sin(a) * c).applyQuaternion(q);
      pts.push([v.x + s.x, v.y + s.y, v.z + s.z]);
    }
    return pts;
  };
  const rings = r > 0 ? [ring(r * 0.7, -hy + r * 0.05), ring(r * 0.3, -hy + r * 0.29), ring(0, -hy + r), ring(0, 0), ring(0, hy - r), ring(r * 0.3, hy - r * 0.29), ring(r * 0.7, hy - r * 0.05)] : [ring(0, -hy), ring(0, hy)];
  rings.forEach((g, k) => g.forEach((a, i) => { out.push(...a, ...g[(i + 1) % g.length]!); if (k && i % Math.max(1, n / 2) === 0) out.push(...rings[k - 1]![i]!, ...a); }));
}
