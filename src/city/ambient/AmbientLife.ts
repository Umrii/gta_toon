import * as THREE from 'three';
import { config, type LifeLevel, type LifeLimits } from '../../app/config';
import type { PropRecord } from '../types';
import type { Actor } from './Actor';
import type { Body, Ground, PedestrianFile } from './AmbientTypes';
import { BakedRig } from './BakedRig';
import { BirdManager } from './BirdManager';
import { Crowd, type Placement } from './Crowd';
import type { Dog } from './Dog';
import { Leads } from './DogWalker';
import { DOG_LOOKS, GULL_LOOKS, peopleLooks, PIGEON_LOOKS } from './looks';
import { NavigationOverlay } from './NavigationOverlay';
import { PedestrianManager, type Viewer } from './PedestrianManager';
import type { PedestrianWorld } from './Pedestrian';
import { PedestrianNavigation } from './PedestrianNavigation';
import type { Solid } from './Solid';
import { SolidCrowd, type Walker } from './SolidCrowd';

const PIGEON_SCALE = 0.58;
/** Same people in the same streets every visit; `session` moves them along, and changes every ten minutes. */
const SEED = 'tyne';
const params = (): URLSearchParams => new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const UP = new THREE.Vector3(0, 1, 0);

/** Pedestrians, dogs and birds: simulated around the viewer at a fixed rate, drawn with instancing. */
export class AmbientLife {
  readonly group = new THREE.Group();
  level: LifeLevel = 'medium';
  readonly people: PedestrianManager;
  readonly birds: BirdManager;
  private readonly leads = new Leads(16);
  private readonly overlay: NavigationOverlay;
  private carry = 0;
  private active = true;
  private readonly hand: number;
  private readonly chest: number;
  private readonly frustum = new THREE.Frustum();
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), 1.6);
  private readonly slope: [number, number] = [0, 0];
  private readonly place: Placement = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: 1, a: 0, b: 0, blend: 0, look: 0, fade: 1 };
  readonly drawn = { near: 0, mid: 0, far: 0, dogs: 0, birds: 0 };
  /** Smoothed cost of the last steps and frames, ms. */
  readonly cost = { step: 0, frame: 0, solid: 0 };
  private readonly crowd = new SolidCrowd();

  private constructor(file: PedestrianFile, props: readonly PropRecord[], private readonly ground: Ground, private readonly folk: Crowd, private readonly dogs: Crowd, private readonly fowl: Crowd, session: string) {
    this.group.name = 'ambient-life';
    this.group.add(folk.group, dogs.group, fowl.group, this.leads.mesh);
    const nav = new PedestrianNavigation(file, ground), stride = (c: Crowd, clips: readonly string[], bone: string, x: number, y: number, z: number): Record<string, number> => Object.fromEntries(clips.map((k) => [k, c.rig.stride(k, bone, x, y, z)]));
    this.people = new PedestrianManager(nav, file, props, ground, SEED, session, stride(folk, ['walk', 'walk_phone', 'walk_lead', 'jog'], 'footL', -0.1, 0.05, 0), stride(dogs, ['walk', 'trot'], 'pawL', -0.085, 0.02, -0.2));
    this.birds = new BirdManager(file, nav, ground, SEED, session);
    this.hand = folk.rig.bones.indexOf('foreR');
    this.chest = dogs.rig.bones.indexOf('chest');
    this.overlay = new NavigationOverlay(nav);
    this.group.add(this.overlay.group);
  }

  static async create(file: PedestrianFile, props: readonly PropRecord[], ground: Ground, assetUrl: string): Promise<AmbientLife> {
    const [folk, dogs, birds] = await Promise.all(['people', 'dogs', 'birds'].map((n) => BakedRig.load(`${assetUrl}${n}.glb`)));
    const most = config.life.levels.high;
    return new AmbientLife(file, props, ground,
      new Crowd(folk!, peopleLooks().map((l) => l.palette), most.people, ['far_man', 'far_woman']), new Crowd(dogs!, DOG_LOOKS.map((l) => l.palette), most.dogs, ['labrador_mid', 'terrier_mid', 'spaniel_mid']),
      new Crowd(birds!, [...PIGEON_LOOKS, ...GULL_LOOKS], most.pigeons + most.gulls, ['pigeon_mid']), params().get('lifeseed') ?? String(Math.floor(Date.now() / 600000)));
  }

  get limits(): LifeLimits { return config.life.levels[this.level]; }

  setLevel(level: LifeLevel): void { this.level = level; this.people.clear(); this.birds.clear(); }

  /**
   * One fixed step. `focus` is the player, or what the free camera looks at; `player` is null when nobody walks there.
   * From far above there is nothing to see, so nothing is simulated.
   */
  fixedUpdate(dt: number, view: Viewer, distance: number, player: Body | null, fits?: PedestrianWorld['fits']): void {
    this.active = distance < config.life.maxViewDistance && this.level !== 'off';
    this.carry += dt;
    const { tick } = config.life;
    if (this.carry < tick) return;
    this.carry -= tick;
    if (!this.active) return;
    const t0 = performance.now(), l = this.limits;
    this.people.step(tick, view, l, player, fits);
    const bodies: Body[] = player ? [player] : [];
    for (const p of this.people.parties.values()) { for (const m of p.members) bodies.push({ x: m.x, z: m.z, speed: m.speed, party: p.id }); if (p.dog) bodies.push({ x: p.dog.x, z: p.dog.z, speed: 2.1, party: p.id }); }
    this.birds.step(tick, view.x, view.z, l, bodies);
    this.cost.step += (performance.now() - t0 - this.cost.step) * 0.05;
  }

  /**
   * Everyone near enough to the player to need a physical body, exactly where they are drawn at this fixed step. Call
   * after `fixedUpdate`. Also keeps them from moving into the player.
   */
  solids(p: Walker, dt: number): readonly Solid[] {
    if (!this.active) { this.crowd.clear(); return []; }
    const t0 = performance.now(), { tick } = config.life, k = Math.min(1, this.carry / tick), out = this.crowd.update(this.people.parties.values(), p, k, Math.max(0, k - dt / tick), dt);
    this.cost.solid += (performance.now() - t0 - this.cost.solid) * 0.05;
    return out;
  }

  /** Fill the instance buffers for this frame. `alpha` is the part of a fixed step already passed. */
  render(camera: THREE.PerspectiveCamera, alpha: number, step: number): void {
    const t0 = performance.now(), d = this.drawn;
    d.near = d.mid = d.far = d.dogs = d.birds = 0;
    if (this.active) this.collect(camera, Math.min(1, (this.carry + alpha * step) / config.life.tick));
    for (const c of [this.folk, this.dogs, this.fowl]) c.flush();
    this.leads.flush();
    this.cost.frame += (performance.now() - t0 - this.cost.frame) * 0.05;
  }

  private collect(camera: THREE.PerspectiveCamera, k: number): void {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const d = this.drawn, eye = camera.position, l = this.limits, p = this.place, zoom = 60 / camera.fov;
    const seen: { d: number; go: () => void }[] = [];
    for (const party of this.people.parties.values()) {
      for (const m of party.members) {
        const dist = this.pose(m, k, eye, 0.9) / zoom;
        if (!Number.isFinite(dist)) continue;
        seen.push({ d: dist, go: () => {
          this.pose(m, k, eye, 0.9);
          p.scale = m.model.scale;
          this.frames(this.folk.rig, m, k);
          const near = dist < l.near && d.near < l.nearCount;
          if (near) d.near++; else if (dist < l.mid) d.mid++; else d.far++;
          this.folk.add(near ? m.model.model : dist < l.mid ? `${m.model.model}_mid` : m.model.far, p);
          if (dist < l.shadow) this.folk.shadow(m.model.far, p, this.tilt(m.x, m.z));
        } });
      }
      const dog = party.dog;
      if (!dog) continue;
      const dist = this.pose(dog, k, eye, 0.4) / zoom;
      if (!Number.isFinite(dist)) continue;
      p.scale = dog.scale;
      this.frames(this.dogs.rig, dog, k);
      this.dogs.add(dist < l.near * 1.3 ? dog.model : `${dog.model}_mid`, p);
      if (dist < l.shadow) this.dogs.shadow(`${dog.model}_mid`, p, this.tilt(dog.x, dog.z));
      d.dogs++;
      if (dist < l.mid) this.lead(dog, k, eye);
    }
    // Nearest first, so the detailed models go to the closest people.
    seen.sort((a, b) => a.d - b.d);
    for (const s of seen) s.go();
    const bird = (b: Actor, name: string, look: number, scale: number, grounded: boolean): void => {
      const dist = this.pose(b, k, eye, 0) / zoom;
      if (!Number.isFinite(dist) || (name === 'pigeon' && dist > 110)) return;
      // A gull over the river is only a few pixels at true size, so distant ones are drawn up to twice as large.
      p.scale = name === 'gull' ? scale * (1 + Math.min(1, Math.max(0, (dist - 25) / 75))) : scale;
      this.frames(this.fowl.rig, b, k);
      p.look = look;
      this.fowl.add(dist < l.near ? name : `${name}_mid`, p);
      if (grounded && dist < l.shadow * 0.6) this.fowl.shadow('pigeon_mid', p, this.tilt(b.x, b.z));
      d.birds++;
    };
    for (const f of this.birds.flocks.values()) for (const b of f.birds) bird(b, 'pigeon', b.look, PIGEON_SCALE, b.state !== 'fly');
    for (const g of this.birds.gulls.values()) bird(g, 'gull', PIGEON_LOOKS.length + g.look, 1, false);
  }

  /** Position between the last two steps. Returns the distance to the eye, or Infinity when out of view. */
  private pose(a: Actor, k: number, eye: THREE.Vector3, middle: number): number {
    const { position: q, quaternion } = this.place;
    q.set(a.px + (a.x - a.px) * k, a.py + (a.y - a.py) * k, a.pz + (a.z - a.pz) * k);
    this.ball.center.copy(q).y += middle;
    if (!this.frustum.intersectsSphere(this.ball)) return Infinity;
    const h = a.ph + Math.atan2(Math.sin(a.h - a.ph), Math.cos(a.h - a.ph)) * k;
    if (a.pitch || a.roll || a.ppitch || a.proll) quaternion.setFromEuler(new THREE.Euler(a.ppitch + (a.pitch - a.ppitch) * k, h, a.proll + (a.roll - a.proll) * k, 'YXZ'));
    else quaternion.setFromAxisAngle(UP, h);
    return q.distanceTo(eye);
  }

  private frames(rig: BakedRig, a: Actor, k: number): void {
    const p = this.place, t = (k - 1) * config.life.tick;
    p.a = rig.frame(a.clip, a.time + t * a.rate, a.once);
    p.b = a.blend > 0 ? rig.frame(a.last, a.lastTime, a.lastOnce) : 0;
    p.blend = a.blend * a.blend * (3 - 2 * a.blend);
    p.look = a.look;
    p.fade = a.fade;
  }

  /** Slope of the ground, for shadows. */
  private tilt(x: number, z: number): readonly [number, number] {
    const g = this.ground, y = g.sample(x, z);
    this.slope[0] = (g.sample(x + 0.8, z) - y) / 0.8;
    this.slope[1] = (g.sample(x, z + 0.8) - y) / 0.8;
    return this.slope;
  }

  /** A point fixed to one of an actor's bones, in the world, as drawn this frame. */
  private bonePoint(rig: BakedRig, a: Actor, scale: number, bone: number, x: number, y: number, z: number, k: number, eye: THREE.Vector3): THREE.Vector3 {
    this.pose(a, k, eye, 0);
    this.frames(rig, a, k);
    const p = this.place, out = rig.point(bone, p.a, x, y, z, new THREE.Vector3());
    if (p.blend > 0) out.lerp(rig.point(bone, p.b, x, y, z, new THREE.Vector3()), p.blend);
    const h = a.ph + Math.atan2(Math.sin(a.h - a.ph), Math.cos(a.h - a.ph)) * k;
    return out.multiplyScalar(scale).applyAxisAngle(UP, h).add(new THREE.Vector3(a.px + (a.x - a.px) * k, a.py + (a.y - a.py) * k, a.pz + (a.z - a.pz) * k));
  }

  /** Both ends of a dog's lead: the owner's right hand and the back of the harness. */
  leadEnds(dog: Dog, k: number, eye: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
    return [this.bonePoint(this.folk.rig, dog.owner, dog.owner.model.scale, this.hand, 0.265, 0.83, -0.045, k, eye), this.bonePoint(this.dogs.rig, dog, dog.scale, this.chest, 0, 0.64, -0.14, k, eye)];
  }

  private lead(dog: Dog, k: number, eye: THREE.Vector3): void {
    const [hand, harness] = this.leadEnds(dog, k, eye);
    this.leads.add(hand, harness, Math.min(dog.y, dog.owner.y));
  }

  /** Development only: draw the walking network around a point. */
  toggleOverlay(x: number, z: number): void { this.overlay.toggle(x, z); }

  get stats(): Record<string, unknown> {
    const p = this.people, states: Record<string, number> = {};
    for (const q of p.parties.values()) { const s = q.activity ?? (q.jogging ? 'jog' : q.dog ? 'dog walk' : 'walk'); states[s] = (states[s] ?? 0) + q.members.length; }
    return { level: this.level, people: p.people, dogs: p.dogs, pigeons: this.birds.pigeons, gulls: this.birds.gulls.size, seats: p.benches.occupied, drawn: { ...this.drawn }, doing: states, stepMs: +this.cost.step.toFixed(2), frameMs: +this.cost.frame.toFixed(2), solidMs: +this.cost.solid.toFixed(3) };
  }

  dispose(): void {
    this.people.clear();
    this.birds.clear();
    for (const c of [this.folk, this.dogs, this.fowl]) c.dispose();
    this.leads.dispose();
    this.overlay.dispose();
    this.group.removeFromParent();
  }
}
