import type { PropRecord } from '../types';
import { AmbientSpawner, type Slot } from './AmbientSpawner';
import { PLAYER, type Body, type Ground, type PedestrianFile } from './AmbientTypes';
import { BenchManager } from './BenchManager';
import { Dog } from './Dog';
import { DOG_LOOKS, peopleLooks, type Look } from './looks';
import { Party, type PartyPlaces } from './Party';
import { Pedestrian, type PedestrianWorld } from './Pedestrian';
import { PedestrianNavigation, WalkPath } from './PedestrianNavigation';
import { Rng } from './random';

export interface PeopleLimits { readonly people: number; readonly dogs: number; readonly radius: number; readonly density: number }
/** Where the viewer is and looks, so nobody appears in plain sight. */
export interface Viewer { readonly x: number; readonly z: number; readonly dirX: number; readonly dirZ: number }

const DOG_CHANCE = [0.012, 0.06, 0.18, 0.36], BENCH_CHANCE = 0.42;
/** Closest that anyone may appear out of view, and in view, as a share of the radius. */
const NEAREST = 45, IN_VIEW = 0.78, TELEPORT = 60;

/** Everyone on foot near the viewer: fills the streets, steps the simulation and clears up behind. */
export class PedestrianManager {
  readonly parties = new Map<string, Party>();
  readonly benches: BenchManager;
  private readonly spawner: AmbientSpawner;
  private readonly places: PartyPlaces;
  private readonly used = new Map<string, number>();
  private readonly at = { x: Infinity, z: Infinity };
  private next = 1;
  private wait = 0;
  readonly looks: readonly Look[] = peopleLooks();
  readonly strides: Record<string, number>;
  people = 0;
  dogs = 0;

  constructor(readonly nav: PedestrianNavigation, file: PedestrianFile, props: readonly PropRecord[], readonly ground: Ground, private readonly seed: string, private readonly session: string, strides: Record<string, number>, private readonly dogStrides: Record<string, number>) {
    this.benches = new BenchManager(file, props, ground);
    this.places = { nav, benches: this.benches, views: file.views };
    this.spawner = new AmbientSpawner(nav, seed, session);
    this.strides = strides;
  }

  /** `player` is somebody to step round, or null when nobody is on foot. */
  step(dt: number, view: Viewer, limits: PeopleLimits, player: Body | null, fits?: PedestrianWorld['fits']): void {
    const jump = Math.hypot(view.x - this.at.x, view.z - this.at.z) > TELEPORT;
    this.wait -= dt;
    if (jump || this.wait <= 0) { this.wait = 0.4; this.at.x = view.x; this.at.z = view.z; this.populate(view, limits, jump, jump ? Infinity : 2); }
    const bodies: Body[] = player ? [player] : [];
    for (const p of this.parties.values()) { for (const m of p.members) bodies.push({ x: m.x, z: m.z, speed: m.speed, party: p.id }); if (p.dog) bodies.push({ x: p.dog.x, z: p.dog.z, speed: 1, party: p.id }); }
    const w: PedestrianWorld = { ground: this.ground, bodies, strides: this.strides, player, ...(fits ? { fits } : {}) };
    for (const p of this.parties.values()) {
      for (const m of p.members) { m.remember(); m.animate(dt); }
      if (p.dog) { p.dog.remember(); p.dog.animate(dt); }
      p.step(dt, w, this.dogStrides);
    }
  }

  private populate(view: Viewer, limits: PeopleLimits, everywhere: boolean, budget: number): void {
    for (const [id, p] of this.parties) if (Math.hypot(p.leader.x - view.x, p.leader.z - view.z) > limits.radius + 18) this.remove(id);
    if (limits.people <= 0) { for (const id of [...this.parties.keys()]) this.remove(id); return; }
    const hidden = (x: number, z: number): boolean => {
      const dx = x - view.x, dz = z - view.z, d = Math.hypot(dx, dz);
      return d > limits.radius * IN_VIEW || (d > NEAREST && dx * view.dirX + dz * view.dirZ < d * 0.35);
    };
    const slots: Slot[] = this.spawner.slots(view.x, view.z, limits.radius, limits.density, limits.people);
    for (const b of this.benches.benches) {
      const near = Math.hypot(b.x - view.x, b.z - view.z) < limits.radius, id = `bench:${b.i}`;
      if (near && new Rng(`${this.session}:${id}`).next() < BENCH_CHANCE * Math.min(1.4, limits.density) && this.benches.free(b).length === 2) slots.push({ id, edge: b.edge, at: b.at, x: b.x, z: b.z, bench: b.i });
    }
    // Benches first, then nearest first, so what is close to the viewer is settled before the limits bite.
    slots.sort((a, b) => Number(a.bench === undefined) - Number(b.bench === undefined) || Math.hypot(a.x - view.x, a.z - view.z) - Math.hypot(b.x - view.x, b.z - view.z));
    const entries = everywhere ? [] : slots.filter((s) => s.bench === undefined && hidden(s.x, s.z));
    for (const s of slots) {
      if (budget <= 0 || this.people >= limits.people) return;
      if (this.parties.has(s.id)) continue;
      if (everywhere || hidden(s.x, s.z)) { if (this.spawn(s, limits)) budget--; continue; }
      if (s.bench !== undefined || !entries.length) continue;
      // Their usual place is in plain sight, so they arrive from further off.
      const from = entries[new Rng(`${this.session}:${s.id}:${this.used.get(s.id) ?? 0}`).int(entries.length)]!;
      if (this.spawn({ ...from, id: s.id }, limits, { edge: s.edge, at: s.at })) budget--;
    }
  }

  private spawn(slot: Slot, limits: PeopleLimits, home?: { edge: number; at: number }): boolean {
    const gen = this.used.get(slot.id) ?? 0, edge = this.nav.edges[slot.edge]!, rng = new Rng(`${this.seed}:${slot.id}:${gen}`), when = new Rng(`${this.session}:${slot.id}:${gen}`);
    this.used.set(slot.id, gen + 1);
    const bench = slot.bench === undefined ? undefined : this.benches.benches.find((b) => b.i === slot.bench);
    const dog = !bench && rng.chance(DOG_CHANCE[edge.dogs] ?? 0) && this.dogs < limits.dogs, jogging = !bench && !dog && rng.chance(edge.dogs >= 2 || edge.river ? 0.1 : 0.03);
    const u = rng.next(), size = bench ? (u < 0.55 ? 1 : 2) : jogging ? 1 : dog ? (u < 0.8 ? 1 : 2) : u < 0.6 ? 1 : u < 0.88 ? 2 : u < 0.97 ? 3 : 4;
    if (this.people + size > limits.people) return false;
    const id = this.next++, path = new WalkPath(), forward = when.chance(0.5);
    path.add(edge, slot.at, clampTo(slot.at + (forward ? 0.6 : -0.6), edge.length));
    if (path.length < 0.05) { const back = new WalkPath(); back.add(edge, slot.at, clampTo(slot.at + (forward ? -0.6 : 0.6), edge.length)); if (back.length < 0.05) return false; path.endEdge = back.endEdge; path.endAt = back.endAt; path.endForward = back.endForward; path.add(edge, slot.at, back.endAt); }
    const party = new Party(id, slot.id, rng, this.places, path, jogging), pace = jogging ? rng.range(2.5, 3.1) : dog ? rng.range(1.05, 1.3) : size > 1 ? rng.range(1.0, 1.28) : rng.range(1.1, 1.62);
    const taken = new Set<number>();
    for (let i = 0; i < size; i++) {
      const able = this.looks.map((l, k) => ({ l, k })).filter(({ l, k }) => !taken.has(k) && (!jogging || l.sporty)), fits = able.filter(({ k }) => !this.worn(k)), { l, k } = rng.pick(fits.length ? fits : able);
      taken.add(k);
      party.members.push(new Pedestrian(k, l, id, pace * (1 + (i ? rng.range(-0.02, 0.06) : 0)), when.range(0, 9)));
    }
    if (bench) {
      const seats = this.benches.reserve(bench, size, id);
      if (!seats) return false;
      party.startSeated(seats);
    } else {
      const c = edge.pts[3]!;
      party.members.forEach((m, i) => { const [side, behind] = party.formation(i, c); m.start(path, Math.max(0, path.length - behind), side, this.ground); });
      party.plan(home);
      if (dog) { const d = rng.int(DOG_LOOKS.length), l = DOG_LOOKS[d]!; party.dog = new Dog(d, l.model, l.scale, party.leader, new Rng(`${this.seed}:dog:${slot.id}:${gen}`)); party.dog.start(this.ground); }
      if (!home && when.chance(size > 2 ? 0.6 : 0.24)) party.startStopped({ ground: this.ground, bodies: [], strides: this.strides });
    }
    this.parties.set(slot.id, party);
    this.people += size;
    if (party.dog) this.dogs++;
    return true;
  }

  /** Nobody nearby wears the same outfit. */
  private worn(look: number): boolean { for (const p of this.parties.values()) for (const m of p.members) if (m.look === look) return true; return false; }

  private remove(id: string): void {
    const p = this.parties.get(id);
    if (!p) return;
    p.leave();
    this.parties.delete(id);
    this.people -= p.members.length;
    if (p.dog) this.dogs--;
  }

  clear(): void { for (const id of [...this.parties.keys()]) this.remove(id); this.at.x = Infinity; }

  /** The player as somebody to step round. */
  static player(x: number, z: number, speed: number, more: Pick<Body, 'y' | 'vx' | 'vz'> = {}): Body { return { x, z, speed, party: PLAYER, ...more }; }
}

const clampTo = (v: number, max: number): number => Math.max(0, Math.min(max, v));
