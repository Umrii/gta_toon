import { headingOf, type Body, type Ground, type PedestrianFile } from './AmbientTypes';
import { Gull, PigeonFlock, type PerchPlace } from './BirdFlock';
import { GULL_LOOKS, PIGEON_LOOKS } from './looks';
import type { PedestrianNavigation } from './PedestrianNavigation';
import { Rng } from './random';

export interface BirdLimits { readonly pigeons: number; readonly gulls: number }
const PIGEON_RADIUS = 95, GULL_RADIUS = 380, PERCHED = 0.4;

/** Pigeons on paving and gulls along the river, around the viewer. */
export class BirdManager {
  readonly flocks = new Map<number, PigeonFlock>();
  readonly gulls = new Map<string, Gull>();
  private readonly perches: PerchPlace[][];
  private readonly taken = new Set<number>();
  private wait = 0;
  private readonly at = { x: Infinity, z: Infinity };

  constructor(private readonly file: PedestrianFile, private readonly nav: PedestrianNavigation, private readonly ground: Ground, private readonly seed: string, private readonly session: string) {
    this.perches = file.loops.map(() => []);
    file.perches.forEach(([x, y, z, dx, dz, loop, at], i) => this.perches[loop]?.push({ i, x, y, z, h: headingOf(dx, dz), at }));
  }

  get pigeons(): number { let n = 0; for (const f of this.flocks.values()) n += f.birds.length; return n; }

  step(dt: number, x: number, z: number, limits: BirdLimits, bodies: readonly Body[]): void {
    this.wait -= dt;
    const jump = Math.hypot(x - this.at.x, z - this.at.z) > 60;
    if (jump || this.wait <= 0) { this.wait = 0.7; this.at.x = x; this.at.z = z; this.populate(x, z, limits, jump); }
    for (const f of this.flocks.values()) f.step(dt, bodies);
    for (const g of this.gulls.values()) g.step(dt, bodies);
  }

  private populate(x: number, z: number, limits: BirdLimits, everywhere: boolean): void {
    const spots = this.file.pigeons;
    for (const [i, f] of this.flocks) if (Math.hypot(f.x - x, f.z - z) > PIGEON_RADIUS + 15) this.flocks.delete(i);
    const busy = new Set([...this.flocks.values()].map((f) => f.spot));
    const near = spots.map((s, i) => ({ i, d: Math.hypot(s[0] - x, s[1] - z) })).filter((s) => s.d < PIGEON_RADIUS && (everywhere || s.d > 45)).sort((a, b) => a.d - b.d);
    for (const { i } of near) {
      if (this.flocks.has(i) || busy.has(i)) continue;
      const rng = new Rng(`${this.seed}:pigeons:${i}`), n = 4 + rng.int(6);
      if (rng.chance(0.25) || this.pigeons + n > limits.pigeons) continue;
      const lift = this.liftAt(spots[i]![0], spots[i]![1]);
      this.flocks.set(i, new PigeonFlock(i, new Rng(`${this.session}:pigeons:${i}`), n, PIGEON_LOOKS.length, spots, (px, pz) => this.ground.sample(px, pz) + lift));
    }
    // The nearest loops fill first, so the birds that exist are the ones to be seen.
    const loops = this.file.loops.map((l, i) => { let d = Infinity; for (let k = 0; k < l.p.length; k += 3) d = Math.min(d, Math.hypot(l.p[k]! - x, l.p[k + 2]! - z)); return { l, i, d }; }).sort((a, b) => a.d - b.d);
    if (everywhere) for (const [id, g] of [...this.gulls]) if (loops.find((q) => q.i === g.loop)!.d > 200) this.drop(id, g);
    for (const { l, i, d } of loops) {
      const n = 3 + new Rng(`${this.seed}:gulls:${i}`).int(3);
      for (let k = 0; k < n; k++) {
        const id = `${i}:${k}`, g = this.gulls.get(id);
        if (d > GULL_RADIUS || limits.gulls <= 0) { if (g) this.drop(id, g); continue; }
        if (g || this.gulls.size >= limits.gulls) continue;
        const rng = new Rng(`${this.session}:gull:${id}`), len = l.p.length / 3, bird = new Gull(rng.int(GULL_LOOKS.length + 2) % GULL_LOOKS.length, i, l.p, rng, this.taken, this.perches[i]!, rng.range(0, len));
        const free = this.perches[i]!.filter((q) => !this.taken.has(q.i));
        if (free.length && rng.chance(PERCHED)) bird.sitNow(rng.pick(free));
        this.gulls.set(id, bird);
      }
    }
  }

  private liftAt(x: number, z: number): number {
    let best = 0.16, bd = 6;
    for (const e of this.nav.near(x, z, 6)) for (let k = 0; k < e.pts.length; k += 4) { const d = Math.hypot(e.pts[k]! - x, e.pts[k + 1]! - z); if (d < bd && e.kind !== 'd') { bd = d; best = e.pts[k + 2]!; } }
    return best;
  }

  private drop(id: string, g: Gull): void { if (g.perch) this.taken.delete(g.perch.i); this.gulls.delete(id); }
  clear(): void { this.flocks.clear(); for (const [id, g] of [...this.gulls]) this.drop(id, g); this.taken.clear(); this.at.x = Infinity; }
}
