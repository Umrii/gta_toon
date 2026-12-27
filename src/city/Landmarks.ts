import * as THREE from 'three';
import type { GreysMonumentHero, TyneBridgeHero } from './types';

/**
 * Placeholder hero landmarks built from published dimensions. These are
 * silhouette stand-ins until bespoke Blender models replace them; they are
 * not measured reconstructions.
 */

/** Tyne Bridge: two parabolic arch ribs (upper/lower chords with lacing), cross-bracing and hangers. */
export function buildTyneBridge(hero: TyneBridgeHero, disposables: { dispose(): void }[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'TyneBridgePlaceholder';
  const steel = new THREE.MeshStandardMaterial({ color: 0x3f6b4c, roughness: 0.55, metalness: 0.35 });
  disposables.push(steel);

  const span = hero.arch_span_m;
  const crownY = hero.water_y + hero.overall_height_above_river_m;
  const springY = crownY - hero.arch_rise_m;
  const ribOffset = hero.deck_width_m / 2 + 0.8;
  const chordDepthAtSpring = 7;
  const chordDepthAtCrown = 3.5;
  const segments = 48;

  const arch = (s: number) => springY + hero.arch_rise_m * (1 - (2 * s / span) ** 2);
  const depth = (s: number) => chordDepthAtCrown + (chordDepthAtSpring - chordDepthAtCrown) * (2 * Math.abs(s) / span);

  const memberGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
  memberGeo.translate(0, 0.5, 0);
  disposables.push(memberGeo);
  const members: THREE.Matrix4[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const addMember = (a: THREE.Vector3, b: THREE.Vector3, radius: number) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 0.01) return;
    const q = new THREE.Quaternion().setFromUnitVectors(up, dir.normalize());
    members.push(new THREE.Matrix4().compose(a, q, new THREE.Vector3(radius, len, radius)));
  };

  for (const side of [-1, 1]) {
    const lateral = side * ribOffset;
    const upper: THREE.Vector3[] = [];
    const lower: THREE.Vector3[] = [];
    for (let k = 0; k <= segments; k++) {
      const s = -span / 2 + (span * k) / segments;
      upper.push(new THREE.Vector3(s, arch(s), lateral));
      lower.push(new THREE.Vector3(s, arch(s) - depth(s), lateral));
    }
    for (const chord of [upper, lower]) {
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(chord), 96, 0.9, 8, false);
      disposables.push(tube);
      group.add(new THREE.Mesh(tube, steel));
    }
    for (let k = 0; k <= segments; k += 2) {
      addMember(lower[k]!, upper[k]!, 0.35);
      if (k + 2 <= segments) addMember(lower[k]!, upper[k + 2]!, 0.3);
    }
    // Hangers from the lower chord down to the deck where the arch is above it.
    for (let k = 2; k < segments; k += 2) {
      const p = lower[k]!;
      if (p.y > hero.deck_y + 2) addMember(new THREE.Vector3(p.x, hero.deck_y, lateral), p, 0.18);
    }
  }
  // Cross-bracing between ribs over the deck.
  for (let k = 4; k <= segments - 4; k += 4) {
    const s = -span / 2 + (span * k) / segments;
    const y = arch(s);
    if (y - depth(s) < hero.deck_y + 6) continue;
    addMember(new THREE.Vector3(s, y, -ribOffset), new THREE.Vector3(s, y, ribOffset), 0.3);
    addMember(new THREE.Vector3(s, y - depth(s), -ribOffset), new THREE.Vector3(s, y, ribOffset), 0.22);
  }
  const instanced = new THREE.InstancedMesh(memberGeo, steel, members.length);
  members.forEach((m, i) => instanced.setMatrixAt(i, m));
  instanced.instanceMatrix.needsUpdate = true;
  group.add(instanced);

  group.position.set(hero.x, 0, hero.z);
  // Local +x is the bridge axis; hero.angle is the axis angle in the x/z plane.
  group.rotation.y = -hero.angle;
  group.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return group;
}

/** Grey's Monument: plinth (unverified size), fluted-column stand-in, capital and statue block. */
export function buildGreysMonument(hero: GreysMonumentHero, disposables: { dispose(): void }[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'GreysMonumentPlaceholder';
  const stone = new THREE.MeshStandardMaterial({ color: 0xc8b48c, roughness: 0.85 });
  const portland = new THREE.MeshStandardMaterial({ color: 0xe0dccf, roughness: 0.8 });
  disposables.push(stone, portland);
  const plinthW = hero.plinth_width_m_unverified;
  const plinthH = hero.plinth_height_m_unverified;
  const statueH = hero.statue_height_m;
  const capitalH = 2;
  const columnH = hero.total_height_m - plinthH - capitalH - statueH;
  const r = hero.column_diameter_m / 2;

  const parts: [THREE.BufferGeometry, THREE.Material, number][] = [
    [new THREE.BoxGeometry(plinthW + 2, 1, plinthW + 2), stone, 0.5],
    [new THREE.BoxGeometry(plinthW, plinthH - 1, plinthW), stone, 1 + (plinthH - 1) / 2],
    [new THREE.CylinderGeometry(r * 0.92, r, columnH, 20), stone, plinthH + columnH / 2],
    [new THREE.BoxGeometry(r * 2.6, capitalH, r * 2.6), stone, plinthH + columnH + capitalH / 2],
    [new THREE.CylinderGeometry(0.7, 0.9, statueH, 10), portland, plinthH + columnH + capitalH + statueH / 2],
  ];
  for (const [geo, mat, y] of parts) {
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.position.set(hero.x, hero.y - 0.2, hero.z);
  return group;
}
