import type { Actor } from './Actor';
import { angleTo, facing } from './AmbientTypes';
import type { Dog } from './Dog';
import type { Pedestrian } from './Pedestrian';

/**
 * The space a person or dog takes up: an upright shape whose outline from above is a rounded rectangle. When the
 * rounding equals both half widths it is a vertical capsule. Kept apart from the drawn model.
 */
export interface Solid {
  id: string;
  kind: 'person' | 'dog';
  /** Middle of the shape. */
  x: number;
  y: number;
  z: number;
  /** Heading; 0 faces north, positive turns left. */
  h: number;
  /** Half size across, up and along the heading, including the rounding. */
  hx: number;
  hy: number;
  hz: number;
  round: number;
}

/** Radius of a standing adult, and height of the models at scale 1. Measured on the posed models, arms aside. */
export const PERSON_RADIUS = 0.27, PERSON_HEIGHT = 1.8;
/** Sitting: top of the head, half width, and reach from the root behind to the back and ahead to the toes. */
const SEATED = { height: 1.45, half: 0.25, back: 0.18, front: 0.56, round: 0.12 };
/** A dog at scale 1: half width, and reach from the root to the rump and the nose. The tail is not solid. */
const DOG = { half: 0.16, back: 0.4, front: 0.54, height: 0.8 };
/** The player can step up 0.4 m, so even a terrier must be taller than that or it would be walked over. */
export const DOG_MIN_HEIGHT = 0.62;

export const solid = (): Solid => ({ id: '', kind: 'person', x: 0, y: 0, z: 0, h: 0, hx: 0, hy: 0, hz: 0, round: 0 });
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

function pose(a: Actor, k: number, forward: number, out: Solid): void {
  out.h = a.ph + angleTo(a.ph, a.h) * k;
  const [fx, fz] = facing(out.h);
  out.x = mix(a.px, a.x, k) + fx * forward;
  out.z = mix(a.pz, a.z, k) + fz * forward;
  out.y = mix(a.py, a.y, k) + out.hy;
}

/** A person's solid at the moment that is drawn: `k` of the way between the last two simulation steps. */
export function personSolid(m: Pedestrian, k: number, out: Solid): Solid {
  const sit = mix(m.psitting, m.sitting, k), s = m.model.scale;
  out.id = m.id; out.kind = 'person';
  out.hy = mix(PERSON_HEIGHT, SEATED.height, sit) * s / 2;
  out.hx = mix(PERSON_RADIUS, SEATED.half, sit);
  out.hz = mix(PERSON_RADIUS, (SEATED.back + SEATED.front) / 2, sit);
  out.round = mix(PERSON_RADIUS, SEATED.round, sit);
  pose(m, k, sit * (SEATED.front - SEATED.back) / 2, out);
  return out;
}

export function dogSolid(d: Dog, k: number, out: Solid): Solid {
  const s = d.scale;
  out.id = d.id; out.kind = 'dog';
  out.hx = Math.max(0.12, DOG.half * s);
  out.hz = ((DOG.back + DOG.front) / 2) * s;
  out.hy = Math.max(DOG_MIN_HEIGHT, DOG.height * s) / 2;
  out.round = 0.1;
  pose(d, k, ((DOG.front - DOG.back) / 2) * s, out);
  return out;
}

export interface Gap { d: number; nx: number; nz: number }

/** Free distance between a solid's side and an upright circle, and the direction from the solid to it. */
export function gapTo(s: Solid, x: number, z: number, radius: number, out: Gap): Gap {
  const [fx, fz] = facing(s.h), rx = x - s.x, rz = z - s.z, along = rx * fx + rz * fz, across = -rx * fz + rz * fx;
  const qx = Math.abs(across) - (s.hx - s.round), qz = Math.abs(along) - (s.hz - s.round), ox = Math.max(0, qx), oz = Math.max(0, qz), l = Math.hypot(ox, oz);
  let a: number, b: number;
  if (l > 1e-9) { a = (ox / l) * (across < 0 ? -1 : 1); b = (oz / l) * (along < 0 ? -1 : 1); } else if (qx > qz) { a = across < 0 ? -1 : 1; b = 0; } else { a = 0; b = along < 0 ? -1 : 1; }
  out.d = l + Math.min(0, Math.max(qx, qz)) - s.round - radius;
  out.nx = -a * fz + b * fx;
  out.nz = a * fx + b * fz;
  return out;
}
