import type { Actor } from './Actor';
import type { Party } from './Party';
import { Pedestrian } from './Pedestrian';
import type { Dog } from './Dog';
import { dogSolid, gapTo, personSolid, solid, type Gap, type Solid } from './Solid';

/** The player's place: feet position and body radius. */
export interface Walker { readonly x: number; readonly y: number; readonly z: number; readonly radius: number }

/**
 * Solid from this close to the player, and until this far: over a second's running apart at their fastest, and the
 * list is brought up to date every fixed step, so nobody can be reached before they are solid.
 */
export const SOLID_NEAR = 12, SOLID_FAR = 15;
/** Nobody moves closer to the player than this. The player's own controller keeps 3 cm. */
const CLEAR = 0.03;
/** Deeper than this can only follow a jump on the map; they stay soft and step apart first. */
const DEEP = -0.08;
const PART_SPEED = 1.4;

/** Chooses who is solid around the player, and makes sure that none of them moves into the player. */
export class SolidCrowd {
  private readonly pool: Solid[] = [];
  private readonly held = new Set<string>();
  private readonly before = solid();
  private readonly gap: Gap = { d: 0, nx: 0, nz: 0 };
  private readonly list: Solid[] = [];

  /**
   * `k` is how far the drawn pose is between the last two simulation steps, and `k0` how far it was one fixed step
   * ago. The result is reused by the next call.
   */
  update(parties: Iterable<Party>, p: Walker, k: number, k0: number, dt: number): readonly Solid[] {
    this.list.length = 0;
    for (const party of parties) {
      for (const m of party.members) this.consider(m, p, k, k0, dt);
      if (party.dog) this.consider(party.dog, p, k, k0, dt);
    }
    this.held.clear();
    for (const s of this.list) this.held.add(s.id);
    return this.list;
  }

  clear(): void { this.held.clear(); this.list.length = 0; }

  private consider(a: Pedestrian | Dog, p: Walker, k: number, k0: number, dt: number): void {
    const d = Math.hypot(a.x - p.x, a.z - p.z);
    if (d > (this.held.has(a.id) ? SOLID_FAR : SOLID_NEAR) || Math.abs(a.y - p.y) > 2.2) return;
    const s = (this.pool[this.list.length] ??= solid()), fill = (at: number, out: Solid): Solid => (a instanceof Pedestrian ? personSolid(a, at, out) : dogSolid(a, at, out));
    fill(k, s);
    if (d < 2.2) {
      const g = gapTo(s, p.x, p.z, p.radius, this.gap);
      if (g.d < CLEAR) {
        const now = g.d, { nx, nz } = g, was = gapTo(fill(k0, this.before), p.x, p.z, p.radius, this.gap).d;
        if (now < DEEP) {
          const step = Math.min(PART_SPEED * dt, CLEAR - now);
          if (!(a instanceof Pedestrian && a.fixed)) shift(a, -nx * step, -nz * step);
          return;
        }
        const most = Math.min(CLEAR, was + PART_SPEED * dt); // closes a small overlap gently
        if (now < most) {
          // Getting up or sitting down follows a set line, so it waits; anyone else slides past.
          if (a instanceof Pedestrian && a.fixed) a.hold(k0); else shift(a, -nx * (most - now), -nz * (most - now));
          fill(k, s);
        }
      }
    }
    this.list.push(s);
  }
}

function shift(a: Actor, x: number, z: number): void { a.x += x; a.px += x; a.z += z; a.pz += z; }
