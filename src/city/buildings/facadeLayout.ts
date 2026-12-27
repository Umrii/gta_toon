import type { ArchitecturalProfile, WindowKitId } from './profiles';

/**
 * Pure façade layout: storey bands, window bays, frontage units and openings for one wall edge.
 * Coordinates are edge-local: u runs along the edge from its start (metres), y is absolute height (m ODN).
 * No Three.js here, so the rules can be unit-tested directly.
 */

export interface FloorBand {
  /** 0 = ground floor. */
  readonly index: number;
  readonly y0: number;
  readonly y1: number;
}

export type OpeningKind = 'window' | 'door' | 'shop' | 'ribbon' | 'glazed' | 'baywindow' | 'shutter';

export interface Opening {
  readonly kind: OpeningKind;
  readonly u0: number;
  readonly u1: number;
  readonly y0: number;
  readonly y1: number;
  readonly floor: number;
  readonly unit: number;
  /** Window kit for punched windows. */
  readonly kit?: WindowKitId;
  /** Door span inside a shop or glazed ground floor. */
  readonly door?: { readonly u0: number; readonly u1: number };
}

export interface FrontageUnit {
  readonly index: number;
  readonly u0: number;
  readonly u1: number;
  /** Street level in front of this unit (m ODN). */
  readonly groundY: number;
  readonly floors: readonly FloorBand[];
  readonly pilasters: boolean;
  readonly balustrade: boolean;
  /** Pedimented first-floor windows. */
  readonly detailed: boolean;
  readonly seed: number;
}

export interface EdgeLayout {
  readonly length: number;
  readonly party: boolean;
  readonly bayCentres: readonly number[];
  readonly units: readonly FrontageUnit[];
  readonly openings: readonly Opening[];
}

export interface VerticalZones {
  /** Top of the façade (eaves or parapet top). */
  readonly facadeTop: number;
  /** Flat roof surface (behind the parapet); equals facadeTop when there is no parapet. */
  readonly roofLine: number;
  /** Underside of the main cornice; storeys end here. */
  readonly corniceBottom: number;
  readonly parapet: number;
}

export interface EdgeInput {
  readonly length: number;
  readonly profile: ArchitecturalProfile;
  readonly zones: VerticalZones;
  /** Building base (m ODN); floors never start below it. */
  readonly base: number;
  /** Total storeys recorded for the building (OSM or estimated), if any. */
  readonly levels: number | null;
  /** True when this edge touches a neighbouring building: blank party wall. */
  readonly party: boolean;
  /** Top of a lower building against this edge (m ODN): storeys below it stay blank. */
  readonly blockedTop?: number;
  /** Houses on this street have ground-floor bay windows. */
  readonly bayWindows?: boolean;
  /** True for courtyard (inner ring) walls: plain windows, no entrances. */
  readonly rear: boolean;
  /** Building has commercial ground floor (pipeline `shop` flag). */
  readonly shop: boolean;
  /** Street level at edge-local u. */
  readonly groundAt: (u: number) => number;
  readonly seed: string;
}

export const MIN_STOREY_M = 2.6;
export const MAX_STOREY_M = 5.2;
const PILASTER_W = 0.45;
const FASCIA_H = 0.95;

/** Deterministic 0..1 hash (FNV-1a), shared with the generic building builder. */
export function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Small seeded PRNG (mulberry32) for sequences such as unit sizes. */
export function rng(seed: string): () => number {
  let a = Math.floor(hash01(seed) * 0xffffffff) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(items: readonly T[], t: number): T {
  return items[Math.min(items.length - 1, Math.floor(t * items.length))] as T;
}

export function verticalZones(base: number, facadeTop: number, flatRoof: boolean, profile: ArchitecturalProfile): VerticalZones {
  const height = facadeTop - base;
  const parapet = flatRoof ? Math.min(profile.parapetHeight, height * 0.08) : 0;
  const roofLine = facadeTop - parapet;
  const cornice = Math.min(profile.cornice.height, height * 0.05);
  return { facadeTop, roofLine, corniceBottom: roofLine - cornice, parapet };
}

/**
 * Storey bands between street level and the cornice. Uses the recorded level count when it gives a
 * plausible storey height, otherwise the profile's typical storey height.
 */
export function floorBands(groundY: number, corniceBottom: number, profile: ArchitecturalProfile, levels: number | null): FloorBand[] {
  const total = corniceBottom - groundY;
  if (total <= 0.5) return [];
  if (profile.singleStorey) return [{ index: 0, y0: groundY, y1: corniceBottom }];
  const ground = Math.min(profile.groundFloorHeight, total * 0.5);
  const body = total - ground;
  if (body < MIN_STOREY_M) return [{ index: 0, y0: groundY, y1: corniceBottom }];
  let uppers = Math.max(1, Math.round(body / profile.floorHeight));
  if (levels && levels > 1) {
    const storey = body / (Math.round(levels) - 1);
    if (storey >= MIN_STOREY_M && storey <= MAX_STOREY_M) uppers = Math.round(levels) - 1;
  }
  while (uppers > 1 && body / uppers < MIN_STOREY_M) uppers--;
  const weights = Array.from({ length: uppers }, (_, i) => profile.floorWeights[Math.min(i, profile.floorWeights.length - 1)] ?? 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  const bands: FloorBand[] = [{ index: 0, y0: groundY, y1: groundY + ground }];
  let y = groundY + ground;
  weights.forEach((w, i) => {
    const h = (body * w) / sum;
    const y1 = i === uppers - 1 ? corniceBottom : y + h;
    bands.push({ index: i + 1, y0: y, y1 });
    y = y1;
  });
  return bands;
}

/** Evenly spaced window bay centres along an edge, keeping a margin at both ends. */
export function bayCentres(length: number, profile: ArchitecturalProfile): number[] {
  const margin = Math.min(profile.edgeMargin, length * 0.2);
  const avail = length - 2 * margin;
  let n = Math.floor(avail / profile.bayWidth);
  if (n === 0 && avail >= profile.windowWidth + 0.6) n = 1;
  return Array.from({ length: n }, (_, k) => margin + ((k + 0.5) * avail) / n);
}

/** Group consecutive bays into frontage units of [min, max] bays (deterministic). */
export function unitBreaks(bays: number, profile: ArchitecturalProfile, seed: string): number[][] {
  const [lo, hi] = profile.unitBays;
  const random = rng(`${seed}:units`);
  const groups: number[][] = [];
  let i = 0;
  while (i < bays) {
    let size = lo + Math.floor(random() * (hi - lo + 1));
    if (bays - (i + size) < lo) size = bays - i;
    groups.push(Array.from({ length: Math.min(size, bays - i) }, (_, k) => i + k));
    i += size;
  }
  return groups;
}

export function layoutEdge(input: EdgeInput): EdgeLayout {
  const { length, profile, zones, party, rear } = input;
  const centres = party ? [] : bayCentres(length, profile);
  const groups = centres.length ? unitBreaks(centres.length, profile, input.seed) : [[]];
  const units: FrontageUnit[] = [];
  const openings: Opening[] = [];
  const half = profile.windowWidth / 2;

  groups.forEach((bays, unitIndex) => {
    const first = bays[0], last = bays[bays.length - 1];
    const u0 = unitIndex === 0 || first === undefined ? 0 : ((centres[first - 1] ?? 0) + (centres[first] ?? 0)) / 2;
    const u1 = unitIndex === groups.length - 1 || last === undefined ? length : ((centres[last] ?? 0) + (centres[last + 1] ?? 0)) / 2;
    const seed = hash01(`${input.seed}:u${unitIndex}`);
    // Street level in front of the unit; floors never start below the building base or too near the top.
    const street = input.groundAt((u0 + u1) / 2);
    const groundY = Math.min(Math.max(street, input.base), zones.corniceBottom - 3);
    const floors = floorBands(groundY, zones.corniceBottom, profile, input.levels);
    const unit: FrontageUnit = {
      index: unitIndex, u0, u1, groundY, floors,
      pilasters: !rear && hash01(`${input.seed}:p${unitIndex}`) < profile.pilasterChance && bays.length >= 3,
      balustrade: !rear && hash01(`${input.seed}:b${unitIndex}`) < profile.balustradeChance,
      detailed: !rear && hash01(`${input.seed}:d${unitIndex}`) < 0.7,
      seed,
    };
    units.push(unit);
    if (party || bays.length === 0) return;

    for (const band of floors) {
      const h = band.y1 - band.y0;
      if (input.blockedTop !== undefined && band.y0 < input.blockedTop - 0.4) continue;
      if (band.index === 0) {
        openings.push(...groundOpenings(input, unit, band, bays.map((b) => centres[b] ?? 0)));
        continue;
      }
      if (profile.ribbonGlazing && !rear) {
        const a = (centres[bays[0] ?? 0] ?? 0) - half;
        const b = (centres[bays[bays.length - 1] ?? 0] ?? 0) + half;
        const y0 = band.y0 + h * profile.sillRatio;
        openings.push({ kind: 'ribbon', u0: a, u1: b, y0, y1: Math.min(band.y1 - 0.3, y0 + h * profile.windowHeightRatio), floor: band.index, unit: unitIndex });
        continue;
      }
      const piano = band.index === 1 && unit.detailed && profile.firstFloorKit !== profile.windowKit;
      const kit: WindowKitId = rear ? 'plain' : piano ? profile.firstFloorKit : profile.windowKit;
      const ratio = profile.windowHeightRatio + (piano ? 0.06 : 0);
      const y0 = band.y0 + h * profile.sillRatio;
      // Leave room above for lintels/pediments within the storey.
      const y1 = Math.min(y0 + h * ratio, band.y1 - (kit === 'classical_pediment' ? 0.75 : 0.3));
      if (y1 - y0 < 0.8) continue;
      for (const b of bays) {
        const c = centres[b] ?? 0;
        openings.push({ kind: 'window', u0: c - half, u1: c + half, y0, y1, floor: band.index, unit: unitIndex, kit });
      }
    }
  });
  return { length, party, bayCentres: centres, units, openings };
}

function groundOpenings(input: EdgeInput, unit: FrontageUnit, band: FloorBand, bays: number[]): Opening[] {
  const { profile, rear } = input;
  const h = band.y1 - band.y0;
  const out: Opening[] = [];
  const half = profile.windowWidth / 2;
  const kit: WindowKitId = rear ? 'plain' : profile.windowKit;
  const windowAt = (c: number): Opening => {
    const y0 = band.y0 + Math.max(0.9, h * 0.25);
    return { kind: 'window', u0: c - half, u1: c + half, y0, y1: Math.min(band.y1 - 0.4, y0 + h * 0.55), floor: 0, unit: unit.index, kit };
  };
  if (rear) return bays.map(windowAt);

  if (profile.groundFloor === 'church') {
    const y0 = band.y0 + h * profile.sillRatio;
    const tall = (c: number): Opening => ({ kind: 'window', u0: c - half, u1: c + half, y0, y1: Math.min(band.y1 - 0.8, y0 + Math.min(h * profile.windowHeightRatio, profile.windowWidth * 4.2)), floor: 0, unit: unit.index, kit });
    return bays.map(tall);
  }
  if (profile.groundFloor === 'service') {
    const high = (c: number): Opening => ({ kind: 'window', u0: c - half, u1: c + half, y0: band.y0 + h * profile.sillRatio, y1: band.y0 + h * (profile.sillRatio + profile.windowHeightRatio), floor: 0, unit: unit.index, kit });
    const gate = Math.floor(unit.seed * bays.length);
    return bays.map((c, i) => (i === gate && h > 3.2 ? { kind: 'shutter', u0: c - 1.9, u1: c + 1.9, y0: band.y0 + 0.02, y1: band.y0 + Math.min(4, h - 0.7), floor: 0, unit: unit.index } : high(c)));
  }
  const doorAt = (c: number): Opening => {
    const w = profile.id === 'victorian_brick' || profile.groundFloor === 'house' ? 1.0 : 1.5;
    return { kind: 'door', u0: c - w / 2, u1: c + w / 2, y0: band.y0 + 0.15, y1: band.y0 + Math.min(profile.groundFloor === 'house' ? 2.65 : 3.3, h - 0.35), floor: 0, unit: unit.index };
  };
  const span0 = unit.u0 + PILASTER_W + 0.05, span1 = unit.u1 - PILASTER_W - 0.05;

  if (profile.groundFloor === 'glazed') {
    const doorC = span0 + (span1 - span0) * (0.2 + 0.6 * unit.seed);
    return [{
      kind: 'glazed', u0: span0, u1: span1, y0: band.y0 + 0.1, y1: band.y1 - 0.7, floor: 0, unit: unit.index,
      door: { u0: doorC - 0.9, u1: doorC + 0.9 },
    }];
  }
  // Shops: Retail profile always; other profiles with a commercial ground floor use shops on most units
  // and keep some entrances to the upper floors (as on Grey Street).
  const shopUnit = profile.groundFloor === 'shopfront' || (input.shop && unit.seed < 0.72);
  if (shopUnit && span1 - span0 >= 2.6) {
    const doorW = 1.2;
    const atStart = unit.seed < 0.5;
    const d0 = atStart ? span0 + 0.35 : span1 - 0.35 - doorW;
    return [{
      kind: 'shop', u0: span0, u1: span1, y0: band.y0, y1: band.y1 - FASCIA_H, floor: 0, unit: unit.index,
      door: { u0: d0, u1: d0 + doorW },
    }];
  }
  const doorBay = Math.min(bays.length - 1, Math.floor(unit.seed * bays.length));
  if (profile.groundFloor === 'house') {
    // Neighbouring houses pair their doors, as along most Tyneside terraces.
    const doorFirst = unit.index % 2 === 1;
    const wide = profile.bayWidth * 0.42;
    bays.forEach((c, i) => {
      if (bays.length > 1 ? (i === 0) === doorFirst : unit.seed < 0.5) out.push(doorAt(c));
      else if (input.bayWindows && c - wide > unit.u0 + 0.1 && c + wide < unit.u1 - 0.1) out.push({ kind: 'baywindow', u0: c - wide, u1: c + wide, y0: band.y0, y1: Math.min(band.y1 - 0.25, band.y0 + 2.75), floor: 0, unit: unit.index });
      else out.push(windowAt(c));
    });
    return out;
  }
  bays.forEach((c, i) => out.push(i === doorBay ? doorAt(c) : windowAt(c)));
  return out;
}

export const LAYOUT_CONSTANTS = { PILASTER_W, FASCIA_H } as const;
