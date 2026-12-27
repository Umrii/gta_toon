/** Solid people and dogs (Stage 4.1): the real physics engine, the real walkers, and the same order of work as the game loop. */
import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../src/app/config';
import { facing, type Body, type PedestrianFile } from '../../src/city/ambient/AmbientTypes';
import { BenchManager, SIT_BACK } from '../../src/city/ambient/BenchManager';
import { Dog, LEAD_LENGTH } from '../../src/city/ambient/Dog';
import { peopleLooks } from '../../src/city/ambient/looks';
import type { Party } from '../../src/city/ambient/Party';
import { Pedestrian } from '../../src/city/ambient/Pedestrian';
import { PedestrianManager } from '../../src/city/ambient/PedestrianManager';
import { PedestrianNavigation, type WalkPath } from '../../src/city/ambient/PedestrianNavigation';
import { Rng } from '../../src/city/ambient/random';
import { dogSolid, gapTo, personSolid, solid, type Solid } from '../../src/city/ambient/Solid';
import { SOLID_FAR, SOLID_NEAR, SolidCrowd } from '../../src/city/ambient/SolidCrowd';
import type { Obstacle } from '../../src/city/Props';
import type { PropRecord } from '../../src/city/types';
import { BODY, Physics } from '../../src/game/Physics';

const DT = 1 / 60, TICK = config.life.tick, GROUND = 10, WALK = config.player.walkSpeed, RUN = config.player.runSpeed;
const flat = { sample: () => GROUND };
const strides = { walk: 1.3, walk_phone: 1.3, walk_lead: 1.3, jog: 2.6 }, dogStrides = { walk: 1, trot: 2 };
/** One straight street: 100 m long and `half` metres of free paving either side of its middle. */
const street = (half: number, benches: PedestrianFile['benches'] = []): PedestrianFile => ({ nodes: [0, 0, 100, 0], names: [], edges: [{ a: 0, b: 1, k: 'p', w: 12, g: 3, p: [0, 0, 0, half, 100, 0, 0, half] }], benches, views: [], pigeons: [], loops: [], perches: [] });
const benchProp = { k: 'bench', x: 30, z: -2, r: Math.PI / 2 } as PropRecord;
const benchBox: Obstacle = { x: 30, y: GROUND + 0.4, z: -2, r: Math.PI / 2, half: [0.25, 0.4, 0.85] };
const look = peopleLooks()[0]!;

interface Group { members: Pedestrian[]; dog: Dog | null; step?: (w: { ground: typeof flat; bodies: Body[]; strides: typeof strides; player: Body; fits: (x: number, y: number, z: number) => boolean }) => void }

/** The part of the game loop that matters here: life, then colliders, then the player. */
class World {
  readonly crowd = new SolidCrowd();
  groups: Group[] = [];
  manager: PedestrianManager | null = null;
  wish: [number, number] = [0, 0];
  carry = 0;
  /** Least free distance seen between the player and anybody solid or drawn. */
  least = Infinity;
  private readonly s = solid();
  constructor(readonly physics: Physics, x: number, z: number) {
    const e = 200;
    physics.addChunk('ground', [{ position: new Float32Array([-e, GROUND, -e, e, GROUND, -e, e, GROUND, e, -e, GROUND, e]), index: new Uint32Array([0, 2, 1, 0, 3, 2]) } as never]);
    physics.teleport(x, GROUND, z);
    for (let i = 0; i < 20; i++) physics.move(0, 0, DT, false);
  }
  get p() { return this.physics.position; }
  get k(): number { return Math.min(1, this.carry / TICK); }
  parties(): Iterable<Party> { return this.manager ? this.manager.parties.values() : (this.groups as unknown as Party[]); }
  sync(): readonly Solid[] {
    const list = this.crowd.update(this.parties(), { ...this.p, radius: BODY.radius }, this.k, Math.max(0, this.k - DT / TICK), DT);
    this.physics.syncAmbientColliders(list);
    return list;
  }
  step(vx: number, vz: number, jump = false): void {
    const at = this.p;
    this.carry += DT;
    if (this.carry >= TICK - 1e-9) {
      this.carry -= TICK;
      const player: Body = { ...PedestrianManager.player(at.x, at.z, Math.hypot(...this.wish), { y: at.y, vx: this.wish[0], vz: this.wish[1] }) }, fits = (x: number, y: number, z: number): boolean => this.physics.fits(x, y, z);
      if (this.manager) this.manager.step(TICK, { x: at.x, z: at.z, dirX: 1, dirZ: 0 }, config.life.levels.high, player, fits);
      for (const g of this.groups) {
        for (const m of g.members) m.remember();
        g.dog?.remember();
        g.step?.({ ground: flat, bodies: [player], strides, player, fits });
        for (const m of g.members) m.animate(TICK);
      }
    }
    this.sync();
    this.wish = [vx, vz];
    this.physics.move(vx, vz, DT, jump);
    for (const g of this.parties()) for (const s of [...g.members.map((m) => ({ ...personSolid(m, this.k, this.s) })), ...(g.dog ? [{ ...dogSolid(g.dog, this.k, this.s) }] : [])]) this.least = Math.min(this.least, gapTo(s, this.p.x, this.p.z, BODY.radius, { d: 0, nx: 0, nz: 0 }).d);
  }
  run(seconds: number, vx: number, vz: number, each?: () => void): void { for (let i = 0; i < seconds * 60; i++) { this.step(vx, vz); each?.(); } }
}

const nav = new PedestrianNavigation(street(1.5), flat);
const standing = (x: number, z: number, h = 0): Pedestrian => { const m = new Pedestrian(0, look, 5, 1.3, 0); m.place(x, GROUND, z, h); m.mode = 'act'; return m; };
const straight = (n = nav): WalkPath => n.route(0, 2, 0, 98)!;
let physics: Physics;
beforeEach(async () => { physics = await Physics.create(); });

describe('player and people', () => {
  it.each([['walking', WALK], ['running', RUN]])('cannot pass a person who stands still, %s', (_n, v) => {
    const w = new World(physics, 0, 0);
    w.groups = [{ members: [standing(5, 0)], dog: null }];
    // Between two walls, so that the only way on is through them.
    physics.setObstacles([{ x: 5, y: GROUND + 1, z: 0.6, r: 0, half: [3, 1, 0.1] }, { x: 5, y: GROUND + 1, z: -0.6, r: 0, half: [3, 1, 0.1] }]);
    const rest = w.p.y;
    w.run(5, v, 0);
    expect(w.p.x).toBeGreaterThan(4.2);
    expect(w.p.x).toBeLessThan(5 - 0.55);
    expect(w.least).toBeGreaterThan(-0.005);
    expect(w.p.y).toBeCloseTo(rest, 1); // and does not climb them
  });
  it('in the open can only get past by going round', () => {
    const w = new World(physics, 0, 0);
    w.groups = [{ members: [standing(5, 0)], dog: null }];
    let beside = Infinity;
    w.run(6, RUN, 0, () => { if (Math.abs(w.p.x - 5) < 0.1) beside = Math.min(beside, Math.abs(w.p.z)); });
    expect(beside).toBeGreaterThan(0.55);
    expect(w.least).toBeGreaterThan(-0.005);
  });
  it('is not stopped before reaching the body', () => {
    const w = new World(physics, 0, 0);
    w.groups = [{ members: [standing(5, 0)], dog: null }];
    w.run(3, WALK, 0);
    expect(w.least).toBeLessThan(0.08); // the controller itself keeps 3 cm, give or take
  });
  it('can step back at once from a person, a sitter or a dog', () => {
    const dog = new Dog(0, 'labrador', 1, standing(5, 3), new Rng('x')), sitter = standing(5, 0, Math.PI / 2);
    dog.place(5, GROUND, 0, 0.4);
    sitter.sitting = sitter.psitting = 1;
    for (const g of [{ members: [standing(5, 0)], dog: null }, { members: [sitter], dog: null }, { members: [], dog }]) {
      const w = new World(physics, 2, 0);
      w.groups = [g];
      w.run(2.2, WALK, 0);
      const x = w.p.x;
      expect(w.least).toBeLessThan(0.1);
      w.run(0.5, -WALK, 0);
      expect(x - w.p.x).toBeGreaterThan(WALK * 0.5 * 0.9);
    }
  });
  it('is never dragged along by people passing', () => {
    const file = street(1.1), w = new World(physics, 40, 0.3);
    w.manager = new PedestrianManager(new PedestrianNavigation(file, flat), file, [], flat, 'test', '2', strides, dogStrides);
    w.run(60, 0, 0);
    expect(w.least).toBeLessThan(0.4); // they do come close
    expect(Math.hypot(w.p.x - 40, w.p.z - 0.3)).toBeLessThan(0.05);
  });
  it('slides along the side, and can go round', () => {
    const w = new World(physics, 0, 0);
    w.groups = [{ members: [standing(5, 0.35)], dog: null }];
    w.run(5, WALK, 0);
    expect(w.p.x).toBeGreaterThan(6);
    expect(w.least).toBeGreaterThan(-0.005);
    const v = new World(physics, 0, 0);
    v.groups = [{ members: [standing(5, 0)], dog: null }];
    v.run(3, WALK, 0); v.run(0.7, 0, WALK); v.run(3, WALK, 0);
    expect(v.p.x).toBeGreaterThan(6);
  });
  it.each([0, 0.2, -0.5])('is not walked through by somebody coming the other way (offset %f)', (z) => {
    const w = new World(physics, 20, z), m = new Pedestrian(0, look, 5, 1.4, 0), path = straight();
    m.start(path, 0, 0, flat);
    w.groups = [{ members: [m], dog: null, step: (q) => m.follow(path, 0, m.pace, 'walk', TICK, q) }];
    w.run(12, -WALK * 0.5, 0);
    expect(w.least).toBeGreaterThan(-0.01);
    expect(m.x).toBeGreaterThan(w.p.x); // they did get past each other
  });
  it('is not walked into while standing still', () => {
    const w = new World(physics, 20, 0), m = new Pedestrian(0, look, 5, 1.4, 0), path = straight();
    m.start(path, 0, 0, flat);
    w.groups = [{ members: [m], dog: null, step: (q) => m.follow(path, 0, m.pace, 'walk', TICK, q) }];
    w.run(25, 0, 0);
    expect(m.x).toBeGreaterThan(25);
    expect(w.least).toBeGreaterThan(-0.005);
    expect(w.p.x).toBeCloseTo(20, 2);
  });
  it('keeps the collider with somebody who walks and turns', () => {
    const w = new World(physics, 10, 3), m = new Pedestrian(0, look, 5, 1.5, 0), path = straight();
    m.start(path, 0, 0, flat);
    w.groups = [{ members: [m], dog: null, step: (q) => { m.follow(path, Math.sin(m.x) * 1.2, m.pace, 'walk', TICK, q); } }];
    let worst = 0, seen = 0;
    w.run(9, 0, 0, () => {
      const c = physics.shapes().find((q) => q.kind === 'person');
      if (!c) return;
      seen++;
      worst = Math.max(worst, Math.hypot(c.x - (m.px + (m.x - m.px) * w.k), c.z - (m.pz + (m.z - m.pz) * w.k)));
    });
    expect(seen).toBeGreaterThan(300);
    expect(worst).toBeLessThan(0.002);
  });
  it('makes somebody standing about step aside, and leaves them where they were afterwards', () => {
    const w = new World(physics, 0, 0), m = standing(5, 0.1), path = straight();
    m.s = 3;
    w.groups = [{ members: [m], dog: null, step: (q) => m.giveWay(TICK, q, path) }];
    w.run(4, WALK, 0);
    expect(w.p.x).toBeGreaterThan(6);
    expect(w.least).toBeGreaterThan(-0.01);
    w.run(6, WALK, 0);
    expect(Math.hypot(m.x - 5, m.z - 0.1)).toBeLessThan(0.1);
  });
  it.each([[0.95, true], [0.5, false]])('people pass somebody standing in the middle if a footway of half width %f has room, and turn back if not', (half, passes) => {
    const n = new PedestrianNavigation(street(half), flat), w = new World(physics, 40, 0);
    if (!passes) physics.setObstacles([1, -1].map((s) => ({ x: 50, y: GROUND + 1, z: s * 0.6, r: 0, half: [50, 1, 0.1] as const })));
    w.manager = new PedestrianManager(n, street(half), [], flat, 'test', '1', strides, dogStrides);
    const side = new Map<string, number>(), crossed = new Set<string>();
    w.run(90, 0, 0, () => { for (const p of w.manager!.parties.values()) for (const m of p.members) { const now = Math.sign(m.x - w.p.x), was = side.get(m.id); if (was !== undefined && was !== now && Math.hypot(m.x - m.px, m.z - m.pz) < 1) crossed.add(m.id); side.set(m.id, now); } });
    if (passes) expect(crossed.size).toBeGreaterThan(1); else expect(crossed.size).toBe(0);
    for (const p of w.manager.parties.values()) for (const m of p.members) expect(m.balked).toBeLessThan(6); // nobody left standing nose to nose
    expect(w.least).toBeGreaterThan(-0.09);
  });
  it('is not blocked for good in a passage with room for only one', () => {
    const narrow = new PedestrianNavigation(street(0.5), flat), w = new World(physics, 30, 0);
    physics.setObstacles([{ x: 50, y: GROUND + 1, z: 1, r: 0, half: [50, 1, 0.1] }, { x: 50, y: GROUND + 1, z: -1, r: 0, half: [50, 1, 0.1] }]);
    w.manager = new PedestrianManager(narrow, street(0.5), [], flat, 'test', '1', strides, dogStrides);
    w.run(1, 0, 0);
    const from = w.p.x;
    w.run(40, WALK, 0);
    expect(w.least).toBeGreaterThan(-0.09);
    expect(w.p.x - from).toBeGreaterThan(20);
  });
});

describe('player and dogs', () => {
  const walkerWithDog = () => {
    const m = new Pedestrian(0, look, 5, 1.2, 0), path = straight(), d = new Dog(0, 'labrador', 1, m, new Rng('dog'));
    m.start(path, 0, 0, flat); d.start(flat);
    return { m, d, path };
  };
  it.each([['labrador', 1], ['spaniel', 0.77], ['terrier', 0.6]])('a %s blocks the way and is not stepped over', (model, scale) => {
    for (const h of [0, Math.PI / 2, 0.8]) {
      const w = new World(physics, 0, 0), d = new Dog(0, model, scale, standing(5, 2), new Rng('x'));
      d.place(5, GROUND, 0, h);
      w.groups = [{ members: [], dog: d }];
      const rest = w.p.y;
      w.run(3, WALK, 0);
      expect(w.p.x).toBeLessThan(5);
      expect(w.least).toBeGreaterThan(-0.005);
      expect(w.p.y).toBeCloseTo(rest, 1);
    }
  });
  it('the collider follows through walking, sniffing and setting off again', () => {
    const w = new World(physics, 12, 4), { m, d, path } = walkerWithDog(), states = new Set<string>();
    w.groups = [{ members: [m], dog: d, step: (q) => { m.follow(path, 0, d.holding ? 0 : m.pace, 'walk_lead', TICK, q); d.step(TICK, path, flat, dogStrides, q.player); } }];
    let worst = 0;
    for (let i = 0; i < 60 * 70 && m.x < 90; i++) {
      if (i % 30 === 0) physics.teleport(m.x, GROUND, 4); // keep up, to the side
      w.step(0, 0);
      const c = physics.shapes().filter((q) => q.kind === 'dog');
      expect(c).toHaveLength(1);
      states.add(d.state);
      const want = dogSolid(d, w.k, solid());
      worst = Math.max(worst, Math.hypot(c[0]!.x - want.x, c[0]!.z - want.z));
      expect(d.gap).toBeLessThan(LEAD_LENGTH + 0.2);
    }
    expect([...states].sort()).toEqual(expect.arrayContaining(['sniff', 'walk']));
    expect(worst).toBeLessThan(0.002);
  });
  it('owner and dog are separate bodies', () => {
    const w = new World(physics, 4, 3), { m, d } = walkerWithDog();
    w.groups = [{ members: [m], dog: d }];
    w.step(0, 0);
    expect(physics.shapes().map((q) => q.kind).sort()).toEqual(['dog', 'person', 'player']);
    expect(m.id).not.toBe(d.id);
  });
  it('walking alongside a dog walker never overlaps either', () => {
    const w = new World(physics, 1, 0.9), { m, d, path } = walkerWithDog();
    w.groups = [{ members: [m], dog: d, step: (q) => { m.follow(path, -0.8, d.holding ? 0 : m.pace, 'walk_lead', TICK, q); d.step(TICK, path, flat, dogStrides, q.player); } }];
    w.run(30, 1.2, 0);
    expect(w.least).toBeGreaterThan(-0.01);
  });
});

describe('sitting people', () => {
  const setUp = (x: number, z: number) => {
    const w = new World(physics, x, z), benches = new BenchManager(street(1.5, [[0, 0, 0, 30, 30, -1.4]]), [benchProp], flat), seats = benches.benches[0]!.seats, m = new Pedestrian(0, look, 5, 1.3, 0);
    physics.setObstacles([benchBox]);
    m.sitNow(seats[0]!, 'sit');
    w.groups = [{ members: [m], dog: null, step: (q) => m.act(TICK, q, 'walk') }];
    return { w, m, seat: seats[0]! };
  };
  it('have a low, long body over the seat and knees, no higher than the head and no wider than the person', () => {
    const { w, m, seat } = setUp(30, 3);
    w.step(0, 0);
    const s = physics.shapes().find((q) => q.kind === 'person')!, [fx, fz] = facing(seat.h);
    expect(s.half[1] * 2).toBeLessThan(1.55);
    expect(s.half[0]).toBeLessThanOrEqual(0.27);
    const front = (s.x - m.x) * fx + (s.z - m.z) * fz + s.half[2];
    expect(front).toBeGreaterThan(0.45);
    expect(front).toBeLessThan(0.62); // not a wall in front of the bench
  });
  it('cannot be walked through from the front or over the bench', () => {
    const { w, seat } = setUp(30, 3);
    w.run(3, (seat.x - 30) / 3, -WALK);
    expect(w.least).toBeGreaterThan(-0.005);
    expect(w.p.z).toBeGreaterThan(-1.6);
  });
  it('change back to a standing body as they get up, without an overlap', () => {
    const { w, m, seat } = setUp(30, 3);
    w.step(0, 0);
    m.standUp();
    let last = physics.shapes().find((q) => q.kind === 'person')!.half[1], jump = 0;
    w.run(2, 0, 0, () => { const h = physics.shapes().find((q) => q.kind === 'person')!.half[1]; jump = Math.max(jump, Math.abs(h - last)); last = h; });
    expect(jump).toBeLessThan(0.02);
    const s = physics.shapes().find((q) => q.kind === 'person')!;
    expect(s.half[0]).toBeCloseTo(s.half[2], 5);
    expect(s.half[1] * 2).toBeCloseTo(1.8 * m.model.scale, 2);
    expect(Math.hypot(s.x - seat.x - seat.fx * SIT_BACK, s.z - seat.z - seat.fz * SIT_BACK)).toBeLessThan(0.01);
  });
  it('wait to get up while the player stands against their knees', () => {
    const { w, m, seat } = setUp(30, 3);
    physics.teleport(seat.x + seat.fx * 1.3, GROUND, seat.z + seat.fz * 1.3);
    w.step(0, 0);
    m.standUp();
    w.run(3, -seat.fx * WALK, -seat.fz * WALK);
    expect(w.least).toBeGreaterThan(-0.01);
    w.run(3, seat.fx * WALK, seat.fz * WALK);
    expect(m.sitting).toBe(0);
  });
});

describe('collider lifecycle', () => {
  it('one collider for each entity near the player, none for anybody far away, none left behind', () => {
    const w = new World(physics, 0, 0), a = standing(5, 0), b = standing(60, 0);
    w.groups = [{ members: [a, b], dog: null }];
    for (let i = 0; i < 30; i++) w.step(0, 0);
    expect(physics.ambientCount).toBe(1);
    expect([physics.hasAmbient(a.id), physics.hasAmbient(b.id)]).toEqual([true, false]);
    for (let i = 0; i < 3; i++) { // away and back, more than once
      physics.teleport(60, GROUND, 3); w.step(0, 0);
      expect([physics.hasAmbient(a.id), physics.hasAmbient(b.id)]).toEqual([false, true]);
      physics.teleport(0, GROUND, 0); w.step(0, 0);
      expect(physics.ambientCount).toBe(1);
    }
    w.groups = [];
    w.run(4, WALK, 0);
    expect(physics.ambientCount).toBe(0);
    expect(w.p.x).toBeGreaterThan(6.5); // nothing invisible where they stood
  });
  it('is registered well before even a runner can arrive', () => {
    expect((SOLID_NEAR - 1) / (RUN + 3)).toBeGreaterThan(1);
    expect(SOLID_FAR).toBeGreaterThan(SOLID_NEAR);
  });
  it('refreshing street furniture leaves people alone, and the other way round', () => {
    const w = new World(physics, 0, 0), a = standing(5, 0);
    w.groups = [{ members: [a], dog: null }];
    physics.setObstacles([benchBox]);
    w.step(0, 0);
    physics.setObstacles([benchBox, { ...benchBox, x: 34 }]);
    expect(physics.shapes().map((q) => q.kind).sort()).toEqual(['furniture', 'furniture', 'person', 'player']);
    physics.clearAmbientColliders();
    expect(physics.shapes().map((q) => q.kind).sort()).toEqual(['furniture', 'furniture', 'player']);
    w.run(4, WALK, 0);
    expect(w.p.x).toBeLessThan(5);
  });
  it('registering twice keeps one body, and removing an unknown one is harmless', () => {
    const s = personSolid(standing(5, 0), 1, solid());
    physics.registerAmbientCollider(s); physics.registerAmbientCollider(s);
    expect(physics.ambientCount).toBe(1);
    physics.removeAmbientCollider('nobody'); physics.removeAmbientCollider(s.id);
    expect(physics.ambientCount).toBe(0);
  });
  it('does not drift when nothing advances', () => {
    const w = new World(physics, 0, 0), a = standing(5, 0);
    w.groups = [{ members: [a], dog: null }];
    w.step(0, 0);
    const before = physics.shapes();
    for (let i = 0; i < 100; i++) w.sync();
    expect(physics.shapes()).toEqual(before);
  });
  it('a whole street of people keeps one body each, and never overlaps the player', () => {
    const file = street(3), w = new World(physics, 30, 0);
    w.manager = new PedestrianManager(new PedestrianNavigation(file, flat), file, [], flat, 'test', '3', strides, dogStrides);
    let most = 0;
    for (let i = 0; i < 60 * 40; i++) {
      w.step(Math.sin(i / 400) * WALK, Math.cos(i / 130) * 1.5);
      const near = physics.ambientCount;
      most = Math.max(most, near);
      const alive = [...w.manager.parties.values()].reduce((n, p) => n + p.members.length + (p.dog ? 1 : 0), 0);
      expect(near).toBeLessThanOrEqual(alive);
    }
    expect(most).toBeGreaterThan(2);
    expect(w.least).toBeGreaterThan(-0.05);
  });
});

describe('what must stay as it was', () => {
  it('the camera and the ground probe look past people', () => {
    const w = new World(physics, 0, 0), a = standing(3, 0);
    const probe = (): [number, number | null] => [physics.clearance({ x: 0, y: GROUND + 1.5, z: 0 } as never, { x: 1, y: 0, z: 0 } as never, 5), physics.floorBelow(3, GROUND + 3, 0, 6) as number | null];
    w.step(0, 0);
    const before = probe();
    w.groups = [{ members: [a], dog: null }];
    w.step(0, 0); w.step(0, 0);
    expect(physics.ambientCount).toBe(1);
    expect(probe()).toEqual(before);
  });
  it('pushing against a post for a minute does not sink the player into the ground', () => {
    for (const v of [WALK, RUN]) for (const z of [0, 0.1]) {
      const w = new World(physics, 0, z);
      physics.setObstacles([{ x: 3, y: GROUND + 1, z: 0, r: 0, half: [0.25, 1, 0.25] }]);
      let low = Infinity;
      for (let i = 0; i < 3600 && w.p.x < 100; i++) { physics.move(i % 400 < 300 ? v : 0, 0, DT, false); low = Math.min(low, w.p.y); }
      expect(low).toBeGreaterThan(GROUND - 0.001);
    }
  });
  it('walking, stepping up, jumping and furniture', () => {
    const w = new World(physics, 0, 0);
    w.run(1, WALK, 0);
    expect(w.p.x).toBeCloseTo(WALK, 1);
    physics.setObstacles([{ x: 12, y: GROUND + 0.08, z: 0, r: 0, half: [4, 0.08, 4] }, { x: 14, y: GROUND + 1, z: 0, r: 0, half: [0.1, 1, 4] }]);
    w.run(6, WALK, 0);
    expect(w.p.y - GROUND).toBeCloseTo(0.16, 1); // up a kerb
    expect(w.p.x).toBeLessThan(13.65); // and stopped by the box
    let top = 0;
    w.step(0, 0, true);
    w.run(1.5, 0, 0, () => { top = Math.max(top, w.p.y); });
    expect(top - GROUND).toBeGreaterThan(0.7);
    expect(w.p.y - GROUND).toBeCloseTo(0.16, 1);
  });
});
