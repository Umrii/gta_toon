import { Actor } from './Actor';
import { angleTo, clamp, facing, headingOf, PLAYER, type Body, type Ground } from './AmbientTypes';
import { SIT_BACK, type Seat } from './BenchManager';
import type { Look } from './looks';
import { pathPoint, type WalkPath } from './PedestrianNavigation';

export const BODY_RADIUS = 0.25;
/** Metres either side of a path that a walker's middle may use, given the free half-width. */
export const room = (c: number): number => Math.max(0, c - BODY_RADIUS);
const TURN = 3.2, CLIMB = 1.9;
export const SIT_SECONDS = 1.333;

export interface PedestrianWorld {
  readonly ground: Ground;
  readonly bodies: readonly Body[];
  /** Speed at which each gait's feet do not slide. */
  readonly strides: Readonly<Record<string, number>>;
  /** The player's body, also in `bodies`. */
  readonly player?: Body | null;
  /** Whether a person fits here without meeting a wall or street furniture. */
  readonly fits?: (x: number, y: number, z: number) => boolean;
}
/** The player only matters to people on the same level. */
export const playerNear = (w: PedestrianWorld, y: number): Body | null => { const p = w.player; return p && (p.y === undefined || Math.abs(p.y - y) < 2) ? p : null; };
export type PedestrianMode = 'path' | 'goto' | 'act' | 'sit_down' | 'seated' | 'stand_up';

/** One adult: follows a path or walks to a spot, steps round others, and sits or stands on cue. */
export class Pedestrian extends Actor {
  mode: PedestrianMode = 'path';
  /** Metres along the party's path. */
  s = 0;
  speed = 0;
  /** Steps aside for others, metres to the right. */
  private dodge = 0;
  private stuck = 0;
  /** While positive, others are ignored, which ends a stand-off. */
  private ghost = 0;
  /** Seconds that the player has been in the way. */
  balked = 0;
  /** 1 when seated, 0 when upright. */
  sitting = 0;
  psitting = 0;
  /** Set when the player stopped a sitting or rising body; it then waits. */
  private held = false;
  /** Where somebody standing about belongs, while they step aside. */
  private mark: { x: number; z: number; clip: string } | null = null;
  private goal: { x: number; z: number; h: number; lift: number; then: string } | null = null;
  seat: Seat | null = null;
  private timer = 0;
  private lift = 0;
  private readonly here = pathPoint();
  private readonly ahead = pathPoint();

  constructor(look: number, readonly model: Look, readonly party: number, readonly pace: number, time: number) { super(look, 'idle', time); }

  /** Sitting down, seated or getting up: the body follows a set line. */
  get fixed(): boolean { return this.mode === 'sit_down' || this.mode === 'seated' || this.mode === 'stand_up'; }

  override remember(): void { super.remember(); this.psitting = this.sitting; }

  override animate(dt: number): void { if (!this.held) super.animate(dt); }

  /** Stay as drawn at `k` between the last two steps, and wait there. */
  hold(k: number): void {
    this.x = this.px += (this.x - this.px) * k; this.z = this.pz += (this.z - this.pz) * k; this.y = this.py += (this.y - this.py) * k;
    this.sitting = this.psitting += (this.sitting - this.psitting) * k;
    this.held = true;
  }

  /** Stand at a point of a path straight away. */
  start(path: WalkPath, s: number, side: number, ground: Ground): void {
    const p = path.at(s, this.here), lat = clamp(side, -room(p.c), room(p.c)), x = p.x - p.dz * lat, z = p.z + p.dx * lat;
    this.s = s;
    this.lift = p.deck ? 0 : p.h;
    this.place(x, p.deck ? p.h : ground.sample(x, z) + p.h, z, headingOf(p.dx, p.dz));
  }

  /**
   * Walk along `path` towards `want` metres to the right of its middle. `limit` holds the walker back, for example
   * to stay level with friends.
   */
  follow(path: WalkPath, want: number, limit: number, gait: string, dt: number, w: PedestrianWorld): void {
    this.mode = 'path';
    this.mark = null;
    const here = path.at(this.s, this.here), [fx, fz] = facing(this.h);
    let aside = 0, slow = 1, calm = 1, pushX = 0, pushZ = 0, round: number | null = null, across = 0;
    this.ghost = Math.max(0, this.ghost - dt);
    for (const b of w.bodies) {
      const rx = b.x - this.x, rz = b.z - this.z, d = Math.hypot(rx, rz), you = b.party === PLAYER;
      if (d > 3.2 || d < 1e-4 || (b.y !== undefined && Math.abs(b.y - this.y) > 2)) continue;
      const own = you ? 0.66 : 0.5;
      if (d < own) { const k = (b.party === this.party ? 0.3 : 1) * (own - d) / d; pushX -= rx * k; pushZ -= rz * k; }
      if (b.party === this.party) continue; // friends keep formation instead
      const ahead = rx * fx + rz * fz, lat = -rx * fz + rz * fx;
      if (you && ahead < 0.3) {
        // Coming up from behind or across: step off the player's line.
        const [ax, az] = offLine(-rx, -rz, b), a = -ax * fz + az * fx;
        if (Math.abs(a) > Math.abs(aside)) aside = a;
      }
      if (you) {
        // Measured from the path, not from where the walker faces, so turning to pass does not change the decision.
        const on = rx * here.dx + rz * here.dz, mine = -(this.x - here.x) * here.dz + (this.z - here.z) * here.dx, theirs = mine - rx * here.dz + rz * here.dx;
        if (on > -0.1) { const way = passing(mine, theirs, room(here.c)); if (way !== null && Math.abs(want - theirs) < PASS) { round = way - want; across = way - mine; } }
        if (ahead > 0.05 && ahead < 1.5 && Math.abs(lat) < 0.56) calm = Math.min(calm, clamp((ahead - 0.76) * 1.6, 0, 1));
        continue;
      }
      if (ahead < 0.05 || Math.abs(lat) > 0.8) continue;
      // Pass on the side with more space already; dead ahead, keep left.
      const away = (lat > -0.08 ? -1 : 1) * (0.85 - Math.abs(lat)) * clamp(1.3 - ahead / 3.2, 0.2, 1);
      if (Math.abs(away) > Math.abs(aside)) aside = away;
      if (this.ghost <= 0 && ahead < 1.05 && Math.abs(lat) < 0.42) slow = Math.min(slow, clamp((ahead - 0.45) * 1.4, 0, 1));
    }
    if (round !== null) aside = round;
    this.dodge += (aside - this.dodge) * Math.min(1, dt * 4);
    const target = Math.min(limit, this.pace * 1.6) * Math.min(slow, calm);
    this.speed += clamp(target - this.speed, -3.5 * dt, 2.2 * dt);
    this.balked = calm < 0.35 ? this.balked + dt : Math.max(0, this.balked - dt * 2);
    this.stuck = slow < 0.35 ? this.stuck + dt : 0;
    if (this.stuck > 2.5) { this.ghost = 2.5; this.stuck = 0; }

    // Brought to a stop in front of the player: a step to the side comes first.
    if (calm < 0.5 && Math.abs(across) > 0.04) { const side = clamp(across * 4, -SIDESTEP, SIDESTEP); pushX = -here.dz * side; pushZ = here.dx * side; } else across = 0;

    const next = path.at(Math.min(path.length, this.s + 0.75 + this.speed * 0.45), this.ahead), r = room(next.c) + (round !== null ? 0.05 : 0), lat = clamp(want + this.dodge, -r, r);
    const tx = next.x - next.dz * lat - this.x, tz = next.z + next.dx * lat - this.z, turn = angleTo(this.h, headingOf(tx, tz));
    this.h += clamp(turn, -TURN * dt, TURN * dt);
    const [gx, gz] = facing(this.h), v = this.speed * clamp(1.25 - Math.abs(turn), 0.15, 1);
    const step = across ? dt : Math.min(1, dt * 3);
    let x = this.x + gx * v * dt + pushX * step, z = this.z + gz * v * dt + pushZ * step;
    this.s = path.project(x, z, this.s);
    // Come back to the walkable width at an ordinary pace, whether pushed out of it or returning from a bench.
    path.at(this.s, here);
    const ox = x - here.x, oz = z - here.z, off = Math.hypot(ox, oz), most = room(here.c) + 0.12;
    if (off > most) { const q = (off - Math.min(off - most, 1.1 * dt)) / off; x = here.x + ox * q; z = here.z + oz * q; }
    // Making way for the player never means stepping into a wall or a lamp post.
    const p = playerNear(w, this.y);
    if (p && w.fits && Math.hypot(p.x - x, p.z - z) < 1 && !w.fits(x, this.y, z) && w.fits(this.x, this.y, this.z)) { x = this.x; z = this.z; }
    this.x = x; this.z = z;
    this.settle(here.deck ? here.h : w.ground.sample(x, z) + here.h, dt);
    this.lift = here.deck ? this.y - w.ground.sample(x, z) : here.h;
    const pace = across ? Math.max(v, Math.hypot(pushX, pushZ)) : v;
    if (pace < 0.12) this.play(gait === 'walk_lead' ? 'lead' : 'idle');
    else this.play(gait, { rate: clamp(pace / ((w.strides[gait] ?? 1.2) * this.model.scale), 0.35, 1.7) });
  }

  private settle(y: number, dt: number): void { this.y += clamp(y - this.y, -CLIMB * dt, CLIMB * dt); }

  /** Walk straight to a nearby spot, turn to face `h`, then play `then`. */
  goTo(x: number, z: number, h: number, lift: number, then: string): void { this.mode = 'goto'; this.goal = { x, z, h, lift, then }; this.timer = this.balked = 0; this.mark = null; }

  /** Take a seat: walk to the front of it, turn round, sit. */
  goSit(seat: Seat): void {
    this.seat = seat;
    this.goTo(seat.x + seat.fx * SIT_BACK, seat.z + seat.fz * SIT_BACK, seat.h, seat.lift, 'sit_down');
  }

  /** Already seated when first seen. */
  sitNow(seat: Seat, clip: string): void { this.seat = seat; this.mode = 'seated'; this.sitting = this.psitting = 1; this.place(seat.x, seat.y, seat.z, seat.h); this.clip = this.last = clip; }

  /** Nobody is standing where this person's feet go when they sit down or get up. */
  clearSeat(w: PedestrianWorld): boolean {
    const p = playerNear(w, this.y), s = this.seat;
    return !p || !s || Math.hypot(s.x + s.fx * SIT_BACK - p.x, s.z + s.fz * SIT_BACK - p.z) > 0.8;
  }

  /** Somebody asked to stop here gives up: no seat, or as good a place as they could reach. */
  private settleFor(clip: string): void { this.goal = null; this.timer = this.balked = 0; this.speed = 0; this.mode = 'act'; this.play(clip); }

  /**
   * Standing about when the player walks up: step off their line, then drift back once they have gone. Only onto the
   * walkable width of `path`, and only where there is room.
   */
  giveWay(dt: number, w: PedestrianWorld, path: WalkPath): void {
    const p = playerNear(w, this.y), m = this.mark;
    let tx = m ? m.x : this.x, tz = m ? m.z : this.z, pace = 0.6;
    if (p) {
      const rx = this.x - p.x, rz = this.z - p.z, d = Math.hypot(rx, rz), [ax, az] = d < 1.7 ? offLine(rx, rz, p) : [0, 0], l = Math.hypot(ax, az);
      if (l > 0.02) {
        const home = m ?? { x: this.x, z: this.z }, ok = (x: number, z: number): boolean => {
          const q = path.at(path.project(x, z, this.s), this.here), most = Math.max(room(q.c), Math.hypot(home.x - q.x, home.z - q.z));
          return Math.hypot(x - q.x, z - q.z) <= most + 0.02 && Math.hypot(x - home.x, z - home.z) < 1.2 && (w.fits?.(x, this.y, z) ?? true);
        };
        const ux = ax / l, uz = az / l, need = Math.max(0.15, l);
        tx = this.x; tz = this.z;
        // Away from their line; failing that across it if nearly in front anyway; failing that back.
        const v = Math.hypot(p.vx ?? 0, p.vz ?? 0) || 1, tries: [number, number][] = [[ux * need, uz * need]];
        if (l > 0.5) tries.push([-ux * (1.5 - need), -uz * (1.5 - need)]);
        tries.push([((p.vx ?? 0) / v) * 0.35, ((p.vz ?? 0) / v) * 0.35]);
        for (const [x, z] of tries) if (ok(this.x + x, this.z + z)) { tx = this.x + x; tz = this.z + z; break; }
        pace = 1.15;
      } else if (m && Math.hypot(m.x - p.x, m.z - p.z) < 1.25) { tx = this.x; tz = this.z; } // still on their spot
    }
    const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz), clip = this.clip === 'walk' ? m?.clip ?? 'idle' : this.clip;
    if (d < 0.03) {
      this.speed = 0;
      if (this.clip === 'walk') this.play(clip, { fade: 0.35 });
      if (m && Math.hypot(m.x - this.x, m.z - this.z) < 0.04) this.mark = null;
      return;
    }
    this.mark = { x: m?.x ?? this.x, z: m?.z ?? this.z, clip };
    this.speed += clamp(Math.min(pace, 0.2 + d * 3) - this.speed, -4 * dt, 5 * dt);
    const step = Math.min(d, this.speed * dt);
    this.x += (dx / d) * step; this.z += (dz / d) * step;
    this.settle(w.ground.sample(this.x, this.z) + this.lift, dt);
    this.play('walk', { rate: clamp(this.speed / ((w.strides.walk ?? 1.2) * this.model.scale), 0.45, 1.2), fade: 0.2 });
  }

  standUp(): void { if (this.mode === 'seated') { this.mode = 'stand_up'; this.timer = 0; this.play('stand_up', { once: true, fade: 0.2 }); } }

  /** True when it is time to sit. Someone standing in the way is waited for, but not for ever. */
  private waitForSeat(dt: number, w: PedestrianWorld): boolean {
    if (this.clearSeat(w)) return true;
    this.balked += dt * 2; // the caller takes some of it off again
    if (this.balked > 4) { this.settleFor('idle'); return true; }
    return false;
  }

  /** Everything except following a path. */
  act(dt: number, w: PedestrianWorld, gait: string): void {
    if (this.held) this.held = false; else this.timer += dt;
    if (this.mode === 'goto' && this.goal) {
      const g = this.goal, p = playerNear(w, this.y);
      let dx = g.x - this.x, dz = g.z - this.z;
      const d = Math.hypot(dx, dz), near = p ? Math.hypot(p.x - this.x, p.z - this.z) : Infinity;
      this.balked = near < 1 && d > 0.07 ? this.balked + dt : Math.max(0, this.balked - dt);
      // Kept from the spot: a sitter walks on instead, others make do with where they are.
      if (this.balked > 4 || (d > 0.3 && this.timer >= 25)) { this.settleFor(g.then === 'sit_down' ? 'idle' : g.then); return; }
      if (d > 0.07 && this.timer < 25) {
        if (p && near < 1.1 && (p.x - this.x) * dx + (p.z - this.z) * dz > 0) {
          // Round the player, on whichever side is nearer.
          const rx = (p.x - this.x) / near, rz = (p.z - this.z) / near, side = rx * dz - rz * dx >= 0 ? 1 : -1;
          dx += -rz * side * 1.4 * d; dz += rx * side * 1.4 * d;
          const l = Math.hypot(dx, dz) / d;
          dx /= l; dz /= l;
        }
        const turn = angleTo(this.h, headingOf(dx, dz)), v = Math.min(this.pace, 0.25 + d * 1.6) * clamp(1.2 - Math.abs(turn) * 1.4, 0, 1);
        // Close in, shuffle straight to the mark instead of circling it.
        const [fx, fz] = d < 0.45 ? [dx / d, dz / d] : facing(this.h), step = Math.min(d, Math.max(v, d < 0.45 ? 0.35 : 0) * dt);
        if (d > 0.3) this.h += clamp(turn, -TURN * dt, TURN * dt);
        this.x += fx * step; this.z += fz * step;
        this.speed = v;
        this.lift += clamp(g.lift - this.lift, -0.5 * dt, 0.5 * dt);
        if (v > 0.12) this.play(gait, { rate: clamp(v / ((w.strides[gait] ?? 1.2) * this.model.scale), 0.45, 1.5) }); else this.play('idle');
      } else {
        const turn = angleTo(this.h, g.h);
        this.speed = 0;
        this.h += clamp(turn, -TURN * dt, TURN * dt);
        this.lift = g.lift;
        this.play(gait === 'walk_lead' ? 'lead' : 'idle');
        if (Math.abs(turn) < 0.03 && (g.then !== 'sit_down' || this.waitForSeat(dt, w))) {
          if (!this.goal) return;
          this.goal = null;
          this.timer = 0;
          if (g.then === 'sit_down') { this.mode = 'sit_down'; this.play('sit_down', { once: true, fade: 0.2 }); } else { this.mode = 'act'; this.play(g.then); }
        }
      }
      this.settle(w.ground.sample(this.x, this.z) + this.lift, dt);
      return;
    }
    const seat = this.seat;
    if (seat && (this.mode === 'sit_down' || this.mode === 'stand_up')) {
      const u = clamp(this.timer / SIT_SECONDS, 0, 1), k = this.mode === 'sit_down' ? u * u * (3 - 2 * u) : 1 - u * u * (3 - 2 * u), f = SIT_BACK * (1 - k);
      this.x = seat.x + seat.fx * f; this.z = seat.z + seat.fz * f; this.h = seat.h;
      this.sitting = k;
      this.settle(seat.y, dt);
      if (u >= 1) { if (this.mode === 'sit_down') { this.mode = 'seated'; this.play('sit', { from: this.look, fade: 0.25 }); } else { this.mode = 'act'; this.play('idle'); } }
    }
  }
}

/** Metres kept between the middle of a walker and the player when passing, and the least that will do where it is tight. */
const PASS = 0.78, SQUEEZE = 0.64, SIDESTEP = 0.6;
/** Where across the path to pass the player: the nearer side if there is room, otherwise the other; null if neither. */
function passing(mine: number, theirs: number, r: number): number | null {
  const most = r + 0.05, first = mine - theirs > 0.08 ? 1 : -1;
  for (const side of [first, -first]) {
    const q = clamp(theirs + side * PASS, -most, most);
    if ((q - theirs) * side >= SQUEEZE) return q;
  }
  return null;
}

/** The way off the player's line for somebody at (rx, rz) from them, as long as the distance still to go; nothing when already clear. */
function offLine(rx: number, rz: number, p: Body): [number, number] {
  const vx = p.vx ?? 0, vz = p.vz ?? 0, v = Math.hypot(vx, vz);
  if (v < 0.3) return [0, 0];
  const ux = vx / v, uz = vz / v, on = rx * ux + rz * uz, l = -rx * uz + rz * ux, need = 0.76 - Math.abs(l);
  if (on < -0.1 || on > 1.2 + v * 0.35 || need <= 0) return [0, 0];
  const side = l < 0 ? -1 : 1;
  return [-uz * side * need, ux * side * need];
}
