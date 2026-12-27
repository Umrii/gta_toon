import { Actor } from './Actor';
import { angleTo, clamp, facing, headingOf, type Body, type Ground } from './AmbientTypes';
import type { Pedestrian } from './Pedestrian';
import { pathPoint, type WalkPath } from './PedestrianNavigation';
import type { Rng } from './random';

/** The lead when fully out, metres from hand to harness. */
export const LEAD_LENGTH = 2.1;
/** The owner stops and waits when a sniffing dog is this far away. */
const WAIT_AT = 1.55, TURN = 4.5;

/** A dog on a lead: walks beside or just ahead of its owner, stops to sniff, sits when they stand still. */
export class Dog extends Actor {
  state: 'walk' | 'sniff' | 'sit' = 'walk';
  private timer: number;
  private still = 0;
  private readonly side: number;
  private readonly lead: number;
  private readonly at = pathPoint();

  constructor(look: number, readonly model: string, readonly scale: number, readonly owner: Pedestrian, private readonly rng: Rng) {
    super(look, 'walk', rng.range(0, 4));
    this.side = rng.range(0.48, 0.62);
    this.lead = rng.range(0.35, 0.95);
    this.timer = rng.range(5, 24);
  }

  start(ground: Ground): void {
    const [fx, fz] = facing(this.owner.h), o = this.owner, x = o.x + fx * 0.5 - fz * this.side, z = o.z + fz * 0.5 + fx * this.side;
    this.place(x, o.y + ground.sample(x, z) - ground.sample(o.x, o.z), z, o.h);
  }

  get gap(): number { return Math.hypot(this.owner.x - this.x, this.owner.z - this.z); }
  /** The owner should hold still while the dog is busy or cannot get past. */
  get holding(): boolean { return this.gap > WAIT_AT; }

  step(dt: number, path: WalkPath, ground: Ground, strides: Readonly<Record<string, number>>, player: Body | null = null): void {
    const o = this.owner, walking = o.mode === 'path' && !this.holding;
    this.timer -= dt;
    this.still = o.speed < 0.15 && this.state !== 'sniff' ? this.still + dt : 0;
    if (this.state === 'sniff') {
      if (this.timer <= 0) { this.state = 'walk'; this.timer = this.rng.range(14, 40); }
    } else if (this.timer <= 0 && this.gap < 1.4) {
      if (this.state === 'walk' || this.rng.chance(0.5)) { this.state = 'sniff'; this.timer = this.rng.range(2.5, 6); } else this.timer = 8;
    } else if (this.state === 'walk' && this.still > 2.2 && this.gap < 1.4) this.state = 'sit';
    else if (this.state === 'sit' && walking && o.speed > 0.4) this.state = 'walk';

    // Somebody walking up to it makes a dog get up and step away.
    const px = player ? this.x - player.x : 0, pz = player ? this.z - player.z : 0, near = player ? Math.hypot(px, pz) || 1e-3 : Infinity, pushy = near < 1 && ((player!.vx ?? 0) * px + (player!.vz ?? 0) * pz) / near > 0.3;
    if (pushy && this.state !== 'walk') { this.state = 'walk'; this.still = 0; this.timer = Math.max(this.timer, 4); }

    let vx = 0, vz = 0;
    if (this.state === 'walk') {
      const [fx, fz] = facing(o.h);
      let tx = o.x + fx * this.lead - fz * this.side, tz = o.z + fz * this.lead + fx * this.side;
      if (o.mode === 'path') {
        // Keep to the walkable width; where it is narrow the dog goes on ahead of its owner's feet.
        const p = path.at(o.s, this.at), free = Math.max(0.04, p.c - 0.14), lat = -(o.x - p.x) * p.dz + (o.z - p.z) * p.dx, beside = clamp(lat + this.side, -free, free), squeezed = Math.abs(beside - lat) < 0.38;
        const q = path.at(Math.min(path.length, o.s + (squeezed ? 1.05 : this.lead)), this.at), f = Math.max(0.04, q.c - 0.14), l = clamp(beside, -f, f);
        tx = q.x - q.dz * l; tz = q.z + q.dx * l;
      }
      vx = tx - this.x; vz = tz - this.z;
      if (pushy) { vx += (px / near) * 0.7; vz += (pz / near) * 0.7; }
      const l = Math.hypot(vx, vz);
      if (near < 1.1 && l > 0.05 && -(px * vx + pz * vz) / (near * l) > 0.3) {
        // The player is between it and its place: go round.
        const side = px * vz - pz * vx >= 0 ? 1 : -1;
        vx += (-pz / near) * side * l * 1.4; vz += (px / near) * side * l * 1.4;
      }
    }
    const d = Math.hypot(vx, vz);
    let v = this.state === 'walk' && d > (o.speed > 0.15 ? 0.05 : 0.22) ? Math.min(3.4, d * 2.2 + o.speed * 0.6) : 0;
    if (v > 0) {
      const turn = angleTo(this.h, headingOf(vx, vz));
      this.h += clamp(turn, -TURN * dt, TURN * dt);
      v *= clamp(1.4 - Math.abs(turn), 0.1, 1);
      const [fx, fz] = facing(this.h), step = Math.min(v * dt, d);
      this.x += fx * step; this.z += fz * step;
    }
    // The lead is never longer than it is.
    const gap = this.gap, most = LEAD_LENGTH - 0.35;
    if (gap > most) { this.x = o.x + ((this.x - o.x) / gap) * most; this.z = o.z + ((this.z - o.z) / gap) * most; }
    const y = o.y + ground.sample(this.x, this.z) - ground.sample(o.x, o.z);
    this.y += clamp((path.at(o.s, this.at).deck && o.mode === 'path' ? o.y : y) - this.y, -2.5 * dt, 2.5 * dt);
    const shown = v / this.scale;
    if (this.state === 'sniff') this.play('sniff', { fade: 0.4 });
    else if (this.state === 'sit') this.play('sit', { fade: 0.5 });
    else if (shown < 0.12) this.play('idle');
    else { const gait = shown > (this.clip === 'trot' ? 1.5 : 1.9) ? 'trot' : 'walk'; this.play(gait, { rate: clamp(shown / (strides[gait] ?? 1), 0.4, 2) }); }
  }
}
