import { Actor } from './Actor';
import { angleTo, clamp, facing, headingOf, PLAYER, type Body } from './AmbientTypes';
import type { Rng } from './random';

const HOP = 0.32;

class Pigeon extends Actor {
  state: 'stand' | 'peck' | 'walk' | 'hop' | 'fly' = 'stand';
  timer = 0;
  aim = 0;
  /** Waiting to take off, seconds; negative when not leaving. */
  leaving = -1;
  flight: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; t: number; time: number; up: number; bow: number } | null = null;
}

/** A few pigeons that belong to one patch of paving, and fly off together when startled. */
export class PigeonFlock {
  readonly birds: Pigeon[] = [];
  spot: number;
  private calm = 0;

  constructor(readonly home: number, private readonly rng: Rng, n: number, looks: number, private readonly spots: readonly (readonly [number, number, number, readonly number[]])[], private readonly floor: (x: number, z: number) => number) {
    this.spot = home;
    for (let i = 0; i < n; i++) {
      const b = new Pigeon(rng.int(looks), 'idle', rng.range(0, 8)), [x, z] = this.landing();
      b.place(x, floor(x, z), z, rng.range(-3, 3));
      b.timer = rng.range(0.2, 4);
      this.birds.push(b);
    }
    this.calm = rng.range(40, 160);
  }

  get x(): number { return this.spots[this.spot]![0]; }
  get z(): number { return this.spots[this.spot]![1]; }

  private landing(): [number, number] {
    const [x, z, r] = this.spots[this.spot]!, a = this.rng.range(0, 2 * Math.PI), d = Math.sqrt(this.rng.next()) * (r - 0.4) * 0.8;
    return [x + Math.cos(a) * d, z + Math.sin(a) * d];
  }

  private flush(): void {
    const next = this.spots[this.spot]![3];
    if (next.length) this.spot = this.rng.pick(next);
    this.calm = this.rng.range(60, 200);
    for (const b of this.birds) if (b.state !== 'fly') b.leaving = this.rng.range(0, 0.7);
  }

  step(dt: number, bodies: readonly Body[]): void {
    this.calm -= dt;
    let startled = this.calm <= 0;
    for (const b of this.birds) {
      b.remember();
      b.animate(dt);
      if (b.state === 'fly') { this.fly(b, dt); continue; }
      if (b.leaving >= 0) { b.leaving -= dt; if (b.leaving < 0) this.takeOff(b); continue; }
      let threat: Body | null = null, near = 1.5;
      for (const q of bodies) {
        const d = Math.hypot(q.x - b.x, q.z - b.z);
        if (d < (q.party === PLAYER ? (q.speed > 3 ? 5 : q.speed > 0.4 ? 1.9 : 1.1) : q.speed > 2 ? 1.9 : 0.55)) startled = true;
        if (d < near && q.speed > 0.2) { near = d; threat = q; }
      }
      b.timer -= dt;
      if (threat) { b.aim = headingOf(b.x - threat.x, b.z - threat.z); if (b.state !== 'hop') { b.state = near < 0.95 ? 'hop' : 'walk'; b.timer = near < 0.95 ? HOP : 0.8; } }
      if (b.timer <= 0) this.choose(b);
      if (b.state === 'walk' || b.state === 'hop') {
        b.h += clamp(angleTo(b.h, b.aim), -5 * dt, 5 * dt);
        const v = b.state === 'hop' ? 1.5 : threat ? 0.75 : 0.32, [fx, fz] = facing(b.h);
        b.x += fx * v * dt; b.z += fz * v * dt;
        b.play('walk', { rate: v / 0.32 });
      } else b.play(b.state === 'peck' ? 'peck' : 'idle', { fade: 0.2 });
      const g = this.floor(b.x, b.z);
      b.y = b.state === 'hop' ? g + Math.sin(clamp(1 - b.timer / HOP, 0, 1) * Math.PI) * 0.11 : g;
      b.pitch = b.roll = 0;
    }
    if (startled) this.flush();
  }

  private choose(b: Pigeon): void {
    const u = this.rng.next(), out = Math.hypot(b.x - this.x, b.z - this.z), r = this.spots[this.spot]![2] - 0.5;
    b.state = out > r ? 'walk' : u < 0.42 ? 'peck' : u < 0.7 ? 'walk' : u < 0.76 ? 'hop' : 'stand';
    b.timer = b.state === 'peck' ? this.rng.range(1.5, 5) : b.state === 'walk' ? this.rng.range(0.8, 3) : b.state === 'hop' ? HOP : this.rng.range(0.8, 3.5);
    b.aim = out > r ? headingOf(this.x - b.x, this.z - b.z) : b.h + this.rng.range(-1.6, 1.6);
  }

  private takeOff(b: Pigeon): void {
    const [x1, z1] = this.landing(), d = Math.hypot(x1 - b.x, z1 - b.z);
    b.state = 'fly';
    b.flight = { x0: b.x, y0: b.y, z0: b.z, x1, y1: this.floor(x1, z1), z1, t: 0, time: Math.max(2.4, d / 8.5), up: this.rng.range(4, 6) + d * 0.05, bow: this.rng.range(-0.16, 0.16) };
  }

  private fly(b: Pigeon, dt: number): void {
    const f = b.flight!, dx = f.x1 - f.x0, dz = f.z1 - f.z0, d = Math.hypot(dx, dz) || 1;
    f.t = Math.min(1, f.t + dt / f.time);
    const u = f.t * f.t * (3 - 2 * f.t), arc = Math.sin(Math.PI * Math.pow(u, 0.8)), bow = Math.sin(Math.PI * u) * f.bow * d;
    // Somewhere to go even when the way back is to the same patch: a short circuit overhead.
    const loop = d < 12 ? Math.sin(Math.PI * u) * 7 : 0, a = u * 2 * Math.PI;
    const x = f.x0 + dx * u + (dz / d) * bow + Math.sin(a) * loop, z = f.z0 + dz * u - (dx / d) * bow + (1 - Math.cos(a)) * loop * 0.5, y = f.y0 + (f.y1 - f.y0) * u + arc * f.up;
    const vx = x - b.x, vz = z - b.z, vy = y - b.y;
    if (Math.hypot(vx, vz) > 0.02) { const turn = angleTo(b.h, headingOf(vx, vz)); b.h += clamp(turn, -6 * dt, 6 * dt); b.roll += (clamp(turn * 1.2, -0.8, 0.8) - b.roll) * Math.min(1, dt * 5); }
    b.pitch += (clamp(Math.atan2(vy, Math.hypot(vx, vz) + 1e-3), -0.7, 0.9) - b.pitch) * Math.min(1, dt * 6);
    b.x = x; b.y = y; b.z = z;
    b.play(f.t > 0.55 && f.t < 0.86 ? 'glide' : 'flap', { fade: 0.15, rate: f.t < 0.2 ? 1.5 : 1.1 });
    if (f.t >= 1) { b.state = 'stand'; b.flight = null; b.timer = this.rng.range(0.5, 2.5); b.play('idle', { fade: 0.15 }); b.pitch = b.roll = 0; }
  }
}

export type Vec = [number, number, number];
/** A closed smooth curve through the loop's points. `u` counts points; the tangent is per point. */
export function loopPoint(p: readonly number[], u: number, out: Vec, tangent: Vec): void {
  const n = p.length / 3, i = Math.floor(u), t = u - i, at = (k: number, c: number): number => p[((((i + k) % n) + n) % n) * 3 + c]!;
  for (let c = 0; c < 3; c++) {
    const a = at(-1, c), b = at(0, c), d = at(1, c), e = at(2, c);
    out[c] = 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
    tangent[c] = 0.5 * (d - a + 2 * (2 * a - 5 * b + 4 * d - e) * t + 3 * (3 * b - a - 3 * d + e) * t * t);
  }
}

export interface PerchPlace { readonly i: number; readonly x: number; readonly y: number; readonly z: number; readonly h: number; readonly at: number }

/** A gull: rides its flight loop, and now and then comes down to a perch beside it. */
export class Gull extends Actor {
  state: 'loop' | 'down' | 'perch' | 'up' = 'loop';
  u: number;
  perch: PerchPlace | null = null;
  private timer: number;
  private flapping = 0;
  private leg = { p0: [0, 0, 0] as Vec, v0: [0, 0, 0] as Vec, p1: [0, 0, 0] as Vec, v1: [0, 0, 0] as Vec, t: 0, time: 1 };
  private readonly off: Vec;
  private readonly speed: number;
  private readonly p: Vec = [0, 0, 0];
  private readonly v: Vec = [0, 0, 0];

  constructor(look: number, readonly loop: number, private readonly path: readonly number[], private readonly rng: Rng, private readonly taken: Set<number>, private readonly perches: readonly PerchPlace[], u: number) {
    super(look, 'glide', rng.range(0, 3));
    this.u = u;
    this.off = [rng.range(-4, 4), rng.range(0, 4.5), rng.range(-4, 4)];
    this.speed = rng.range(8, 10.5);
    this.timer = rng.range(8, 70);
    this.onLoop(this.p, this.v);
    this.place(this.p[0], this.p[1], this.p[2], headingOf(this.v[0], this.v[2]));
  }

  /** Position and velocity (m/s) on the loop. */
  private onLoop(p: Vec, v: Vec, u = this.u): number {
    loopPoint(this.path, u, p, v);
    const l = Math.hypot(...v) || 1;
    for (let c = 0; c < 3; c++) { p[c] = p[c]! + this.off[c]! + (c === 1 ? Math.sin(u * 0.9 + this.off[0]) * 0.8 : Math.sin(u * 0.7 + this.off[c]!) * 1.4); v[c] = (v[c]! / l) * this.speed; }
    return l;
  }

  sitNow(q: PerchPlace): void { this.taken.add(q.i); this.perch = q; this.state = 'perch'; this.timer = this.rng.range(15, 90); this.clip = this.last = 'idle'; this.place(q.x, q.y, q.z, q.h); }

  step(dt: number, bodies: readonly Body[]): void {
    this.remember();
    this.animate(dt);
    this.timer -= dt;
    if (this.state === 'perch') {
      const q = this.perch!;
      if (bodies.some((b) => b.party === PLAYER && Math.hypot(b.x - q.x, b.z - q.z) < 2.6)) this.timer = 0;
      this.play('idle', { fade: 0.2 });
      if (this.timer <= 0) {
        const [fx, fz] = facing(this.h);
        this.taken.delete(q.i);
        this.u = q.at + 2.2;
        const p1: Vec = [0, 0, 0], v1: Vec = [0, 0, 0];
        this.onLoop(p1, v1);
        this.fly([this.x, this.y, this.z], [fx * 5, 4, fz * 5], p1, v1, 'up');
      }
      return;
    }
    if (this.state === 'loop') {
      const l = this.onLoop(this.p, this.v);
      this.u += (this.speed / l) * dt;
      const n = this.path.length / 3;
      if (this.timer <= 0) {
        const q = this.perches.find((c) => !this.taken.has(c.i) && Math.abs((((c.at - (this.u % n)) % n) + n) % n - 0.6) < 0.5 && !bodies.some((b) => Math.hypot(b.x - c.x, b.z - c.z) < 3));
        if (q && this.rng.chance(0.3)) { this.taken.add(q.i); this.perch = q; const [fx, fz] = facing(q.h); this.fly([...this.p], [...this.v], [q.x, q.y, q.z], [fx * 1.2, -1.2, fz * 1.2], 'down'); }
      }
      this.steer(this.p, this.v, dt);
      return;
    }
    const g = this.leg;
    g.t = Math.min(1, g.t + dt / g.time);
    const t = g.t, h00 = 2 * t ** 3 - 3 * t ** 2 + 1, h10 = t ** 3 - 2 * t ** 2 + t, h01 = 1 - h00, h11 = t ** 3 - t ** 2, p = this.p, v = this.v;
    for (let c = 0; c < 3; c++) {
      p[c] = h00 * g.p0[c]! + h10 * g.time * g.v0[c]! + h01 * g.p1[c]! + h11 * g.time * g.v1[c]!;
      v[c] = ((6 * t * t - 6 * t) * (g.p0[c]! - g.p1[c]!)) / g.time + (3 * t * t - 4 * t + 1) * g.v0[c]! + (3 * t * t - 2 * t) * g.v1[c]!;
    }
    if (this.state === 'up' || t > 0.72) this.flapping = 0.5;
    this.steer(p, v, dt);
    if (t < 1) return;
    if (this.state === 'down') { const q = this.perch!; this.state = 'perch'; this.timer = this.rng.range(20, 80); this.x = q.x; this.y = q.y; this.z = q.z; this.h = q.h; this.pitch = this.roll = 0; this.play('idle', { fade: 0.2 }); } else { this.state = 'loop'; this.perch = null; this.timer = this.rng.range(25, 110); }
  }

  private fly(p0: Vec, v0: Vec, p1: Vec, v1: Vec, state: 'up' | 'down'): void {
    this.leg = { p0, v0, p1, v1, t: 0, time: Math.max(2.5, Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / 7) };
    this.state = state;
  }

  private steer(p: Vec, v: Vec, dt: number): void {
    const flat = Math.hypot(v[0], v[2]), turn = flat > 0.4 ? angleTo(this.h, headingOf(v[0], v[2])) : 0;
    this.h += clamp(turn, -3 * dt, 3 * dt);
    this.roll += (clamp((turn / dt) * 0.55, -0.85, 0.85) - this.roll) * Math.min(1, dt * 2);
    this.pitch += (clamp(Math.atan2(v[1], flat + 0.5), -0.6, 0.6) - this.pitch) * Math.min(1, dt * 3);
    this.x = p[0]; this.y = p[1]; this.z = p[2];
    this.flapping -= dt;
    if (this.flapping < -this.off[1] * 1.2 - 2.5 || (v[1] > 0.8 && this.flapping <= 0)) this.flapping = 1.4 + this.off[1] * 0.4;
    this.play(this.flapping > 0 ? 'flap' : 'glide', { fade: 0.35, rate: 0.85 });
  }
}
