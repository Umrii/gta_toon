import * as THREE from 'three';
import { MeshBuffer } from '../geometry/MeshBuffer';
import { EdgeFrame, box, pediment, recessedPanel } from './facadeGeometry';
import type { WindowKitId } from './profiles';

/**
 * Reusable window kits, drawn with instancing. Each kit is modelled once in a local frame
 * (x along the wall, y up, z out of the wall) for a nominal opening with its bottom-centre at the
 * origin. Instances scale it to the actual opening. The wall reveals are part of the merged wall
 * geometry, so kits only hold what sits in front of or inside the opening.
 *
 * Parts are split by material so they share the scene's palette materials:
 * - surround: stone architraves, sills, lintels, pediments (tinted per instance with trim colour);
 * - sash: painted frames and glazing bars (tinted per instance with joinery colour);
 * - glass: the pane (tinted per instance).
 */
export type KitPart = 'surround' | 'sash' | 'glass';
export const KIT_PARTS: readonly KitPart[] = ['surround', 'sash', 'glass'];

export interface WindowKit {
  readonly key: string;
  readonly id: WindowKitId;
  /** Nominal opening size the geometry was modelled at. */
  readonly width: number;
  readonly height: number;
  readonly parts: ReadonlyMap<KitPart, THREE.BufferGeometry>;
}

const NOMINAL_HEIGHT: Record<WindowKitId, number> = { classical: 2.2, classical_pediment: 2.5, plain: 1.8 };

export function kitKey(id: WindowKitId, width: number, recess: number): string {
  return `${id}:${width.toFixed(2)}:${recess.toFixed(2)}`;
}

export function buildWindowKit(id: WindowKitId, width: number, recess: number): WindowKit {
  const W = width, H = NOMINAL_HEIGHT[id], hw = W / 2;
  const f = EdgeFrame.LOCAL;
  const white = new THREE.Color(1, 1, 1);
  const surround = new MeshBuffer(), sash = new MeshBuffer(), glass = new MeshBuffer();

  // --- stone surround ---
  if (id === 'plain') {
    box(surround, f, -hw - 0.1, hw + 0.1, -0.1, 0, 0, 0.1, white, white); // sill
    box(surround, f, -hw - 0.12, hw + 0.12, H, H + 0.22, 0, 0.035, white, white); // lintel
  } else {
    const a = 0.16; // architrave width
    box(surround, f, -hw - a, -hw, 0, H, 0, 0.07, white, white);
    box(surround, f, hw, hw + a, 0, H, 0, 0.07, white, white);
    box(surround, f, -hw - a, hw + a, H, H + a, 0, 0.07, white, white);
    box(surround, f, -hw - 0.14, hw + 0.14, -0.13, 0, 0, 0.15, white, white); // sill
    if (id === 'classical') {
      box(surround, f, -hw - a - 0.08, hw + a + 0.08, H + a, H + a + 0.14, 0, 0.16, white, white); // hood moulding
    } else {
      box(surround, f, -hw - a, hw + a, H + a, H + a + 0.18, 0, 0.08, white, white); // frieze
      box(surround, f, -hw - a - 0.1, hw + a + 0.1, H + a + 0.18, H + a + 0.28, 0, 0.17, white, white); // cornice
      pediment(surround, f, -hw - a - 0.1, hw + a + 0.1, H + a + 0.28, 0.34, 0, 0.17, white, white);
    }
  }

  // --- painted sash frames inside the recess ---
  const o0 = -recess, o1 = -recess + 0.06, s = 0.07;
  box(sash, f, -hw, -hw + s, 0, H, o0, o1, white, white);
  box(sash, f, hw - s, hw, 0, H, o0, o1, white, white);
  box(sash, f, -hw + s, hw - s, 0, 0.09, o0, o1, white, white);
  box(sash, f, -hw + s, hw - s, H - s, H, o0, o1, white, white);
  box(sash, f, -hw + s, hw - s, H * 0.5 - 0.035, H * 0.5 + 0.035, o0, o1 + 0.03, white, white); // meeting rail
  const bar = 0.022, bo0 = o0 + 0.005, bo1 = o1 - 0.01;
  const vBars = id === 'plain' ? [0] : [-W / 6, W / 6];
  for (const u of vBars) box(sash, f, u - bar, u + bar, 0.09, H - s, bo0, bo1, white, white);
  if (id !== 'plain') {
    for (const t of [0.25, 0.75]) box(sash, f, -hw + s, hw - s, H * t - bar, H * t + bar, bo0, bo1, white, white);
  }

  // --- glass pane at the back of the recess ---
  recessedPanel(glass, f, { u0: -hw, u1: hw, y0: 0, y1: H }, recess + 0.005, white, white);

  const parts = new Map<KitPart, THREE.BufferGeometry>([
    ['surround', surround.toGeometry()],
    ['sash', sash.toGeometry()],
    ['glass', glass.toGeometry()],
  ]);
  return { key: kitKey(id, width, recess), id, width: W, height: H, parts };
}

/** Column-major instance matrix placing a kit at an opening on an edge frame. */
export function kitMatrix(f: EdgeFrame, kit: WindowKit, u0: number, u1: number, y0: number, y1: number, out: number[]): void {
  const sx = (u1 - u0) / kit.width, sy = (y1 - y0) / kit.height;
  const p = f.at((u0 + u1) / 2, y0, 0);
  // Keep the basis right-handed (t x up = n): a mirrored instance would flip triangle winding.
  // Kits are symmetric about x = 0, so mirroring along the wall is invisible.
  const handed = -f.tz * f.nx + f.tx * f.nz >= 0 ? 1 : -1;
  out.push(
    f.tx * sx * handed, 0, f.tz * sx * handed, 0,
    0, sy, 0, 0,
    f.nx, 0, f.nz, 0,
    p.x, p.y, p.z, 1,
  );
}
