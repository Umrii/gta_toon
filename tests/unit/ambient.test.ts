/** Ambient life: walking network, people, benches, dogs and birds (Stage 4). */
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../../src/app/config';
import { facing, headingOf, type Body, type PedestrianFile } from '../../src/city/ambient/AmbientTypes';
import { BakedRig } from '../../src/city/ambient/BakedRig';
import { BenchManager, SEAT_SIDE } from '../../src/city/ambient/BenchManager';
import { loopPoint } from '../../src/city/ambient/BirdFlock';
import { BirdManager } from '../../src/city/ambient/BirdManager';
import { Dog, LEAD_LENGTH } from '../../src/city/ambient/Dog';
import { leadCurve, leadPoints } from '../../src/city/ambient/DogWalker';
import { DOG_LOOKS, peopleLooks } from '../../src/city/ambient/looks';
import { Pedestrian, SIT_SECONDS } from '../../src/city/ambient/Pedestrian';
import { PedestrianManager } from '../../src/city/ambient/PedestrianManager';
import { pathPoint, PedestrianNavigation } from '../../src/city/ambient/PedestrianNavigation';
import { Rng } from '../../src/city/ambient/random';
import { Heightfield } from '../../src/city/Heightfield';
import type { BuildingRecord, PropRecord, WaterRecord, WayRecord } from '../../src/city/types';

const flat = { sample: () => 10 };
const strides = { walk: 1.3, walk_phone: 1.3, walk_lead: 1.3, jog: 2.6 }, dogStrides = { walk: 1, trot: 2 };
const TICK = config.life.tick, medium = config.life.levels.medium;

/** A 120 m square of pavement with a bridge deck across the middle, one bench and one crossing. */
const town: PedestrianFile = {
  nodes: [0, 0, 120, 0, 120, 120, 0, 120, 60, 0, 60, 120], names: [],
  edges: [
    { a: 0, b: 4, k: 'p', w: 12, g: 0, p: [0, 0, 0.16, 1.5, 60, 0, 0.16, 1.5] }, { a: 4, b: 1, k: 'p', w: 12, g: 3, p: [60, 0, 0.16, 1.5, 120, 0, 0.16, 1.5] },
    { a: 1, b: 2, k: 's', w: 12, g: 3, p: [120, 0, 0.16, 3, 120, 120, 0.16, 3] }, { a: 2, b: 5, k: 'p', w: 12, g: 3, p: [120, 120, 0.16, 0.5, 60, 120, 0.16, 0.5] },
    { a: 5, b: 3, k: 'x', w: 0, g: 0, p: [60, 120, 0.03, 1.5, 0, 120, 0.03, 1.5] }, { a: 3, b: 0, k: 'p', w: 12, g: 0, p: [0, 120, 0.16, 1.5, 0, 0, 0.16, 1.5] },
    { a: 4, b: 5, k: 'd', w: 6, g: 0, p: [60, 0, 10.16, 0.9, 60, 60, 16, 0.9, 60, 120, 10.16, 0.9] },
  ],
  benches: [[0, 0.16, 0, 30, 30, -1.4]], views: [], pigeons: [[110, 60, 4, [1]], [118, 100, 4, [0]]],
  loops: [{ n: 'loop', p: Array.from({ length: 16 }, (_, i) => [60 + Math.cos(i / 16 * 2 * Math.PI) * 60, 30, 60 + Math.sin(i / 16 * 2 * Math.PI) * 60]).flat() }],
  perches: [[110, 14, 100, 1, 0, 0, 2, 'rail']],
};
const bench: PropRecord = { k: 'bench', x: 30, z: -2, r: Math.PI / 2 } as PropRecord;
const manager = (session = '1', file = town, props: PropRecord[] = [bench], ground: { sample(x: number, z: number): number } = flat): PedestrianManager => new PedestrianManager(new PedestrianNavigation(file, ground), file, props, ground, 'test', session, strides, dogStrides);
const view = { x: 60, z: 60, dirX: 0, dirZ: -1 };
const everyone = (m: PedestrianManager) => [...m.parties.values()].flatMap((p) => p.members.map((q) => ({ p, q })));
const snapshot = (m: PedestrianManager) => everyone(m).map(({ p, q }) => [p.slot, q.look, +q.x.toFixed(3), +q.z.toFixed(3)]);

describe('walking network', () => {
  const nav = new PedestrianNavigation(town, flat);
  it('finds the shorter way and measures it', () => {
    const p = nav.route(0, 10, 2, 60)!;
    expect(p.length).toBeCloseTo(50 + 60 + 60, 3);
    const q = p.at(50 + 60 + 20, pathPoint());
    expect([q.x, q.z, q.kind]).toEqual([120, 20, 's']);
  });
  it('joins a deck to the ground without a jump in height', () => {
    const p = nav.route(0, 50, 6, 100)!, q = pathPoint();
    let last: number | null = null;
    for (let s = 0; s <= p.length; s += 0.25) { p.at(s, q); const y = q.deck ? q.h : 10 + q.h; if (last !== null) expect(Math.abs(y - last)).toBeLessThan(0.15); last = y; }
  });
  it('prefers to carry on rather than turn straight back', () => {
    expect(nav.route(0, 30, 0, 10, false)!.length).toBeCloseTo(20, 3);
    const on = nav.route(0, 30, 0, 10, true)!;
    expect(on.at(5, pathPoint()).x).toBeCloseTo(35, 3); // on to the corner first
    expect(on.length).toBeCloseTo(80, 3);
  });
  it('reports places that cannot be reached', () => {
    const island: PedestrianFile = { ...town, nodes: [...town.nodes, 500, 500, 520, 500], edges: [...town.edges, { a: 6, b: 7, k: 'p', w: 1, g: 0, p: [500, 500, 0, 1, 520, 500, 0, 1] }] };
    expect(new PedestrianNavigation(island, flat).route(0, 5, 7, 5)).toBeNull();
  });
});

describe('people', () => {
  it('are ten different adult models in outfits that are never repeated', () => {
    const looks = peopleLooks();
    expect(new Set(looks.map((l) => l.model)).size).toBe(10);
    expect(new Set(looks.map((l) => l.model + l.palette.join())).size).toBe(looks.length);
    for (const l of looks) { expect(l.palette).toHaveLength(14); for (const c of l.palette) expect(c).toMatch(/^[0-9a-f]{6}$/); }
  });
  it('fill the same slots with the same people for one session, and stand elsewhere in the next', () => {
    const a = manager('1'), b = manager('1'), c = manager('2');
    for (const m of [a, b, c]) for (let i = 0; i < 40; i++) m.step(TICK, view, medium, null);
    expect(everyone(a).length).toBeGreaterThan(8);
    expect(snapshot(a)).toEqual(snapshot(b));
    expect(snapshot(c)).not.toEqual(snapshot(a));
    const first = (m: PedestrianManager) => new Map([...m.parties.values()].filter((p) => !p.slot.startsWith('bench')).map((p) => [p.slot, p.members.length]));
    const other = first(c);
    for (const [slot, n] of first(a)) if (other.has(slot)) expect(other.get(slot)).toBe(n);
  });
  it('walk at different, believable speeds, stay on the paving, turn smoothly and keep apart', () => {
    const m = manager();
    const pace = new Set<string>(), q = pathPoint();
    let overlaps = 0, samples = 0;
    for (let i = 0; i < 20 * 120; i++) {
      m.step(TICK, view, medium, null);
      const all = everyone(m);
      for (const { p, q: w } of all) {
        const moved = Math.hypot(w.x - w.px, w.z - w.pz) / TICK;
        expect(moved).toBeLessThan(6);
        expect(Math.abs(Math.atan2(Math.sin(w.h - w.ph), Math.cos(w.h - w.ph)))).toBeLessThan(0.2);
        if (!p.jogging) pace.add(w.pace.toFixed(2));
        if (w.mode === 'path' && i > 100) { p.path.at(w.s, q); samples++; if (Math.hypot(q.x - w.x, q.z - w.z) > q.c + 0.15 && !p.activity) overlaps += 0.2; }
      }
      if (i % 20 === 0) for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) if (Math.hypot(all[a]!.q.x - all[b]!.q.x, all[a]!.q.z - all[b]!.q.z) < 0.3) overlaps++;
    }
    expect(samples).toBeGreaterThan(1000);
    expect(overlaps / samples).toBeLessThan(0.01);
    expect(pace.size).toBeGreaterThan(6);
  });
  it('jog only in clothes for it, and never look the same as somebody nearby while outfits last', () => {
    const m = manager('4');
    let joggers = 0;
    for (let i = 0; i < 20 * 200; i++) {
      m.step(TICK, view, medium, null);
      if (i % 40) continue;
      const all = everyone(m);
      expect(new Set(all.map((e) => e.q.look)).size).toBe(all.length);
      for (const { p, q } of all) if (p.jogging) { joggers++; expect(m.looks[q.look]!.sporty).toBe(true); }
    }
    expect(joggers).toBeGreaterThan(0);
  });
  it('never exceed the limits, and leave none behind when the level is off', () => {
    const m = manager(), few = { ...medium, people: 7, dogs: 1 };
    for (let i = 0; i < 400; i++) { m.step(TICK, view, few, null); expect(everyone(m).length).toBeLessThanOrEqual(7); expect([...m.parties.values()].filter((p) => p.dog).length).toBeLessThanOrEqual(1); }
    expect(m.people).toBe(everyone(m).length);
    for (let i = 0; i < 10; i++) m.step(TICK, view, config.life.levels.off, null);
    expect([m.people, m.parties.size, m.benches.occupied]).toEqual([0, 0, 0]);
  });
  it('do not appear close by in plain sight once the player is there', () => {
    const m = manager(), here = { x: 0, z: 0, dirX: 0.7, dirZ: 0.7 };
    for (let i = 0; i < 20; i++) m.step(TICK, here, medium, null);
    const seen = new Set(everyone(m).map((e) => e.q));
    for (let i = 0; i < 20 * 90; i++) {
      m.step(TICK, here, medium, null);
      for (const { q } of everyone(m)) if (!seen.has(q)) { seen.add(q); expect(Math.hypot(q.x, q.z)).toBeGreaterThan(40); }
    }
  });
  it('step round somebody standing in the way', () => {
    const nav = new PedestrianNavigation(town, flat), path = nav.route(0, 5, 0, 55)!, w = new Pedestrian(0, peopleLooks()[0]!, 5, 1.3, 0), player: Body = { x: 30, z: 0, speed: 0, party: -1 };
    w.start(path, 0, 0, flat);
    let nearest = Infinity;
    for (let i = 0; i < 20 * 60 && w.x < 50; i++) { w.remember(); w.follow(path, 0, w.pace, 'walk', TICK, { ground: flat, bodies: [player], strides }); nearest = Math.min(nearest, Math.hypot(w.x - 30, w.z)); }
    expect(w.x).toBeGreaterThan(49);
    expect(nearest).toBeGreaterThan(0.4);
  });
});

describe('benches', () => {
  const file = town, b = new BenchManager(file, [bench], flat), place = b.benches[0]!;
  it('put seats on the bench, facing away from its back', () => {
    const [l, r] = place.seats;
    expect(Math.hypot(l.x - r.x, l.z - r.z)).toBeCloseTo(2 * SEAT_SIDE, 5);
    const [fx, fz] = facing(l.h);
    expect([fx, fz].map((v) => +v.toFixed(5) + 0)).toEqual([Math.cos(bench.r), Math.sin(bench.r)].map((v) => +v.toFixed(5) + 0));
    expect(l.y).toBeCloseTo(10.16, 5);
  });
  it('give each seat to one person at a time', () => {
    const got = b.reserve(place, 1, 7)!;
    expect(b.reserve(place, 2, 8)).toBeNull();
    const rest = b.reserve(place, 1, 8)!;
    expect(rest[0]!.side).not.toBe(got[0]!.side);
    expect(b.reserve(place, 1, 9)).toBeNull();
    b.release(got[0]!, 8); // not theirs to give up
    expect(b.free(place)).toHaveLength(0);
    b.release(got[0]!, 7);
    b.release(rest[0]!, 8);
    expect(b.occupied).toBe(0);
  });
  it('are walked to, sat on, and left again without sliding far or floating', () => {
    const nav = new PedestrianNavigation(town, flat), path = nav.route(0, 5, 0, 30)!, w = new Pedestrian(0, peopleLooks()[0]!, 5, 1.3, 0), world = { ground: flat, bodies: [], strides }, seat = place.seats[0];
    w.start(path, path.length, 0, flat);
    w.goSit(seat);
    const modes: string[] = [];
    for (let i = 0; i < 400; i++) { w.remember(); w.act(TICK, world, 'walk'); w.animate(TICK); if (modes[modes.length - 1] !== w.mode) modes.push(w.mode); expect(Math.hypot(w.x - w.px, w.z - w.pz) / TICK).toBeLessThan(2); if (w.mode === 'seated' && i > 300) w.standUp(); }
    expect(modes).toEqual(['goto', 'sit_down', 'seated', 'stand_up', 'act']);
    expect(w.y).toBeCloseTo(10.16, 2);
    expect(Math.hypot(w.x - seat.x, w.z - seat.z)).toBeCloseTo(0.42, 2);
    expect(SIT_SECONDS).toBeCloseTo(4 / 3, 2);
  });
});

describe('dogs', () => {
  it('always have an adult owner within reach of the lead', () => {
    const m = manager('3');
    const states = new Set<string>();
    let dogs = 0;
    for (let i = 0; i < 20 * 240; i++) {
      m.step(TICK, view, medium, null);
      for (const p of m.parties.values()) if (p.dog) { dogs++; states.add(p.dog.state); expect(p.dog.owner).toBe(p.leader); expect(p.dog.gap).toBeLessThan(LEAD_LENGTH); expect(Math.abs(p.dog.y - p.leader.y)).toBeLessThan(0.6); }
    }
    expect(dogs).toBeGreaterThan(100);
    expect(states).toContain('sniff');
    expect(states).toContain('walk');
  });
  it('resume walking after a sniff, with the owner waiting for them', () => {
    const nav = new PedestrianNavigation(town, flat), path = nav.route(0, 5, 2, 110)!, owner = new Pedestrian(0, peopleLooks()[0]!, 5, 1.2, 0), dog = new Dog(0, 'labrador', 1, owner, new Rng('dog')), log: string[] = [];
    owner.start(path, 0, 0, flat);
    dog.start(flat);
    let waited = false;
    for (let i = 0; i < 20 * 100; i++) { owner.remember(); dog.remember(); owner.follow(path, 0, dog.holding ? 0 : owner.pace, 'walk_lead', TICK, { ground: flat, bodies: [], strides }); dog.step(TICK, path, flat, dogStrides); waited ||= dog.holding && owner.speed < 0.05; if (log[log.length - 1] !== dog.state) log.push(dog.state); }
    expect(log.slice(0, 3)).toEqual(['walk', 'sniff', 'walk']);
    expect(waited).toBe(true);
  });
  it('have a lead that starts at the hand, ends at the harness and stays above ground', () => {
    const a = new THREE.Vector3(0, 0.95, 0), b = new THREE.Vector3(0.9, 0.4, 0.3), p = leadCurve(a, b, 0, leadPoints());
    expect([...p.slice(0, 3)].map((v) => +v.toFixed(4))).toEqual([0, 0.95, 0]);
    expect([...p.slice(-3)].map((v) => +v.toFixed(4))).toEqual([0.9, 0.4, 0.3]);
    for (let i = 1; i < p.length; i += 3) expect(p[i]!).toBeGreaterThan(0);
  });
});

describe('birds', () => {
  it('stay at their spots, fly off when the player runs up, and land at the next', () => {
    const b = new BirdManager(town, new PedestrianNavigation(town, flat), flat, 'a', '1');
    b.step(TICK, 105, 70, medium, []);
    const flocks = [...b.flocks.values()];
    expect(flocks.length).toBeGreaterThan(0);
    const f = flocks[0]!, from = f.spot;
    for (let i = 0; i < 100; i++) b.step(TICK, 105, 70, medium, []);
    for (const q of f.birds) if (q.state !== 'fly') expect(Math.hypot(q.x - f.x, q.z - f.z)).toBeLessThan(6);
    b.step(TICK, 105, 70, medium, [{ x: f.birds[0]!.x + 1, z: f.birds[0]!.z, speed: 5, party: -1 }]);
    let high = 0;
    for (let i = 0; i < 20 * 12; i++) { b.step(TICK, 105, 70, medium, []); for (const q of f.birds) high = Math.max(high, q.y); }
    expect(f.spot).not.toBe(from);
    expect(high).toBeGreaterThan(13);
    for (const q of f.birds) { expect(q.state).not.toBe('fly'); expect(q.y).toBeLessThan(10.4); expect(Math.hypot(q.x - f.x, q.z - f.z)).toBeLessThan(6); }
  });
  it('gulls follow their loop, perch on real perches, one to a perch', () => {
    const b = new BirdManager(town, new PedestrianNavigation(town, flat), flat, 'a', '1');
    let perched = 0;
    for (let i = 0; i < 20 * 400; i++) {
      b.step(TICK, 60, 60, medium, []);
      const on = [...b.gulls.values()].filter((g) => g.state === 'perch');
      perched += on.length;
      expect(on.length).toBeLessThanOrEqual(1);
      for (const g of on) expect([g.x, g.y, g.z]).toEqual([110, 14, 100]);
      for (const g of b.gulls.values()) { expect(g.y).toBeGreaterThan(12); expect(Math.hypot(g.x - g.px, g.y - g.py, g.z - g.pz) / TICK).toBeLessThan(22); }
    }
    expect(perched).toBeGreaterThan(0);
  });
});

describe('models', () => {
  const load = async (name: string): Promise<BakedRig> => { const b = readFileSync(`public/assets/blender/${name}.glb`), g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); return BakedRig.bake(g.scene, g.animations); };
  let people: BakedRig, dogs: BakedRig, birds: BakedRig;
  beforeAll(async () => { [people, dogs, birds] = await Promise.all([load('people'), load('dogs'), load('birds')]) as [BakedRig, BakedRig, BakedRig]; });
  const height = (g: THREE.BufferGeometry): number => { g.computeBoundingBox(); return g.boundingBox!.max.y; };

  it('are all adult height', () => {
    for (const l of peopleLooks()) { const h = height(people.models.get(l.model)!) * l.scale; expect(h).toBeGreaterThan(1.58); expect(h).toBeLessThan(1.95); expect(l.scale).toBeGreaterThan(0.9); }
  });
  it('have every detail level and every clip the simulation plays', () => {
    for (const l of peopleLooks()) for (const n of [l.model, `${l.model}_mid`, l.far]) expect(people.models.has(n)).toBe(true);
    for (const l of DOG_LOOKS) for (const n of [l.model, `${l.model}_mid`]) expect(dogs.models.has(n)).toBe(true);
    for (const n of ['pigeon', 'pigeon_mid', 'gull', 'gull_mid']) expect(birds.models.has(n)).toBe(true);
    expect([...people.clips.keys()]).toEqual(expect.arrayContaining(['idle', 'walk', 'jog', 'walk_phone', 'walk_lead', 'lead', 'talk', 'listen', 'look', 'phone', 'photo', 'rail', 'sit', 'sit_phone', 'sit_talk', 'sit_down', 'stand_up']));
    expect([...dogs.clips.keys()]).toEqual(expect.arrayContaining(['idle', 'walk', 'trot', 'sniff', 'sit']));
    expect([...birds.clips.keys()]).toEqual(expect.arrayContaining(['idle', 'walk', 'peck', 'flap', 'glide']));
  });
  it('sit on the seat with their feet on the ground', () => {
    const p = new THREE.Vector3(), row = people.frame('sit', 0);
    people.point(people.bones.indexOf('hips'), row, 0, 0.87, 0, p);
    expect(p.y).toBeGreaterThan(0.44);
    expect(p.y).toBeLessThan(0.56); // the slats are at 0.47
    people.point(people.bones.indexOf('footL'), row, -0.1, 0, 0, p);
    expect(Math.abs(p.y)).toBeLessThan(0.05);
  });
  it('keep a foot near the ground through the whole walk', () => {
    const c = people.clips.get('walk')!, p = new THREE.Vector3();
    for (let f = 0; f <= c.frames; f++) { const low = Math.min(...['footL', 'footR'].flatMap((b, i) => [-0.1, 0.15].map((z) => people.point(people.bones.indexOf(b), c.row + f, i ? 0.1 : -0.1, 0, -z, p).y))); expect(Math.abs(low)).toBeLessThan(0.07); }
    expect(people.stride('walk', 'footL', -0.1, 0.05, 0)).toBeGreaterThan(0.9);
  });
});

const MAP = 'public/maps/newcastle-core/', built = existsSync(`${MAP}pedestrian.json`);
describe.skipIf(!built)('Newcastle network', () => {
  const read = <T>(f: string): T => JSON.parse(readFileSync(MAP + f, 'utf8')) as T;
  const manifest = built ? read<{ terrain: ConstructorParameters<typeof Heightfield>[0] }>('manifest.json') : null, bin = built ? readFileSync(`${MAP}terrain.bin`) : null;
  const ground = built ? new Heightfield(manifest!.terrain, new Float32Array(bin!.buffer.slice(bin!.byteOffset, bin!.byteOffset + bin!.byteLength) as ArrayBuffer)) : null, file = built ? read<PedestrianFile>('pedestrian.json') : town, props = built ? read<PropRecord[]>('props.json') : [];
  const inside = (ring: readonly number[], x: number, z: number): boolean => { let c = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if (ring[i + 1]! > z !== ring[j + 1]! > z && x < ((ring[j]! - ring[i]!) * (z - ring[i + 1]!)) / (ring[j + 1]! - ring[i + 1]!) + ring[i]!) c = !c; return c; };
  const places: [string, number, number, number][] = [['Monument', -10, 10, 40], ['Northumberland Street', -30, -390, 40], ['Quayside', 560, 500, 20], ['Millennium Bridge', 860, 440, 20], ['Central Station', -350, 520, 10], ['Leazes Park', -780, -420, 3]];

  it('connects the city centre to Gateshead over each river footbridge', () => {
    const nav = new PedestrianNavigation(file, ground!), at = (x: number, z: number): number => nav.near(x, z, 30).filter((e) => e.kind !== 'd').sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0]!.i;
    const p = nav.route(at(860, 370 - 5), 0.2, at(880, 515), 0.2, undefined, 40000)!;
    expect(p.length).toBeLessThan(420);
    expect(nav.route(at(0, 20), 0.2, at(560, 505), 0.2, undefined, 40000)!.length).toBeLessThan(1500);
  });
  it('puts a fitting crowd at each place, never in buildings or water', () => {
    const buildings = read<BuildingRecord[]>('buildings.json').filter((b) => b.mh < 2.2), water = read<WaterRecord[]>('water.json'), replaced = new Set((JSON.parse(readFileSync('public/assets/blender/landmarks.json', 'utf8')) as { models: { replaces: string[] }[] }).models.flatMap((m) => m.replaces));
    for (const [name, x, z, least] of places) {
      const m = manager('1', file, props, ground!), v = { x, z, dirX: 0, dirZ: -1 };
      const near = buildings.filter((b) => !replaced.has(b.id.split('@')[0]!) && Math.abs(b.p[0]![0]! - x) < 260 && Math.abs(b.p[0]![1]! - z) < 260);
      for (let i = 0; i < 20 * 45; i++) {
        m.step(TICK, v, medium, null);
        if (i % 60) continue;
        for (const { p, q } of everyone(m)) {
          if (p.path.at(q.s, pathPoint()).deck) continue;
          expect(near.some((b) => inside(b.p[0]!, q.x, q.z) && !b.p.slice(1).some((h) => inside(h, q.x, q.z))), `${name}: in a building at ${q.x.toFixed(1)}, ${q.z.toFixed(1)}`).toBe(false);
          expect(water.some((w) => inside(w.p[0]!, q.x, q.z) && !w.p.slice(1).some((h) => inside(h, q.x, q.z))), `${name}: in water at ${q.x.toFixed(1)}, ${q.z.toFixed(1)}`).toBe(false);
        }
      }
      expect(m.people, name).toBeGreaterThanOrEqual(least);
      expect(m.people, name).toBeLessThanOrEqual(medium.people);
    }
  });
  it('keeps gulls clear of every building and bridge road along their loops, and perches above the ground', () => {
    const boxes = read<BuildingRecord[]>('buildings.json').map((b) => ({ b, x0: Math.min(...b.p[0]!.filter((_, i) => i % 2 === 0)), x1: Math.max(...b.p[0]!.filter((_, i) => i % 2 === 0)), z0: Math.min(...b.p[0]!.filter((_, i) => i % 2 === 1)), z1: Math.max(...b.p[0]!.filter((_, i) => i % 2 === 1)) }));
    const p: [number, number, number] = [0, 0, 0], v: [number, number, number] = [0, 0, 0];
    for (const l of file.loops) for (let u = 0; u < l.p.length / 3; u += 0.1) {
      loopPoint(l.p, u, p, v);
      expect(p[1], `${l.n}: above ground`).toBeGreaterThan(ground!.sample(p[0], p[2]) + 4);
      for (const { b, x0, x1, z0, z1 } of boxes) if (p[0] > x0 && p[0] < x1 && p[2] > z0 && p[2] < z1 && inside(b.p[0]!, p[0], p[2])) expect(p[1], `${l.n} over ${b.id}`).toBeGreaterThan(b.b + b.h + 1);
    }
    for (const q of file.perches) expect(q[1], `perch ${q[0]}, ${q[2]}`).toBeGreaterThan(ground!.sample(q[0], q[2]) + 0.7);
  });
  it('puts pigeons on open paving, not in the road, the river or a building', () => {
    const buildings = read<BuildingRecord[]>('buildings.json').filter((b) => b.mh < 2.2), water = read<WaterRecord[]>('water.json');
    const roads = read<WayRecord[]>('roads.json').filter((w) => w.kind === 'road' && !w.b && /^(trunk|primary|secondary|tertiary|unclassified|residential)/.test(w.c));
    for (const [x, z] of file.pigeons) {
      expect(buildings.some((b) => inside(b.p[0]!, x, z) && !b.p.slice(1).some((h) => inside(h, x, z))), `building at ${x}, ${z}`).toBe(false);
      expect(water.some((w) => inside(w.p[0]!, x, z) && !w.p.slice(1).some((h) => inside(h, x, z))), `water at ${x}, ${z}`).toBe(false);
      for (const w of roads) for (let i = 0; i + 3 < w.p.length; i += 2) {
        const ax = w.p[i]!, az = w.p[i + 1]!, dx = w.p[i + 2]! - ax, dz = w.p[i + 3]! - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        expect(Math.hypot(ax + dx * t - x, az + dz * t - z), `${w.id} beside pigeons at ${x}, ${z}`).toBeGreaterThan(w.w / 2);
      }
    }
  });
  it('refers to real benches, seats them facing the way the model faces, and never twice', () => {
    const b = new BenchManager(file, props, ground!);
    expect(b.benches.length).toBeGreaterThan(200);
    for (const q of b.benches) { const p = props[q.prop]!; expect(p.k).toBe('bench'); expect(Math.hypot(q.x - p.x, q.z - p.z)).toBeLessThan(1e-6); expect(Math.cos(q.seats[0].h - headingOf(Math.cos(p.r), Math.sin(p.r)))).toBeCloseTo(1, 6); }
  });
});
