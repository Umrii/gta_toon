import { clamp, headingOf, type PedestrianFile } from './AmbientTypes';
import type { BenchManager, BenchPlace, Seat } from './BenchManager';
import type { Dog } from './Dog';
import { Pedestrian, playerNear, room, type PedestrianWorld } from './Pedestrian';
import { pathPoint, type NavEdge, type PedestrianNavigation, type WalkPath } from './PedestrianNavigation';
import type { Rng } from './random';

export type Activity = 'chat' | 'phone' | 'look' | 'photo' | 'rail' | 'bench';
export interface PartyPlaces { readonly nav: PedestrianNavigation; readonly benches: BenchManager; readonly views: PedestrianFile['views'] }

/** Gap between friends side by side, and between rows. */
const ABREAST = 0.74, ROW = 1.0;
/** Shortest and longest walk to the next destination, metres. */
const TRIP = [70, 260] as const;
/** Seconds of standing face to face with the player before turning round. */
const TURN_BACK = 3.5;

/** Between one and four adults who share a route, keep formation, and stop together. */
export class Party {
  readonly members: Pedestrian[] = [];
  dog: Dog | null = null;
  path: WalkPath;
  state: 'walk' | 'stop' | 'bench' = 'walk';
  activity: Activity | null = null;
  private timer = 0;
  private turn = 0;
  private stop: { at: number; activity: Activity; bench?: BenchPlace; view?: PedestrianFile['views'][number] } | null = null;
  private readonly lane: number;
  private readonly here = pathPoint();
  private phoneUntil = 0;
  private clock = 0;
  readonly jogging: boolean;

  constructor(readonly id: number, readonly slot: string, readonly rng: Rng, private readonly places: PartyPlaces, path: WalkPath, jogging: boolean) {
    this.path = path;
    this.jogging = jogging;
    this.lane = rng.range(-0.8, 0.45);
  }

  get leader(): Pedestrian { return this.members[0]!; }
  get gait(): string { return this.jogging ? 'jog' : 'walk'; }

  /** Metres to the right of the path, and behind the leader, for each member. Friends fall into line where it is narrow. */
  formation(i: number, c: number): [number, number] {
    const n = this.members.length, r = room(c);
    if (n === 1) return [this.lane * r, 0];
    const wide = n === 3 && r > ABREAST * 1.15 ? 3 : 2, row = Math.floor(i / wide), inRow = Math.min(wide, n - row * wide), want = ((i % wide) - (inRow - 1) / 2) * ABREAST;
    const half = ((Math.min(wide, n) - 1) / 2) * ABREAST, open = clamp((r - half * 0.45) / (half * 0.5), 0, 1), lane = clamp(this.lane, -1, 1) * Math.max(0, r - half);
    return [lane + want * open, row * ROW * open + i * 0.95 * (1 - open)];
  }

  /** Choose somewhere to go: usually another street, sometimes a free bench or a river view. */
  plan(home?: { edge: number; at: number }): void {
    const { nav, benches, views } = this.places, rng = this.rng, me = this.leader, e = this.path.endEdge, t = this.path.endAt;
    const part = nav.part[nav.edges[e]!.a], reachable = (i: number): boolean => nav.part[nav.edges[i]!.a] === part, far = (x: number, z: number): number => Math.hypot(x - me.x, z - me.z);
    this.stop = null;
    const go = (to: number, at: number): boolean => {
      const p = nav.route(e, t, to, at, this.path.endForward);
      if (!p || p.length < 4 || p.length > 700) return false;
      this.path = p;
      for (const m of this.members) m.s = p.project(m.x, m.z, 0);
      return true;
    };
    if (home && reachable(home.edge) && go(home.edge, home.at)) return this.pauseOnTheWay();
    const n = this.members.length, wish = this.jogging ? 1 : rng.next();
    if (wish < 0.24 && n <= 2) {
      const near = benches.benches.filter((b) => reachable(b.edge) && far(b.x, b.z) < 170 && benches.free(b).length >= n), b = near.length ? rng.pick(near) : null;
      if (b && go(b.edge, b.at)) { this.stop = { at: this.path.length, activity: 'bench', bench: b }; return; }
    } else if (wish < 0.42 && n <= 3) {
      const near = views.filter((v) => reachable(v[5]) && far(v[0], v[1]) < 220), v = near.length ? rng.pick(near) : null;
      if (v && go(v[5], v[6])) { this.stop = { at: this.path.length, activity: 'rail', view: v }; return; }
    }
    for (let k = 0; k < 6; k++) {
      const to = this.destination(reachable);
      if (to && go(to.i, to.length * rng.range(0.2, 0.8))) return this.pauseOnTheWay();
    }
    // Nowhere better: turn round and walk back along the same edge.
    const edge = nav.edges[e]!;
    go(e, t > edge.length / 2 ? 0 : edge.length);
  }

  private destination(reachable: (i: number) => boolean): NavEdge | null {
    const { nav } = this.places, me = this.leader, joy = this.jogging || this.dog;
    let best: NavEdge | null = null, sum = 0;
    for (const q of nav.near(me.x, me.z, TRIP[1])) {
      const d = Math.hypot(q.x - me.x, q.z - me.z);
      if (d < TRIP[0] || d > TRIP[1] || q.kind === 'x' || q.kind === 'm' || !reachable(q.i)) continue;
      const w = q.length * (joy ? 0.4 + q.dogs * 1.5 + (q.river ? 3 : 0) : 0.15 + q.people);
      sum += w;
      if (this.rng.next() * sum < w) best = q;
    }
    return best;
  }

  private pauseOnTheWay(): void {
    const { rng, path } = this, n = this.members.length;
    if (this.jogging || path.length < 30 || !rng.chance(n > 1 ? 0.45 : 0.35)) return;
    for (let k = 0; k < 5; k++) {
      const at = rng.range(12, path.length - 8), p = path.at(at, this.here);
      if (!canStop(p.kind, p.c, n)) continue;
      this.stop = { at, activity: this.pause(p.c, n) };
      return;
    }
  }

  private pause(c: number, n: number): Activity {
    if (n > 1) return c > 1.0 || n === 2 ? (this.rng.chance(0.8) ? 'chat' : 'look') : 'look';
    return this.dog ? 'look' : this.rng.pick(['phone', 'phone', 'look', 'look', 'photo'] as const);
  }

  /** Begin already stopped, for parties that are there when the player arrives. */
  startStopped(w: PedestrianWorld): boolean {
    const p = this.path.at(this.leader.s, this.here);
    if (this.jogging || !canStop(p.kind, p.c, this.members.length)) return false;
    this.begin(this.pause(p.c, this.members.length));
    this.timer = this.rng.range(4, 40);
    for (const m of this.members) for (let i = 0; i < 160 && m.mode === 'goto'; i++) m.act(0.1, w, 'walk');
    for (const m of this.members) { m.place(m.x, m.y, m.z, m.h); m.last = m.clip; m.blend = 0; }
    return true;
  }

  /** Begin on a bench. */
  startSeated(seats: readonly Seat[]): void {
    this.state = 'bench';
    this.activity = 'bench';
    this.timer = this.rng.range(15, 170);
    this.members.forEach((m, i) => m.sitNow(seats[i]!, 'sit'));
    this.seatClips();
  }

  private begin(activity: Activity): void {
    const p = this.path.at(this.leader.s, this.here), n = this.members.length, rng = this.rng, r = room(p.c), rx = -p.dz, rz = p.dx;
    this.activity = activity;
    this.state = activity === 'bench' ? 'bench' : 'stop';
    this.timer = activity === 'chat' ? rng.range(22, 70) : activity === 'rail' ? rng.range(25, 80) : rng.range(8, 26);
    const lift = p.deck ? this.leader.y - this.places.nav.ground.sample(p.x, p.z) : p.h;
    if (activity === 'bench') {
      const seats = this.stop?.bench ? this.places.benches.reserve(this.stop.bench, n, this.id) : null;
      if (!seats) { this.state = 'walk'; this.activity = null; return; }
      this.timer = rng.range(60, 220);
      this.members.forEach((m, i) => m.goSit(seats[i]!));
      return;
    }
    if (activity === 'rail' && this.stop?.view) {
      const [x, z, up, dx, dz] = this.stop.view;
      this.members.forEach((m, i) => { const o = (i - (n - 1) / 2) * 0.85; m.goTo(x - dz * o, z + dx * o, headingOf(dx, dz) + (n > 1 ? rng.range(-0.2, 0.2) : 0), up, 'rail'); });
      return;
    }
    if (activity === 'chat') {
      // A loose ring; two friends stand along the path so others can pass.
      const ring = n === 2 ? 0.46 : n === 3 ? 0.62 : 0.74, side = clamp(this.lane * r, -(r - (n > 2 ? ring : 0)), r - (n > 2 ? ring : 0)) || 0, cx = p.x + rx * side, cz = p.z + rz * side, a0 = rng.range(-0.3, 0.3);
      this.members.forEach((m, i) => {
        const a = a0 + (i * 2 * Math.PI) / n, along = Math.cos(a) * ring, across = Math.sin(a) * ring, ox = p.dx * along + rx * across, oz = p.dz * along + rz * across;
        m.goTo(cx + ox, cz + oz, headingOf(-ox, -oz), lift, i === 0 ? 'talk' : 'listen');
      });
      return;
    }
    const edge = this.lane < 0 ? -r : r, out = headingOf(rx * -Math.sign(edge || 1), rz * -Math.sign(edge || 1));
    this.members.forEach((m, i) => {
      const o = (i - (n - 1) / 2) * 0.75, clip = this.dog && m === this.leader ? 'lead' : activity;
      m.goTo(p.x + rx * edge * 0.95 + p.dx * o, p.z + rz * edge * 0.95 + p.dz * o, out + rng.range(-0.7, 0.7), lift, clip);
    });
  }

  private seatClips(): void {
    const seated = this.members.filter((m) => m.mode === 'seated');
    if (seated.length > 1) { const t = this.turn++ % 3; seated.forEach((m, i) => m.play(t === 2 ? 'sit' : i === t % seated.length ? 'sit_talk' : 'sit', { fade: 0.5 })); } else seated[0]?.play(this.rng.chance(0.4) ? 'sit_phone' : 'sit', { fade: 0.5 });
  }

  step(dt: number, w: PedestrianWorld, dogStrides: Readonly<Record<string, number>>): void {
    this.clock += dt;
    if (this.state === 'walk') this.walk(dt, w); else this.pauseStep(dt, w);
    this.dog?.step(dt, this.path, w.ground, dogStrides, playerNear(w, this.leader.y));
  }

  private walk(dt: number, w: PedestrianWorld): void {
    const lead = this.leader, c = this.path.at(lead.s, this.here).c;
    if (this.members.length === 1 && !this.dog && !this.jogging && this.clock > this.phoneUntil) this.phoneUntil = this.rng.chance(0.18) ? -(this.clock + this.rng.range(12, 40)) : this.clock + 20;
    if (this.phoneUntil < 0 && this.clock > -this.phoneUntil) this.phoneUntil = this.clock + 30;
    const gait = this.dog ? 'walk_lead' : this.phoneUntil < 0 ? 'walk_phone' : this.gait;
    // The leader waits for stragglers and for a dog that has stopped to sniff.
    const last = Math.min(...this.members.map((m, i) => m.s + this.formation(i, c)[1])), wait = this.dog?.holding ? 0 : clamp(1.5 - (lead.s - last) * 0.5, 0.25, 1);
    this.members.forEach((m, i) => {
      const [side, behind] = this.formation(i, c), gap = lead.s - behind - m.s;
      m.follow(this.path, side, i === 0 ? m.pace * Math.min(1, wait) : clamp(lead.speed + gap * 1.1, gap > -2 ? m.pace * 0.35 : 0, m.pace * 1.5), i === 0 ? gait : this.gait, dt, w);
    });
    if (this.members.some((m) => m.balked > TURN_BACK)) { this.turnBack(); return; }
    if (this.stop && lead.s >= this.stop.at - 0.35) this.begin(this.stop.activity);
    else if (lead.s >= this.path.length - 0.6) this.plan();
  }

  /** The player is standing in a way too narrow to pass, so go back and choose another. */
  private turnBack(): void {
    const s = this.leader.s, back = this.path.reversed(s);
    for (const m of this.members) m.balked = 0;
    // The last in line now leads, except that whoever holds the dog always does.
    const from = this.members.map((m) => m.s);
    this.path = back;
    this.stop = null;
    this.members.forEach((m, i) => { m.s = back.project(m.x, m.z, Math.max(0, s - from[i]!)); });
    if (!this.dog) this.members.reverse();
    if (back.length < 1.5) { // met right at the start: carry on to the far end of this street instead
      const e = this.places.nav.edges[back.endEdge]!, on = back.endForward ? e.length : 0;
      const away = Math.abs(on - back.endAt) > 4 ? this.places.nav.route(e.i, back.endAt, e.i, on, back.endForward) : null;
      if (away) { this.path = away; for (const m of this.members) m.s = away.project(m.x, m.z, 0); } else this.plan();
    }
  }

  private pauseStep(dt: number, w: PedestrianWorld): void {
    for (const m of this.members) m.act(dt, w, this.dog && m === this.leader ? 'walk_lead' : this.gait);
    if (w.player) for (const m of this.members) if (m.mode === 'act') m.giveWay(dt, w, this.path);
    const ready = this.members.every((m) => m.mode === 'act' || m.mode === 'seated');
    if (!ready) return;
    this.timer -= dt;
    const leaving = this.members.every((m) => m.mode === 'act');
    if (this.state === 'bench') {
      if (this.members.some((m) => m.mode === 'seated')) {
        if (this.timer <= 0) { if (this.members.every((m) => m.mode !== 'seated' || m.clearSeat(w))) this.members.forEach((m) => m.standUp()); }
        else if (Math.floor(this.timer / 11) !== Math.floor((this.timer + dt) / 11)) this.seatClips();
        return;
      }
      if (leaving) for (const m of this.members) { if (m.seat) this.places.benches.release(m.seat, this.id); m.seat = null; }
      this.resume();
      return;
    }
    if (this.activity === 'chat' && Math.floor(this.timer / 6) !== Math.floor((this.timer + dt) / 6)) {
      this.turn = (this.turn + 1 + this.rng.int(Math.max(1, this.members.length - 1))) % this.members.length;
      this.members.forEach((m, i) => m.play(i === this.turn ? 'talk' : 'listen', { fade: 0.5 }));
    }
    if (this.timer <= 0) this.resume();
  }

  private resume(): void {
    this.state = 'walk';
    this.activity = null;
    const done = this.leader.s >= this.path.length - 1.2;
    if (this.stop && this.leader.s >= this.stop.at - 0.5) this.stop = null;
    for (const m of this.members) { m.mode = 'path'; m.s = this.path.project(m.x, m.z, m.s); }
    if (done) this.plan();
  }

  /** Give up any seats when the party is removed. */
  leave(): void { for (const m of this.members) if (m.seat) this.places.benches.release(m.seat, this.id); }
}

/** Not on roads, crossings or narrow bridge footways. */
function canStop(kind: string, c: number, n: number): boolean { return kind !== 'x' && kind !== 'm' && c >= (n > 2 ? 1.15 : kind === 'd' ? 0.75 : 0.7); }
