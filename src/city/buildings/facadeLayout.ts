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

export type OpeningKind = 'window' | 'door' | 'shop' | 'ribbon' | 'glazed' | 'baywindow' | 'shutter' | 'passage';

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
  /** Shopfronts: whether a pilaster closes each end (false where the front carries on round a bend). */
  readonly ends?: readonly [boolean, boolean];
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
  /** This wall piece holds the unit's start (joins and downpipes) and its middle (chimneys). */
  readonly start: boolean;
  readonly main: boolean;
}

export interface EdgeLayout {
  readonly length: number;
  readonly party: boolean;
  readonly bayCentres: readonly number[];
  readonly units: readonly FrontageUnit[];
  readonly openings: readonly Opening[];
  /** Frontage units in the whole run this wall piece belongs to. */
  readonly runUnits: number;
  /** Why the wall is blank, when that is intended. */
  readonly note?: string;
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
  /** Top of whatever stands against the wall at u (m ODN), sampled along the run. */
  readonly coverAt?: (u: number) => number;
  /** Upper floor lines shared by the whole building (m ODN), and the ground-floor height at its typical street level. */
  readonly lines?: readonly number[];
  readonly nominalGround?: number;
  /** Archways that streets and paths run into: centre along the run and width (metres). */
  readonly passages?: readonly { readonly u: number; readonly w: number }[];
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
/** Lowest usable ground floor under a shared floor line, narrowest window and shortest wall that gets one. */
const MIN_GROUND_M = 2.2;
const MIN_WINDOW_M = 0.6;
const MIN_WINDOW_WALL_M = 1.9;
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

/** Evenly spaced window bay centres along a wall, keeping a margin at both ends. Short walls get one centred bay. */
export function bayCentres(length: number, profile: ArchitecturalProfile): number[] {
  const margin = Math.min(profile.edgeMargin, length * 0.2);
  const avail = length - 2 * margin;
  let n = Math.round(avail / profile.bayWidth);
  while (n > 1 && avail / n < Math.max(profile.bayWidth * 0.84, profile.ribbonGlazing ? 0 : profile.windowWidth + 0.55)) n--;
  if (n === 0 && length >= MIN_WINDOW_WALL_M) n = 1;
  return Array.from({ length: n }, (_, k) => margin + ((k + 0.5) * avail) / n);
}

/** Group consecutive bays into frontage units of [min, max] bays (deterministic). */
export function unitBreaks(bays: number, profile: ArchitecturalProfile, seed: string, limit = Infinity): number[][] {
  const lo = Math.min(profile.unitBays[0], limit), hi = Math.min(profile.unitBays[1], limit);
  const random = rng(`${seed}:units`);
  const groups: number[][] = [];
  let i = 0;
  while (i < bays) {
    let size = lo + Math.floor(random() * (hi - lo + 1));
    if (bays - (i + size) < lo && bays - i <= limit * 1.5) size = bays - i;
    groups.push(Array.from({ length: Math.min(size, bays - i) }, (_, k) => i + k));
    i += size;
  }
  return groups;
}

/**
 * Upper floor lines (m ODN) shared by a whole building, from its typical street level, so rows of windows
 * run level round every corner. Empty for single-storey buildings.
 */
export function storeyLines(streetY: number, corniceBottom: number, profile: ArchitecturalProfile, levels: number | null): number[] {
  return floorBands(Math.min(streetY, corniceBottom - 3), corniceBottom, profile, levels).slice(1).map((b) => b.y0);
}

/** Storeys of one frontage on a building's shared floor lines: the slope is taken up below the first line. */
export function bandsOnLines(groundY: number, corniceBottom: number, lines: readonly number[], profile: ArchitecturalProfile): FloorBand[] {
  if (corniceBottom - groundY <= 0.5) return [];
  const reach = lines.filter((y) => corniceBottom - y >= MIN_GROUND_M); // a lower wall of a taller building
  let ls = reach.filter((y) => y - groundY >= MIN_GROUND_M);
  if (ls.length && ls.length === reach.length) { // low end of a slope: add storeys below the shared lines
    let low = ls[0]!;
    while (low - groundY > profile.groundFloorHeight + MIN_STOREY_M) { low -= profile.floorHeight; ls = [low, ...ls]; }
  }
  // High end of a slope: if losing a shared line would leave a double-height ground floor, set a local line instead.
  const next = ls[0] ?? corniceBottom, local = groundY + MIN_GROUND_M + 0.2;
  if (ls.length < reach.length && next - groundY > profile.groundFloorHeight + 1.4 && next - local >= MIN_GROUND_M) ls = [local, ...ls];
  const ys = [groundY, ...ls, corniceBottom];
  return ys.slice(1).map((y1, index) => ({ index, y0: ys[index]!, y1 }));
}

/** One wall edge on its own. */
export function layoutEdge(input: EdgeInput): EdgeLayout {
  return layoutRun(input, [])[0]!;
}

/** Sampled obstruction and wall pieces of one run, used to keep openings on solid, visible wall. */
class RunGuide {
  readonly cuts: readonly number[];
  private readonly cover: readonly number[];
  private readonly step: number;
  /** Archways on this run; everything else keeps clear of them. */
  readonly arches: readonly Opening[];

  constructor(private readonly input: EdgeInput, breaks: readonly number[]) {
    this.cuts = [0, ...breaks, input.length];
    const n = input.coverAt ? Math.max(1, Math.ceil(input.length / 0.5)) : 1;
    this.step = input.length / n;
    this.cover = Array.from({ length: n }, (_, i) => Math.max(input.blockedTop ?? -Infinity, input.coverAt?.((i + 0.5) * this.step) ?? -Infinity));
    this.arches = this.archways();
  }

  private archways(): Opening[] {
    const { input, cuts } = this, out: Opening[] = [];
    if (input.party) return out;
    for (const { u, w } of input.passages ?? []) {
      let k = 0;
      while (k + 2 < cuts.length && u > cuts[k + 1]!) k++;
      const width = Math.min(w, cuts[k + 1]! - cuts[k]! - 0.4), c = Math.min(Math.max(u, cuts[k]! + 0.2 + width / 2), cuts[k + 1]! - 0.2 - width / 2), y = Math.min(this.street(c - width / 2), this.street(c + width / 2));
      const top = Math.min(y + (w > 3.5 ? 4.1 : 2.8), input.zones.corniceBottom - 0.3);
      if (width < 1.5 || top - y < 2.1 || out.some((o) => o.u0 < c + width / 2 + 0.3 && o.u1 > c - width / 2 - 0.3)) continue;
      out.push({ kind: 'passage', u0: c - width / 2, u1: c + width / 2, y0: Math.max(input.base, y - 0.3), y1: top, floor: 0, unit: 0 });
    }
    return out;
  }

  street(u: number): number {
    return Math.min(Math.max(this.input.groundAt(u), this.input.base), this.input.zones.corniceBottom - 3);
  }

  /** The recorded roof is barely above the ground here, so there is no wall to put a window in. */
  buried(u0: number, u1: number): boolean {
    return this.input.zones.corniceBottom - this.input.groundAt((u0 + u1) / 2) < 2.4;
  }

  /** Top of the highest thing standing against the wall between two points. */
  hidden(u0: number, u1: number): number {
    let top = -Infinity;
    const last = this.cover.length - 1;
    for (const o of this.arches) if (o.u0 - 0.35 < u1 && o.u1 + 0.35 > u0) top = o.y1 + 0.35;
    for (let i = Math.max(0, Math.floor(u0 / this.step)); i <= Math.min(last, Math.floor(u1 / this.step)); i++) top = Math.max(top, this.cover[i]!);
    return top;
  }

  open(u0: number, u1: number, y0: number): boolean {
    return this.hidden(u0, u1) < y0 - 0.1;
  }

  /** Fit an opening of width w near c onto one flat piece of the wall: slide it, move it next door or narrow it. */
  fit(c: number, w: number, pad: number, reach: number): Bay | null {
    const { cuts } = this;
    let k = 0;
    while (k + 2 < cuts.length && c > cuts[k + 1]!) k++;
    const within = (i: number): Bay | null => {
      const a = cuts[i], b = cuts[i + 1];
      if (a === undefined || b === undefined || b - a - 2 * pad < w) return null;
      return { c: Math.min(Math.max(c, a + pad + w / 2), b - pad - w / 2), w };
    };
    const here = within(k);
    if (here) return here;
    const beside = [within(k - 1), within(k + 1)].filter((q): q is Bay => q !== null && Math.abs(q.c - c) <= reach).sort((p, q) => Math.abs(p.c - c) - Math.abs(q.c - c))[0];
    if (beside) return beside;
    const room = cuts[k + 1]! - cuts[k]! - 2 * Math.min(pad, 0.2);
    return room >= MIN_WINDOW_M ? { c: (cuts[k]! + cuts[k + 1]!) / 2, w: Math.min(w, room) } : null;
  }

  /** Stretches of [u0, u1] that are flat, unhidden above y0 and at least `min` long. */
  spans(u0: number, u1: number, y0: number, min: number): Span[] {
    const out: Span[] = [];
    for (let k = 0; k + 1 < this.cuts.length; k++) {
      const a = Math.max(u0, this.cuts[k]! + (k ? 0.06 : 0)), b = Math.min(u1, this.cuts[k + 1]! - (k + 2 < this.cuts.length ? 0.06 : 0));
      if (b - a < min) continue;
      let from = a;
      for (let i = Math.floor(a / this.step); i <= Math.min(this.cover.length - 1, Math.floor((b - 1e-6) / this.step)); i++) {
        const arch = this.arches.some((o) => o.u0 - 0.3 < (i + 1) * this.step && o.u1 + 0.3 > i * this.step && o.y1 + 0.35 > y0);
        if (!arch && this.cover[i]! < y0 - 0.1) continue;
        if (i * this.step - 0.35 - from >= min) out.push({ a: from, b: i * this.step - 0.35, start: from === u0, end: false });
        from = Math.max(from, (i + 1) * this.step + 0.35);
      }
      if (b - from >= min) out.push({ a: from, b, start: from === u0, end: b === u1 });
    }
    return out;
  }
}

interface Bay { readonly c: number; readonly w: number }
interface Span { readonly a: number; readonly b: number; readonly start: boolean; readonly end: boolean }

/**
 * Lay out one continuous façade that may consist of several nearly straight footprint edges. Bays are
 * spread over the whole run, then every opening is placed on a single flat piece, so no window crosses
 * a corner. `breaks` are the inner corners (metres along the run); one layout per piece is returned.
 */
export function layoutRun(input: EdgeInput, breaks: readonly number[]): EdgeLayout[] {
  const { length, profile, zones, party, rear } = input;
  const guide = new RunGuide(input, breaks), curved = breaks.length > 0;
  const centres = party ? [] : bayCentres(length, profile);
  // Long level fronts on a slope are divided so that no frontage has to climb more than about two metres.
  let climb = 0;
  if (centres.length) { const ys = [0.02, 0.25, 0.5, 0.75, 0.98].map((t) => guide.street(length * t)); climb = Math.max(...ys) - Math.min(...ys); }
  const groups = centres.length ? unitBreaks(centres.length, profile, input.seed, climb > 2 ? Math.max(1, Math.floor((centres.length * 2) / climb)) : Infinity) : [[]];
  const units: FrontageUnit[] = [];
  const openings: Opening[] = [];
  let edgeOfLast = -Infinity; // right-hand side of the last bay placed, across units
  const spacing = length / Math.max(1, centres.length), pad = profile.windowKit === 'classical' ? 0.3 : 0.2;

  groups.forEach((bays, unitIndex) => {
    const first = bays[0], last = bays[bays.length - 1];
    const u0 = unitIndex === 0 || first === undefined ? 0 : ((centres[first - 1] ?? 0) + (centres[first] ?? 0)) / 2;
    const u1 = unitIndex === groups.length - 1 || last === undefined ? length : ((centres[last] ?? 0) + (centres[last + 1] ?? 0)) / 2;
    const seed = hash01(`${input.seed}:u${unitIndex}`);
    // Street level in front of the unit; floors never start below the building base or too near the top.
    const groundY = guide.street((u0 + u1) / 2);
    const floors = input.lines && !profile.singleStorey ? bandsOnLines(groundY, zones.corniceBottom, input.lines, profile) : floorBands(groundY, zones.corniceBottom, profile, input.levels);
    const unit: FrontageUnit = {
      index: unitIndex, u0, u1, groundY, floors, start: true, main: true,
      pilasters: !rear && !curved && hash01(`${input.seed}:p${unitIndex}`) < profile.pilasterChance && bays.length >= 3,
      balustrade: !rear && hash01(`${input.seed}:b${unitIndex}`) < profile.balustradeChance,
      detailed: !rear && hash01(`${input.seed}:d${unitIndex}`) < 0.7,
      seed,
    };
    units.push(unit);
    if (party || bays.length === 0) return;

    const row: Bay[] = [];
    for (const b of bays) {
      const q = guide.fit(centres[b] ?? 0, profile.windowWidth, Math.min(pad, Math.max(0.12, (length - profile.windowWidth) / 2)), spacing * 0.6);
      if (q && q.c - q.w / 2 - edgeOfLast >= (profile.ribbonGlazing ? 0.05 : 0.35)) { row.push(q); edgeOfLast = q.c + q.w / 2; }
    }
    const clear = (o: Opening): boolean => guide.open(o.u0, o.u1, o.y0) && guide.street((o.u0 + o.u1) / 2) < o.y0 - 0.25;
    for (const band of floors) {
      const h = band.y1 - band.y0;
      if (band.index === 0) { openings.push(...groundOpenings(input, unit, band, row, guide)); continue; }
      if (profile.ribbonGlazing && !rear) {
        const y0 = band.y0 + h * profile.sillRatio, y1 = Math.min(band.y1 - 0.3, y0 + h * profile.windowHeightRatio), half = profile.windowWidth / 2;
        for (const s of guide.spans(Math.max(u0, (centres[first ?? 0] ?? 0) - half), Math.min(u1, (centres[last ?? 0] ?? 0) + half), y0, 0.7)) {
          const o: Opening = { kind: 'ribbon', u0: s.a, u1: s.b, y0, y1, floor: band.index, unit: unitIndex };
          if (clear(o)) openings.push(o);
        }
        continue;
      }
      const piano = unit.detailed && profile.firstFloorKit !== profile.windowKit && (input.lines ? Math.abs(band.y0 - (input.lines[0] ?? 0)) < 0.01 : band.index === 1);
      const kit: WindowKitId = rear ? 'plain' : piano ? profile.firstFloorKit : profile.windowKit;
      const ratio = profile.windowHeightRatio + (piano ? 0.06 : 0);
      // Leave room above for lintels/pediments within the storey.
      const [y0, y1] = proportion(profile, band.y0 + h * profile.sillRatio, band.y0 + h * (profile.sillRatio + ratio), band.y0 + 0.5, band.y1 - (kit === 'classical_pediment' ? 0.75 : 0.3));
      if (y1 - y0 < 0.8) continue;
      for (const { c, w } of row) {
        const o: Opening = { kind: 'window', u0: c - w / 2, u1: c + w / 2, y0: Math.max(y0, y1 - w * 4), y1, floor: band.index, unit: unitIndex, kit };
        if (clear(o)) openings.push(o);
      }
    }
  });
  for (const o of guide.arches) openings.push({ ...o, unit: Math.max(0, units.findIndex((u) => (o.u0 + o.u1) / 2 <= u.u1)) });
  return split(input, guide, centres, units, openings);
}

/** Keep a window between about 1:2.4 (upright sash) and 2.1:1 (industrial strip), inside [lo, hi]. */
function proportion(profile: ArchitecturalProfile, y0: number, y1: number, lo: number, hi: number): [number, number] {
  const w = profile.windowWidth, top = Math.min(y1, hi);
  const h = Math.min(Math.max(top - y0, w / 2.1), w * 2.4);
  const head = Math.min(hi, Math.max(top, lo + h));
  return [Math.max(lo, head - h), head];
}

/** Cut a run's layout back into one layout per footprint edge, in edge-local metres. */
function split(input: EdgeInput, guide: RunGuide, centres: readonly number[], units: readonly FrontageUnit[], openings: readonly Opening[]): EdgeLayout[] {
  const { cuts } = guide, { party } = input;
  return cuts.slice(1).map((b, k) => {
    const a = cuts[k]!, length = b - a, inside = (u: number): boolean => u >= a && (u < b || k + 2 === cuts.length);
    const mine = openings.filter((o) => inside((o.u0 + o.u1) / 2)).map((o): Opening => (a === 0 ? o : { ...o, u0: o.u0 - a, u1: o.u1 - a, ...(o.door ? { door: { u0: o.door.u0 - a, u1: o.door.u1 - a } } : {}) }));
    const parts = units.filter((u) => Math.min(u.u1, b) - Math.max(u.u0, a) > 1e-6).map((u): FrontageUnit => ({
      ...u, u0: Math.max(u.u0, a) - a, u1: Math.min(u.u1, b) - a, start: u.u0 >= a, main: inside((u.u0 + u.u1) / 2),
    }));
    let note: string | undefined;
    if (!mine.length && !party) note = guide.buried(a, b) ? 'below_street' : guide.hidden(a, b) > Math.max(...units.map((u) => u.floors[u.floors.length - 1]?.y0 ?? -Infinity)) + 0.5 ? 'neighbour_blocked' : cuts.length > 2 ? 'between_bays' : length < MIN_WINDOW_WALL_M ? 'short_return' : undefined;
    return { length, party, bayCentres: centres.filter(inside).map((c) => c - a), units: parts, openings: mine, runUnits: units.length, ...(note ? { note } : {}) };
  });
}

function groundOpenings(input: EdgeInput, unit: FrontageUnit, band: FloorBand, bays: readonly Bay[], guide: RunGuide): Opening[] {
  const { profile, rear } = input;
  const h = band.y1 - band.y0;
  const kit: WindowKitId = rear ? 'plain' : profile.windowKit;
  const base = { floor: 0, unit: unit.index } as const;
  const visible = (o: Opening): boolean => guide.open(o.u0, o.u1, o.y0) && (o.kind !== 'window' || guide.street((o.u0 + o.u1) / 2) < o.y0 - 0.25);
  // Ground-floor windows hang from the shared first-floor line, so they too stay level along a slope.
  const nominal = Math.min(input.nominalGround ?? h, h + 1.2), floor = band.y1 - nominal;
  const windowAt = ({ c, w }: Bay): Opening => {
    const sill = floor + Math.max(0.9, nominal * 0.25);
    const [y0, y1] = proportion(profile, sill, sill + nominal * 0.55, band.y0 + 0.6, band.y1 - 0.4);
    return { kind: 'window', u0: c - w / 2, u1: c + w / 2, y0: Math.max(y0, y1 - w * 4), y1, ...base, kit };
  };
  const finish = (list: readonly Opening[]): Opening[] => list.filter((o) => visible(o) && o.y1 - o.y0 >= (o.kind === 'window' ? 0.75 : 1.7));
  if (rear) return finish(bays.map(windowAt));

  if (profile.groundFloor === 'church') {
    const y0 = band.y0 + h * profile.sillRatio;
    return finish(bays.map(({ c, w }) => ({ kind: 'window', u0: c - w / 2, u1: c + w / 2, y0, y1: Math.min(band.y1 - 0.8, y0 + Math.min(h * profile.windowHeightRatio, w * 4.2)), ...base, kit })));
  }
  if (profile.groundFloor === 'service') {
    const gate = Math.floor(unit.seed * bays.length);
    return finish(bays.map((bay, i): Opening => {
      const door = i === gate && h > 3.2 ? guide.fit(bay.c, Math.min(3.8, profile.bayWidth - 0.8), 0.25, 0.6) : null;
      const gap = Math.min(...[bays[i - 1], bays[i + 1]].map((q) => (q && door ? Math.abs(q.c - door.c) - q.w / 2 : Infinity)));
      if (door && door.w >= 2.2 && gap > door.w / 2 + 0.3) return { kind: 'shutter', u0: door.c - door.w / 2, u1: door.c + door.w / 2, y0: guide.street(door.c) + 0.02, y1: Math.min(band.y1 - 0.7, guide.street(door.c) + 4), ...base };
      const [y0, y1] = proportion(profile, band.y0 + h * profile.sillRatio, band.y0 + h * (profile.sillRatio + profile.windowHeightRatio), band.y0 + 0.6, band.y1 - 0.4);
      return { kind: 'window', u0: bay.c - bay.w / 2, u1: bay.c + bay.w / 2, y0, y1, ...base, kit };
    }));
  }
  const house = profile.groundFloor === 'house';
  const doorAt = (bay: Bay): Opening => {
    // Entrances start at the pavement in front of them, not at the middle of the frontage.
    const room = Math.min(...bays.map((q) => (q === bay ? Infinity : (Math.abs(q.c - bay.c) - q.w / 2 - 0.2) * 2)));
    const want = Math.min(room, profile.id === 'victorian_brick' || house ? 1.0 : 1.5), w = Math.min(want, bay.w >= profile.windowWidth ? guide.fit(bay.c, want, 0.12, 0.5)?.w ?? bay.w : bay.w), y = guide.street(bay.c);
    if (w < 0.85) return windowAt(bay);
    const c = w > bay.w ? guide.fit(bay.c, w, 0.12, 0.5)?.c ?? bay.c : bay.c;
    return { kind: 'door', u0: c - w / 2, u1: c + w / 2, y0: y + 0.15, y1: Math.min(y + (house ? 2.65 : 3.3), band.y1 - 0.35), ...base };
  };
  const span0 = unit.u0 + PILASTER_W + 0.05, span1 = unit.u1 - PILASTER_W - 0.05;

  if (profile.groundFloor === 'glazed') {
    const doorC = span0 + (span1 - span0) * (0.2 + 0.6 * unit.seed), out: Opening[] = [];
    for (const s of guide.spans(span0, span1, band.y0 + 0.6, 0.9)) {
      // Glazing steps down a slope in bays, so it neither floats nor sinks into the pavement.
      const rise = Math.abs(guide.street(s.b) - guide.street(s.a)), n = Math.min(Math.max(1, Math.ceil(rise / 0.45)), Math.max(1, Math.floor((s.b - s.a) / 1.6)));
      for (let i = 0; i < n; i++) {
        const a = s.a + ((s.b - s.a) * i) / n + (i ? 0.08 : 0), b = s.a + ((s.b - s.a) * (i + 1)) / n - (i + 1 < n ? 0.08 : 0), y = Math.max(guide.street(a), guide.street(b));
        const door = doorC >= a && doorC < b && b - a > 2.4 ? Math.min(Math.max(doorC, a + 1.1), b - 1.1) : null;
        out.push({ kind: 'glazed', u0: a, u1: b, y0: y + 0.1, y1: band.y1 - 0.7, ...base, ...(door !== null ? { door: { u0: door - 0.9, u1: door + 0.9 } } : {}) });
      }
    }
    return finish(out);
  }
  // Shops: Retail profile always; other profiles with a commercial ground floor use shops on most units
  // and keep some entrances to the upper floors (as on Grey Street).
  const shopUnit = profile.groundFloor === 'shopfront' || (input.shop && unit.seed < 0.72);
  const top = Math.min(band.y1 - FASCIA_H, band.y0 + 3.9);
  if (shopUnit && span1 - span0 >= 2.6 && top - band.y0 >= 2.2) {
    const pieces = guide.spans(span0, span1, band.y0 + 0.6, 1);
    const main = pieces.reduce<Span | null>((m, s) => (!m || s.b - s.a > m.b - m.a ? s : m), null);
    if (main && main.b - main.a >= 1.9) {
      const doorW = 1.2, d0 = unit.seed < 0.5 ? main.a + 0.35 : main.b - 0.35 - doorW;
      return finish(pieces.map((s): Opening => ({ kind: 'shop', u0: s.a, u1: s.b, y0: band.y0, y1: top, ...base, ends: [s.start, s.end], ...(s === main ? { door: { u0: d0, u1: d0 + doorW } } : {}) })));
    }
  }
  const doorBay = Math.min(bays.length - 1, Math.floor(unit.seed * bays.length));
  if (house) {
    // Neighbouring houses pair their doors, as along most Tyneside terraces.
    const doorFirst = unit.index % 2 === 1, wide = profile.bayWidth * 0.42;
    return finish(bays.map((bay, i): Opening => {
      const { c } = bay;
      if (bays.length > 1 ? (i === 0) === doorFirst : unit.seed < 0.5) return doorAt(bay);
      const front = input.bayWindows && bays.every((q) => q === bay || Math.abs(q.c - c) - q.w / 2 > wide + 0.1) && c - wide > unit.u0 + 0.1 && c + wide < unit.u1 - 0.1 && guide.spans(c - wide, c + wide, band.y0 + 0.6, wide * 2 - 0.01).length === 1;
      return front ? { kind: 'baywindow', u0: c - wide, u1: c + wide, y0: band.y0, y1: Math.min(band.y1 - 0.25, band.y0 + 2.75), ...base } : windowAt(bay);
    }));
  }
  return finish(bays.map((bay, i) => (i === doorBay ? doorAt(bay) : windowAt(bay))));
}

export const LAYOUT_CONSTANTS = { PILASTER_W, FASCIA_H } as const;
