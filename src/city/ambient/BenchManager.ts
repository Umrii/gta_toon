import type { PropRecord } from '../types';
import { headingOf, type Ground, type PedestrianFile } from './AmbientTypes';

/** Where a seated figure's root goes on the Blender bench: ahead of the backrest, half a metre either side of the middle. */
export const SEAT_FORWARD = -0.05, SEAT_SIDE = 0.42;
/** The feet stay put while sitting down, so the body moves back by the length of a thigh. */
export const SIT_BACK = 0.42;

export interface Seat {
  readonly bench: number;
  readonly side: 0 | 1;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Faces away from the backrest. */
  readonly h: number;
  readonly fx: number;
  readonly fz: number;
  readonly lift: number;
}
export interface BenchPlace { readonly i: number; readonly prop: number; readonly x: number; readonly z: number; readonly edge: number; readonly at: number; readonly seats: readonly [Seat, Seat] }

/** Seats on the mapped benches, and who has them. */
export class BenchManager {
  readonly benches: readonly BenchPlace[];
  private readonly taken = new Map<string, number>();

  constructor(file: PedestrianFile, props: readonly PropRecord[], ground: Ground) {
    this.benches = file.benches.flatMap(([prop, lift, edge, at], i) => {
      const p = props[prop];
      if (!p || p.k !== 'bench' || edge < 0) return [];
      const fx = Math.cos(p.r), fz = Math.sin(p.r), base = ground.sample(p.x, p.z) + lift;
      const seat = (side: 0 | 1): Seat => {
        const o = side ? SEAT_SIDE : -SEAT_SIDE;
        return { bench: i, side, x: p.x + fx * SEAT_FORWARD - fz * o, y: base, z: p.z + fz * SEAT_FORWARD + fx * o, h: headingOf(fx, fz), fx, fz, lift };
      };
      return [{ i, prop, x: p.x, z: p.z, edge, at, seats: [seat(0), seat(1)] as const }];
    });
  }

  free(b: BenchPlace): Seat[] { return b.seats.filter((s) => !this.taken.has(`${s.bench}:${s.side}`)); }

  /** Take `n` seats together, or none. */
  reserve(b: BenchPlace, n: number, who: number): Seat[] | null {
    const free = this.free(b);
    if (free.length < n) return null;
    const got = free.slice(0, n);
    for (const s of got) this.taken.set(`${s.bench}:${s.side}`, who);
    return got;
  }

  release(s: Seat, who: number): void { if (this.taken.get(`${s.bench}:${s.side}`) === who) this.taken.delete(`${s.bench}:${s.side}`); }
  get occupied(): number { return this.taken.size; }
}
