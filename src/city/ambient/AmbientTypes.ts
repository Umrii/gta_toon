/** Data written by scripts/map-pipeline/pedestrian.py. Local metres: x east, z south, y up. */
export type EdgeKind = 'p' | 's' | 'f' | 'x' | 'm' | 'l' | 'd';

export interface EdgeRecord {
  readonly a: number;
  readonly b: number;
  /** p pavement, s pedestrian street, f path, x crossing, m side-street mouth, l link, d bridge deck. */
  readonly k: EdgeKind;
  /** People per 100 m at normal density. */
  readonly w: number;
  /** How likely dog walkers are, 0 to 3. */
  readonly g: number;
  readonly n?: number;
  /** Beside the river. */
  readonly v?: number;
  /** x, z, height above the terrain (absolute for decks), free half-width; repeated. */
  readonly p: readonly number[];
}

export interface PedestrianFile {
  readonly nodes: readonly number[];
  readonly names: readonly string[];
  readonly edges: readonly EdgeRecord[];
  /** Prop index, lift above the terrain, edge (-1 if out of reach), metres along it, standing place in front x, z. */
  readonly benches: readonly (readonly [number, number, number, number, number, number])[];
  /** Railing viewpoints: x, z, lift, facing x, z, edge, metres along it. */
  readonly views: readonly (readonly [number, number, number, number, number, number, number])[];
  /** Pigeon spots: x, z, radius, spots they can fly to. */
  readonly pigeons: readonly (readonly [number, number, number, readonly number[]])[];
  readonly loops: readonly { readonly n: string; readonly p: readonly number[] }[];
  /** x, y, z, facing x, z, flight loop, place on it (in loop points), kind. */
  readonly perches: readonly (readonly [number, number, number, number, number, number, number, string])[];
}

export interface Ground { sample(x: number, z: number): number }

/** Something to walk round. */
export interface Body {
  readonly x: number;
  readonly z: number;
  /** Ground speed. */
  readonly speed: number;
  /** Members of one party do not avoid each other here; they keep formation instead. */
  readonly party: number;
  /** Feet height; given for the player, who may be on a bridge above or below. */
  readonly y?: number;
  /** Where the player is trying to go, m/s, also while something is in the way. */
  readonly vx?: number;
  readonly vz?: number;
}
/** `Body.party` of the player. */
export const PLAYER = -1;

/** Direction an actor with heading `h` faces; 0 is north (-z), positive turns left, as for the player. */
export const facing = (h: number): [number, number] => [-Math.sin(h), -Math.cos(h)];
export const headingOf = (x: number, z: number): number => Math.atan2(-x, -z);
export const angleTo = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
