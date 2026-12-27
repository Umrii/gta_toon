import type { NavEdge, PedestrianNavigation } from './PedestrianNavigation';
import { Rng } from './random';

/** A place where a party belongs. The same place always has the same people. */
export interface Slot { readonly id: string; readonly edge: number; readonly at: number; readonly x: number; readonly z: number; readonly bench?: number }

interface Offer { readonly density: number; readonly people: number; readonly points: readonly [number, number][]; readonly slots: readonly (Slot & { readonly lot: number })[] }

/** Average people per party, for turning people per 100 m into parties. */
const PARTY_SIZE = 1.5;

/**
 * Works out who should be around a point. Slots come from the network's street-by-street density and have stable ids,
 * so who lives where is repeatable; `session` moves them along their street, so they are not frozen in one place.
 */
export class AmbientSpawner {
  private readonly offers = new Map<number, Offer>();

  constructor(private readonly nav: PedestrianNavigation, private readonly seed: string, private readonly session: string) {}

  /** What an edge offers at normal density: people, sample points along it, and its slots. Worked out once per edge. */
  private offer(e: NavEdge, density: number): Offer {
    const known = this.offers.get(e.i);
    if (known && known.density === density) return known;
    const people = (e.length / 100) * e.people * breadth(e) * density, want = people / PARTY_SIZE, r = new Rng(`${this.seed}:${e.i}`), n = Math.floor(want) + (r.next() < want % 1 ? 1 : 0), slots: (Slot & { lot: number })[] = [];
    for (let k = 0; k < n; k++) {
      const lot = r.next(), id = `${e.i}:${k}`, at = ((k + new Rng(`${this.session}:${id}`).next()) / n) * e.length, [x, z] = pointAt(e, at);
      slots.push({ id, edge: e.i, at, x, z, lot });
    }
    const made = { density, people, points: [0, 1, 2, 3, 4].map((k) => pointAt(e, (e.length * k) / 4)), slots };
    this.offers.set(e.i, made);
    return made;
  }

  /** Slots within `radius`, thinned evenly when there would be more than `cap` people. */
  slots(x: number, z: number, radius: number, density: number, cap: number): Slot[] {
    const near = this.nav.near(x, z, radius).filter((e) => e.people > 0 && e.kind !== 'x' && e.kind !== 'm').map((e) => this.offer(e, density));
    const expected = near.reduce((n, o) => n + o.people * o.points.reduce((s, [px, pz]) => s + closeness(Math.hypot(px - x, pz - z), radius) / 5, 0), 0), keep = Math.min(1, cap / Math.max(1, expected));
    return near.flatMap((o) => o.slots.filter((s) => s.lot < keep * closeness(Math.hypot(s.x - x, s.z - z), radius)));
  }
}

/** The streets around the viewer are filled first; nobody belongs outside the radius. */
const closeness = (d: number, r: number): number => (d >= r ? 0 : 1.9 - (1.55 * d) / r);

/** One line through a square or a wide pedestrian street stands for all the paving either side of it. */
function breadth(e: NavEdge): number {
  let c = 0;
  for (let k = 3; k < e.pts.length; k += 4) c += e.pts[k]!;
  return Math.min(3.2, Math.max(1, c / (e.pts.length / 4) / 1.3));
}

function pointAt(e: NavEdge, t: number): [number, number] {
  let i = 0;
  while (i + 2 < e.at.length && e.at[i + 1]! < t) i++;
  const u = Math.min(1, Math.max(0, (t - e.at[i]!) / Math.max(1e-6, e.at[i + 1]! - e.at[i]!)));
  return [e.pts[i * 4]! + (e.pts[i * 4 + 4]! - e.pts[i * 4]!) * u, e.pts[i * 4 + 1]! + (e.pts[i * 4 + 5]! - e.pts[i * 4 + 1]!) * u];
}
