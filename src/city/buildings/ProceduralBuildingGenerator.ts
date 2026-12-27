import * as THREE from 'three';
import { CompactBuffer, type FaceSink } from '../render/CompactBuffer';
import { Layer, SIGN_ROWS, type LayerId } from '../render/layers';
import { outwardNormal, signedArea } from '../geometry/polygon';
import type { BuildingRecord, Confidence, HeightSource, ProfileId } from '../types';
import { ALL_FACES, EdgeFrame, box, pediment, reveals, wallWithHoles, type BoxFaces, type Rect } from './facadeGeometry';
import { LAYOUT_CONSTANTS, hash01, layoutRun, pick, rng, storeyLines, verticalZones, type EdgeLayout, type FrontageUnit, type Opening, type VerticalZones } from './facadeLayout';
import { NeighbourIndex, insideFootprint } from './neighbours';
import { DOOR_COLOURS, FASCIA_COLOURS, MATERIAL_PALETTES, PROFILES, classifyProfile, type ArchitecturalProfile, type WallMaterial } from './profiles';
import { RANGE_PITCH, edgeProfile, emitPitchedRoof, emitRangeRoof, flatCap, rangeRoof, type RangeRoof } from './roofs';

/**
 * Procedural building generator.
 *
 * Input: runtime building records (footprint, height with provenance, levels, profile, material, roof
 * planes). Output: one packed buffer per call, at one of three detail levels that share the same
 * façade layout, so storeys and window positions agree when the level changes:
 *
 * - near: real openings with reveals, surrounds, cornices, shopfronts, doors, bay windows, chimneys;
 * - mid:  the same windows, doors and shops as flat sprites, with cornice and parapet silhouettes;
 * - far:  plain volumes with true roofs and a repeating bay texture.
 *
 * Every façade lies on an original footprint edge and relief projects outward from it. Detailing is
 * procedural and deterministic (seeded from the OSM id), not surveyed.
 */
export type DetailLevel = 'near' | 'mid' | 'far';

export interface GeneratedBuildingInfo {
  readonly id: string;
  readonly name?: string;
  readonly profile: ProfileId;
  readonly reason: string;
  readonly wallMaterial: WallMaterial;
  readonly heightM: number;
  readonly heightSource: HeightSource;
  readonly confidence: Confidence;
  readonly storeys: number;
  readonly windows: number;
  readonly doors: number;
  readonly shopfronts: number;
  readonly facadeEdges: number;
  readonly partyEdges: number;
  readonly chimneys: number;
}

export interface EdgeReport {
  readonly id: string;
  readonly profile: ProfileId;
  readonly ring: number;
  readonly edge: number;
  readonly frame: EdgeFrame;
  readonly party: boolean;
  readonly rear: boolean;
  readonly blockedTop: number;
  readonly bottom: number;
  readonly zones: VerticalZones;
  readonly layout: EdgeLayout;
}

export interface GeneratorOptions {
  /** Terrain height (m ODN) at a world x/z; doors and shopfronts start at street level. */
  readonly groundAt?: (x: number, z: number) => number;
  /** Footprints of every building, to find walls hidden by neighbours. */
  readonly neighbours?: NeighbourIndex;
  /** Archways by building id: x, z, width, direction x, direction z, repeated (scripts/map-pipeline/portals.py). */
  readonly passages?: Readonly<Record<string, readonly number[]>>;
  /** Diagnostics: receives every façade edge as it is laid out (tools/diagnostics/facades.mjs). */
  readonly onEdge?: (e: EdgeReport) => void;
  /** Development QA only: force one profile on every building. */
  readonly profileOverride?: ProfileId;
}

/** One footprint edge ready for layout. */
interface Wall {
  readonly f: EdgeFrame;
  /** Top of a neighbour right in front, by distance along the wall; absent when none is near. */
  readonly cover?: (u: number) => number;
  readonly ring: number;
  readonly index: number;
  readonly convexEnd: boolean;
  readonly party: boolean;
  readonly rear: boolean;
  readonly gable: boolean;
  /** Set where this wall stands clearly taller than the building's lowest eave (steep and lean-to roofs). */
  readonly zones?: VerticalZones;
  readonly roofEdge: [number, number][] | null;
  readonly blocked: number;
}
/** Edges that turn less than this read as one façade; short edges of a rounded corner may turn further. */
const RUN_TURN = Math.cos(12 * Math.PI / 180), CURVE_TURN = Math.cos(36 * Math.PI / 180), CURVE_EDGE_M = 3.2;

const { FASCIA_H, PILASTER_W } = LAYOUT_CONSTANTS;
const WALL_LAYER: Record<WallMaterial, LayerId> = { stone: Layer.Ashlar, brick: Layer.Brick, render: Layer.Render, concrete: Layer.Concrete, metal: Layer.Metal };
const SOURCE_INDEX: Record<HeightSource, number> = { osm_height: 0, osm_levels_estimate: 1, lidar_estimate: 2, fallback_estimate: 3, manual_override: 4 };
const SLATES = [0x5c636d, 0x525a64, 0x666a70, 0x5a5f66];
const FRONT: BoxFaces = { front: true, top: true, bottom: true };
const JAMB: BoxFaces = { front: true, left: true, right: true };
const UNIT_UV = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
const col = (hex: number): THREE.Color => new THREE.Color(hex);
/** Large market halls whose LiDAR surface shows rows of pitched roofs inside the street ranges. Bay width is estimated. */
const HALL_ROOFS = new Set(['way/142322455']); // Grainger Market
const HALL_BAY_M = 11.5, HALL_RISE_M = 3.1;
const DARK_GLASS = [0.75, 0.9, 1, 0.65].map((v) => new THREE.Color(v, v, v));
const SHOP_GLASS = new THREE.Color(1, 1, 1);
const ARCH_DARK = col(0x0d0e10), METAL = col(0x4c5155), LEAD = col(0x868d91), PLANT = col(0xa3a8ab), BALCONY = col(0xcfccc4), RAIL_GLASS = col(0x9fb7ba), PIPE = col(0x33383a), POT = col(0xb0623f), WHITE = col(0xffffff);

interface Ctx {
  readonly r: BuildingRecord;
  readonly profile: ArchitecturalProfile;
  readonly wall: FaceSink;
  readonly zones: VerticalZones;
  readonly bottom: number;
  /** Where the walls are drawn down to: the lowest ground beside the building. Layout and neighbour tests use `bottom`. */
  readonly foot: number;
  /** Floor lines shared by every wall, and the ground-floor height at the typical street level. */
  readonly lines?: readonly number[];
  readonly nominalGround: number;
  readonly base: THREE.Color;
  readonly trim: THREE.Color;
  /** Slate slopes behind the parapet, where inferred. */
  readonly range: RangeRoof | null;
  readonly info: { windows: number; doors: number; shopfronts: number; storeys: number; facadeEdges: number; partyEdges: number; chimneys: number };
}

export class ProceduralBuildingGenerator {
  readonly buffer = new CompactBuffer();
  readonly buildings: GeneratedBuildingInfo[] = [];
  skipped = 0;
  private readonly sinks = new Map<number, FaceSink>();

  constructor(private readonly level: DetailLevel = 'near', private readonly options: GeneratorOptions = {}) {}

  private on(layer: number): FaceSink {
    let s = this.sinks.get(layer);
    if (!s) { s = this.buffer.layer(layer); this.sinks.set(layer, s); }
    return s;
  }

  /** Sprite filling a rectangle on the façade, `out` metres proud of the wall (negative = recessed). */
  private sprite(layer: LayerId, f: EdgeFrame, r: Rect, out: number, colour: THREE.Color, repeat = 1): void {
    this.on(layer).quad(f.at(r.u0, r.y0, out), f.at(r.u1, r.y0, out), f.at(r.u1, r.y1, out), f.at(r.u0, r.y1, out),
      [0, 0], [repeat, 0], [repeat, 1], [0, 1], colour, f.n);
  }

  add(r: BuildingRecord): void {
    const outer = r.p[0];
    if (!outer || outer.length < 6) { this.skipped++; return; }
    const choice = classifyProfile(r, this.options.profileOverride);
    const profile = PROFILES[choice.profile];
    const bottom = r.b + r.mh, top = r.b + r.h;
    const planes = r.roof?.pl.length && r.mh < 0.5 ? r.roof.pl : undefined;
    const facadeTop = planes ? r.b + (r.ea ?? r.h - (r.roof?.h ?? 0)) : top;
    this.buffer.source = SOURCE_INDEX[r.src] ?? 3;
    const seed = r.id.split('@')[0]!; // height parts of one building share colours
    const wallColour = r.c ? new THREE.Color(r.c) : col(pick(MATERIAL_PALETTES[choice.wallMaterial], hash01(`${choice.profile === 'tyneside_terrace' ? r.st ?? seed : seed}:wall`)));
    if (!r.c) wallColour.offsetHSL(0, 0, (hash01(`${seed}:l`) - 0.5) * 0.05);
    const trim = col(pick(profile.trimPalette, hash01(`${seed}:trim`)));
    if (choice.wallMaterial === 'stone') trim.lerp(wallColour, 0.3); // dressings from the same quarry, a little lighter
    if (r.t === 'roof' || r.t === 'bridge' || facadeTop - bottom < 2.2) { this.simple(r, bottom, top, wallColour); return; }

    const wallLayer = WALL_LAYER[choice.wallMaterial];
    // Historic blocks without measured roof planes get slate ranges behind the parapet (inferred).
    const historic = !planes && r.mh < 0.5 && profile.chimneys && facadeTop - bottom < 30 && r.p.length === 1;
    const range = historic ? rangeRoof(outer, (ax, az, bx, bz) => {
      const [nx, nz] = outwardNormal(ax, az, bx, bz, signedArea(outer), false);
      return (this.options.neighbours?.blockedTop(r.id, EdgeFrame.fromEdge(ax, az, bx, bz, nx, nz), bottom) ?? -Infinity) >= facadeTop - 2.5;
    }) : null;
    const zones = verticalZones(bottom, facadeTop, !planes, profile), { street, foot } = this.street(r, bottom);
    // Storeys are set out for the tallest wall; lower walls take the lines that fit.
    let tallest = zones.corniceBottom;
    if (planes) for (let i = 0, n = outer.length; i < n; i += 2) {
      const ax = outer[i]!, az = outer[i + 1]!, bx = outer[(i + 2) % n]!, bz = outer[(i + 3) % n]!, len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const own = this.wallTop(r, edgeProfile(planes, ax, az, bx, bz, len), facadeTop);
      if (own) tallest = Math.max(tallest, verticalZones(bottom, own, false, profile).corniceBottom);
    }
    const lines = profile.singleStorey ? undefined : storeyLines(street, tallest, profile, r.lv);
    const ctx: Ctx = {
      ...(lines ? { lines } : {}), nominalGround: (lines?.[0] ?? zones.corniceBottom) - street,
      range, r, profile, wall: this.on(wallLayer), zones, bottom, foot, base: wallColour, trim,
      info: { windows: 0, doors: 0, shopfronts: 0, storeys: 0, facadeEdges: 0, partyEdges: 0, chimneys: 0 },
    };
    const bays = profile.id === 'tyneside_terrace' && hash01(`${r.st ?? seed}:bays`) > 0.45;

    let perimeter = 0;
    r.p.forEach((ring, ringIndex) => {
      const area = signedArea(ring), n = ring.length / 2, walls: Wall[] = [];
      const lengthAt = (i: number): number => {
        const a = ((i % n) + n) % n, b = (a + 1) % n;
        return Math.hypot(ring[2 * b]! - ring[2 * a]!, ring[2 * b + 1]! - ring[2 * a + 1]!);
      };
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, k = (i + 2) % n;
        const ax = ring[2 * i]!, az = ring[2 * i + 1]!, bx = ring[2 * j]!, bz = ring[2 * j + 1]!;
        const len = lengthAt(i);
        if (len < 0.05) continue;
        const [nx, nz] = outwardNormal(ax, az, bx, bz, area, ringIndex > 0);
        const f = EdgeFrame.fromEdge(ax, az, bx, bz, nx, nz, perimeter);
        perimeter += len;
        // Convex corner at b: the next edge heads inward (against this edge's outward normal).
        const convexEnd = (ring[2 * k]! - bx) * nx + (ring[2 * k + 1]! - bz) * nz < 0;
        walls.push(this.wall(ctx, f, ringIndex, i, convexEnd, planes ? edgeProfile(planes, ax, az, bx, bz, len) : null));
      }
      if (walls.length) this.ring(ctx, walls, bays);
    });

    if (planes) {
      const slate = r.rc ? new THREE.Color(r.rc) : col(pick(SLATES, hash01(`${seed}:roof`)));
      emitPitchedRoof(this.on(Layer.Slate), r, planes, r.b, slate);
    } else {
      const roof = r.rc ? new THREE.Color(r.rc) : col(0x5c5f61).offsetHSL(0, 0, (hash01(`${seed}:roof`) - 0.5) * 0.1);
      const y = this.level === 'far' ? facadeTop - 0.4 : ctx.zones.roofLine;
      if (range) {
        flatCap(this.on(Layer.FlatRoof), r.p, y - 0.02, roof);
        const slate = col(pick(SLATES, hash01(`${seed}:roof`)));
        emitRangeRoof(this.on(Layer.Slate), ctx.wall, this.on(Layer.FlatRoof), range, y, slate, wallColour, roof);
        if (this.level !== 'far') this.dormers(ctx, range, slate);
        if (HALL_ROOFS.has(r.id)) this.hallRoofs(range, y, slate);
      } else flatCap(this.on(Layer.FlatRoof), r.p, this.level === 'far' ? facadeTop : ctx.zones.roofLine, roof);
      if (!profile.chimneys && this.level !== 'far') this.roofPlant(ctx);
    }
    if (r.mh > 0.5) flatCap(this.on(Layer.Concrete), r.p, bottom, wallColour, false);
    this.buildings.push({
      id: r.id, ...(r.n ? { name: r.n } : {}), profile: choice.profile, reason: choice.reason, wallMaterial: choice.wallMaterial,
      heightM: r.h, heightSource: r.src, confidence: r.conf, ...ctx.info,
    });
  }

  /** Lowest ground along the walls (`foot`, never above the recorded base), and the typical street level round a building: the length-weighted upper quartile in front of its outer walls, so few frontages sit above it. */
  private street(r: BuildingRecord, bottom: number): { street: number; foot: number } {
    const ground = this.options.groundAt, ring = r.p[0]!, n = ring.length / 2;
    if (!ground || r.mh > 0.5) return { street: bottom, foot: bottom };
    let foot = bottom;
    const area = signedArea(ring), at: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = ring[2 * i]!, az = ring[2 * i + 1]!, bx = ring[2 * j]!, bz = ring[2 * j + 1]!, L = Math.hypot(bx - ax, bz - az);
      // Walls run down to the lowest ground beside them, or a slope would show daylight under the building.
      for (let q = 0, m = Math.ceil(L / 4); q < m; q++) foot = Math.min(foot, ground(ax + ((bx - ax) * q) / m, az + ((bz - az) * q) / m) - 0.45);
      if (L < 1) continue;
      const [nx, nz] = outwardNormal(ax, az, bx, bz, area, false), f = EdgeFrame.fromEdge(ax, az, bx, bz, nx, nz), k = Math.min(4, Math.ceil(L / 12)), cover = this.options.neighbours?.cover(r.id, f, bottom);
      for (let q = 0; q < k; q++) {
        const u = (L * (q + 0.5)) / k;
        if ((cover?.(u) ?? -Infinity) === -Infinity) at.push([Math.max(bottom, ground(...f.xz(u, 1.5))), L / k]);
      }
    }
    foot = Math.max(foot, bottom - 8);
    if (!at.length) return { street: bottom, foot };
    at.sort((p, q) => p[0] - q[0]);
    let share = at.reduce((t, p) => t + p[1], 0) * 0.75;
    for (const [y, w] of at) if ((share -= w) <= 0) return { street: y, foot };
    return { street: at[at.length - 1]![0], foot };
  }

  /** Canopies, footbridges and very low structures: a slab or box, with posts under raised canopies. */
  private simple(r: BuildingRecord, bottom: number, top: number, colour: THREE.Color): void {
    const wall = this.on(r.mh > 0.5 ? Layer.Metal : Layer.Brick), c = r.mh > 0.5 ? METAL : colour;
    r.p.forEach((ring, ringIndex) => {
      const area = signedArea(ring), n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [nx, nz] = outwardNormal(ring[2 * i]!, ring[2 * i + 1]!, ring[2 * j]!, ring[2 * j + 1]!, area, ringIndex > 0);
        const f = EdgeFrame.fromEdge(ring[2 * i]!, ring[2 * i + 1]!, ring[2 * j]!, ring[2 * j + 1]!, nx, nz);
        if (f.length < 0.05) continue;
        wallWithHoles(wall, f, { u0: 0, u1: f.length, y0: bottom, y1: top }, [], c);
        if (this.level === 'near' && r.t === 'roof' && r.mh > 1.5 && r.mh < 14) {
          for (let u = 0.4; u < f.length; u += 6) box(this.on(Layer.Plain), f, u - 0.08, u + 0.08, r.b, bottom, -0.35, -0.19, METAL, ALL_FACES);
        }
      }
    });
    flatCap(this.on(Layer.FlatRoof), r.p, top, col(0x6a6d70));
    if (r.mh > 0.5) flatCap(this.on(Layer.Metal), r.p, bottom, WHITE, false);
    this.buildings.push({
      id: r.id, ...(r.n ? { name: r.n } : {}), profile: r.pf ?? 'industrial', reason: 'simple structure', wallMaterial: 'metal', heightM: r.h, heightSource: r.src,
      confidence: r.conf, storeys: 1, windows: 0, doors: 0, shopfronts: 0, facadeEdges: r.p[0]!.length / 2, partyEdges: 0, chimneys: 0,
    });
  }

  // ------------------------------------------------------------------ edges

  /** Eave height (m ODN) of a wall that is level and well above the building's lowest eave, if it is one. */
  private wallTop(r: BuildingRecord, roofEdge: readonly [number, number][] | null, facadeTop: number): number | null {
    const top = roofEdge ? r.b + Math.min(...roofEdge.map((p) => p[1])) : -Infinity;
    return top > facadeTop + 1.2 ? top : null;
  }

  /** Find what stands against a wall along its whole length, and whether that makes it a party wall. */
  private wall(ctx: Ctx, f: EdgeFrame, ring: number, index: number, convexEnd: boolean, roofEdge: [number, number][] | null): Wall {
    const { r, profile } = ctx, own = this.wallTop(r, roofEdge, ctx.zones.facadeTop), zones = own ? verticalZones(ctx.bottom, own, false, profile) : ctx.zones, cover = this.options.neighbours?.cover(r.id, f, ctx.bottom);
    let blocked = Infinity, hits = 0;
    const n = cover ? Math.max(3, Math.ceil(f.length / 0.8)) : 0;
    for (let i = 0; i < n; i++) {
      const top = cover!((f.length * (i + 0.5)) / n);
      if (top >= zones.facadeTop - 1.6) { hits++; blocked = Math.min(blocked, top); }
    }
    const open = n ? f.length * (1 - hits / n) : f.length;
    const peak = roofEdge ? Math.max(...roofEdge.map((p) => p[1])) + r.b : zones.facadeTop;
    const gable = roofEdge !== null && peak > zones.facadeTop + 1.2;
    const party = (hits * 2 > n && open < 1.5) || (gable && profile.id === 'tyneside_terrace');
    if (party) ctx.info.partyEdges++; else ctx.info.facadeEdges++;
    return { f, ring, index, convexEnd, party, rear: ring > 0 || r.mh > 0.5, gable, roofEdge, blocked: hits ? blocked : -Infinity, ...(cover ? { cover } : {}), ...(own ? { zones } : {}) };
  }

  /** Group a ring's edges into continuous façades, lay each one out as a whole and build its edges. */
  private ring(ctx: Ctx, walls: readonly Wall[], bays: boolean): void {
    const { r, profile, zones } = ctx, ground = this.options.groundAt;
    const joins = (a: Wall, b: Wall): boolean => {
      if (a.party || b.party || a.gable !== b.gable || Math.abs((a.zones ?? zones).facadeTop - (b.zones ?? zones).facadeTop) > 0.01) return false;
      const dot = a.f.tx * b.f.tx + a.f.tz * b.f.tz;
      return dot > RUN_TURN || (dot > CURVE_TURN && a.f.length < CURVE_EDGE_M && b.f.length < CURVE_EDGE_M);
    };
    const n = walls.length, at = (i: number): Wall => walls[i % n]!;
    let first = 0;
    while (first < n && joins(at(first + n - 1), at(first))) first++;
    if (first === n) first = 0; // a full circle has no corner to start from
    for (let i = 0; i < n;) {
      const run = [at(first + i)];
      while (i + run.length < n && joins(run[run.length - 1]!, at(first + i + run.length))) run.push(at(first + i + run.length));
      i += run.length;
      const lead = run[0]!, starts: number[] = [];
      let length = 0;
      for (const w of run) { starts.push(length); length += w.f.length; }
      const onWall = <T>(u: number, fn: (w: Wall, v: number) => T): T => {
        let k = run.length - 1;
        while (k > 0 && u < starts[k]!) k--;
        return fn(run[k]!, u - starts[k]!);
      };
      const doors = lead.ring || r.mh > 0.5 ? undefined : this.options.passages?.[r.id], passages: { u: number; w: number }[] = [];
      for (let k = 0; doors && k + 4 < doors.length; k += 5) run.forEach(({ f }, q) => {
        const dx = doors[k]! - f.ax, dz = doors[k + 1]! - f.az, u = dx * f.tx + dz * f.tz;
        if (u > -0.05 && u < f.length + 0.05 && Math.abs(dx * f.nx + dz * f.nz) < 0.25 && doors[k + 3]! * f.nx + doors[k + 4]! * f.nz < -0.35) passages.push({ u: starts[q]! + u, w: doors[k + 2]! });
      });
      const layouts = layoutRun({
        ...(passages.length ? { passages } : {}),
        length, profile, zones: lead.zones ?? zones, base: ctx.bottom, levels: r.lv, party: lead.party, rear: lead.rear, shop: r.shop && !lead.gable, bayWindows: bays,
        groundAt: (u) => (ground ? onWall(u, (w, v) => ground(...w.f.xz(v, 1.5))) : ctx.bottom), seed: `${r.id}:${lead.ring}:${lead.index}`,
        ...(run.some((w) => w.cover) ? { coverAt: (u: number) => onWall(u, (w, v) => w.cover?.(v) ?? -Infinity) } : {}),
        ...(ctx.lines ? { lines: ctx.lines, nominalGround: ctx.nominalGround } : {}),
      }, starts.slice(1));
      run.forEach((w, k) => this.edge(w.zones ? { ...ctx, zones: w.zones } : ctx, w, layouts[k]!));
    }
  }

  private edge(ctx: Ctx, w: Wall, layout: EdgeLayout): void {
    const { r, profile, zones } = ctx, { f, party, rear, gable, roofEdge, convexEnd, index: edgeIndex } = w, L = f.length;
    this.options.onEdge?.({ id: r.id, profile: profile.id, ring: w.ring, edge: edgeIndex, frame: f, party, rear, blockedTop: w.blocked, bottom: ctx.bottom, zones, layout });

    // Wall above the lowest eave, following the roof line (gable ends, mono-pitch sides).
    if (roofEdge) {
      for (let i = 0; i + 1 < roofEdge.length; i++) {
        const [u0, h0] = roofEdge[i]!, [u1, h1] = roofEdge[i + 1]!;
        const y0 = zones.facadeTop, a = Math.max(r.b + h0, y0), b = Math.max(r.b + h1, y0);
        if (a - y0 < 0.02 && b - y0 < 0.02) continue;
        ctx.wall.quad(f.at(u0, y0, 0), f.at(u1, y0, 0), f.at(u1, b, 0), f.at(u0, a, 0),
          [f.uOffset + u0, y0], [f.uOffset + u1, y0], [f.uOffset + u1, b], [f.uOffset + u0, a], ctx.base, f.n);
      }
    }
    if (this.level === 'far') { this.farWall(ctx, f, party, w.blocked, layout); return; }

    for (const unit of layout.units) this.unit(ctx, f, layout, unit, party, rear, convexEnd);

    const jitter = (edgeIndex % 3) * 0.004; // overlapping trim at odd corners never z-fights
    const near = this.level === 'near';
    if (!roofEdge && zones.parapet > 0.05) {
      const layer = profile.ribbonGlazing ? Layer.Metal : Layer.Trim;
      box(this.on(layer), f, 0, L + (convexEnd ? 0.06 : 0), zones.facadeTop - 0.15 + jitter, zones.facadeTop + jitter, -0.32, 0.06, ctx.trim, near ? ALL_FACES : FRONT);
      if (near) box(ctx.wall, f, 0, L, zones.roofLine, zones.facadeTop - 0.15, -0.3, 0, ctx.base, { back: true });
    }
    if (party || rear) return;
    const cb = zones.corniceBottom, ch = zones.roofLine - cb, d = profile.cornice.depth;
    if (ch > 0.05 && !gable) {
      const layer = profile.ribbonGlazing || profile.groundFloor === 'house' ? Layer.Metal : Layer.Trim;
      const colour = profile.groundFloor === 'house' ? METAL : ctx.trim;
      if (near) box(this.on(layer), f, 0, L + (convexEnd ? d * 0.5 : 0), cb, cb + ch * 0.4 + jitter, 0, d * 0.5, colour, FRONT);
      box(this.on(layer), f, 0, L + (convexEnd ? d : 0), cb + ch * (near ? 0.4 : 0.2) + jitter, zones.roofLine + jitter, 0, d, colour);
      if (near && profile.windowKit === 'classical' && L > 4) {
        const step = 0.62, n = Math.floor(L / step); // modillions under the corona
        for (let i = 0; i < n; i++) {
          const u = (L - (n - 1) * step) / 2 + i * step;
          box(this.on(Layer.Trim), f, u - 0.09, u + 0.09, cb + ch * 0.22, cb + ch * 0.4, 0, d * 0.82, ctx.trim, JAMB);
        }
      }
    }
    if (roofEdge && gable && profile.chimneys && near) this.gableStack(ctx, f, roofEdge);
  }

  /** Plain wall whose repeating bay texture is lined up with the near level's bays and storeys. */
  private farWall(ctx: Ctx, f: EdgeFrame, party: boolean, blocked: number, layout: EdgeLayout): void {
    const { profile, zones, r } = ctx;
    const y0 = ctx.foot, y1 = zones.facadeTop, L = f.length;
    if (party && blocked >= y1 - 0.2) return; // fully hidden
    const c = layout.bayCentres, floors = layout.units[0]?.floors ?? [];
    if (party || L < 2.2 || !c.length || !layout.openings.length || !floors.length || profile.farBay === Layer.FarBlank) {
      this.on(party || !c.length ? Layer.FarBlank : profile.farBay).quad(f.at(0, y0, 0), f.at(L, y0, 0), f.at(L, y1, 0), f.at(0, y1, 0), [0, 0], [0.12, 0], [0.12, 1], [0, 1], ctx.base, f.n);
      return;
    }
    const pitch = Math.max(c.length > 1 ? (c[c.length - 1]! - c[0]!) / (c.length - 1) : L, profile.ribbonGlazing ? 3.2 : 0);
    const a = 0.5 - c[0]! / pitch, b = a + L / pitch, first = floors[1]?.y0 ?? y1;
    const g = r.shop || profile.ribbonGlazing ? Math.min(first - y0, (y1 - y0) * 0.5) : 0;
    if (g > 0) this.sprite(Layer.ShopWindow, f, { u0: 0, u1: L, y0, y1: y0 + g }, 0, SHOP_GLASS, Math.max(1, Math.round(L / 5)));
    const storeys = g > 0 ? Math.max(1, floors.length - 1) : floors.length;
    this.on(profile.farBay).quad(f.at(0, y0 + g, 0), f.at(L, y0 + g, 0), f.at(L, y1, 0), f.at(0, y1, 0), [a, 0], [b, 0], [b, storeys], [a, storeys], ctx.base, f.n);
  }

  private unit(ctx: Ctx, f: EdgeFrame, layout: EdgeLayout, unit: FrontageUnit, party: boolean, rear: boolean, convexEnd: boolean): void {
    const { profile, zones, r } = ctx;
    const near = this.level === 'near', flat = zones.parapet > 0.05;
    const colour = ctx.base.clone();
    const varied = !party && !rear && !profile.ribbonGlazing && profile.id !== 'tyneside_terrace' && layout.runUnits > 1;
    if (varied) colour.offsetHSL((unit.seed - 0.5) * 0.025, (unit.seed - 0.5) * 0.14, (hash01(`${r.id}:${unit.seed}`) - 0.5) * 0.15);
    const openings = layout.openings.filter((o) => o.unit === unit.index);
    ctx.info.storeys = Math.max(ctx.info.storeys, unit.floors.length);

    const balustrade = near && unit.balustrade && flat && zones.parapet > 0.6 && !party && unit.u1 - unit.u0 > 2;
    const balY0 = zones.roofLine + 0.3, balY1 = zones.facadeTop - 0.15;
    // Only near walls have real holes; bay windows project, so the wall behind them stays closed.
    const holes: Rect[] = near ? openings.filter((o) => o.kind !== 'baywindow') : [];
    if (balustrade) holes.push({ u0: unit.u0 + 0.4, u1: unit.u1 - 0.4, y0: balY0, y1: balY1 });
    wallWithHoles(ctx.wall, f, { u0: unit.u0, u1: unit.u1, y0: ctx.foot, y1: zones.facadeTop }, holes, colour);
    if (balustrade) this.balusters(ctx, f, unit.u0 + 0.4, unit.u1 - 0.4, balY0, balY1);
    if (party) return;
    for (const o of openings) this.opening(ctx, f, o, unit, colour);
    if (rear) return;

    if (profile.ribbonGlazing) this.modernFront(ctx, f, unit);
    const trim = this.on(Layer.Trim), first = unit.floors[1], second = unit.floors[2];
    // Some frontages rise a little above their neighbours, as piecemeal rebuilding left them.
    if (varied && flat && unit.seed > 0.66 && unit.u1 - unit.u0 > 5) {
      const lift = 0.55 + (unit.seed - 0.66) * 2.2;
      box(ctx.wall, f, unit.u0, unit.u1, zones.facadeTop - 0.02, zones.facadeTop + lift, -0.34, 0, colour, ALL_FACES);
      box(trim, f, unit.u0 - 0.05, unit.u1 + 0.05, zones.facadeTop + lift, zones.facadeTop + lift + 0.16, -0.4, 0.12, ctx.trim, ALL_FACES);
    }
    if (near && varied && unit.start && unit.index > 0 && profile.windowKit !== 'classical') { // cast-iron downpipe at the join
      box(this.on(Layer.Plain), f, unit.u0 - 0.06, unit.u0 + 0.06, unit.groundY, zones.corniceBottom, 0.04, 0.15, PIPE, JAMB);
      box(this.on(Layer.Plain), f, unit.u0 - 0.13, unit.u0 + 0.13, zones.corniceBottom - 0.28, zones.corniceBottom, 0.02, 0.22, PIPE, ALL_FACES);
    }
    if (profile.stringCourse && first) {
      const ext = convexEnd && unit.index === layout.units.length - 1 ? 0.12 : 0;
      box(trim, f, unit.u0, unit.u1 + ext, first.y0 - 0.12, first.y0 + 0.2, 0, 0.12, ctx.trim, FRONT);
      if (near && second && profile.windowKit === 'classical') box(trim, f, unit.u0, unit.u1 + ext, second.y0 - 0.05, second.y0 + 0.1, 0, 0.07, ctx.trim, FRONT);
    }
    if (near && profile.groundFloor !== 'glazed') {
      // Plinth along the base, broken by doors and shopfronts.
      const pad = (o: Opening): number => (o.kind === 'shop' ? PILASTER_W : o.kind === 'baywindow' ? 0.02 : 0.2);
      const gaps = openings.filter((o) => o.floor === 0 && o.kind !== 'window').map((o) => [o.u0 - pad(o), o.u1 + pad(o)] as const);
      for (const [a, b] of segmentsExcluding(unit.u0, unit.u1, gaps)) box(trim, f, a, b, ctx.foot, unit.groundY + 0.4, 0, 0.05, ctx.trim, { front: true, top: true });
    }
    if (profile.chimneys && flat && unit.main && unit.seed > 0.35 && unit.u1 - unit.u0 > 4) this.stack(ctx, f, (unit.u0 + unit.u1) / 2, unit.seed, colour);
    if (profile.groundFloor === 'church' && near) {
      for (let i = 0; i + 1 < layout.bayCentres.length; i++) { // buttresses between the windows
        const u = (layout.bayCentres[i]! + layout.bayCentres[i + 1]!) / 2, top = zones.corniceBottom;
        box(ctx.wall, f, u - 0.35, u + 0.35, ctx.foot, ctx.foot + (top - ctx.foot) * 0.55, 0, 0.9, colour);
        box(ctx.wall, f, u - 0.3, u + 0.3, ctx.foot + (top - ctx.foot) * 0.55, top - 0.6, 0, 0.5, colour);
      }
    }
    if (!first || profile.windowKit !== 'classical') return;
    const cb = zones.corniceBottom;
    // Pilaster strips mark frontage-unit boundaries (individual buildings within one OSM block).
    if (unit.index > 0 && unit.start && unit.u0 > 0.25) box(trim, f, unit.u0 - 0.25, unit.u0 + 0.25, first.y0 + 0.2, cb, 0, 0.08, ctx.trim, JAMB);
    if (!unit.pilasters) return;
    const centres = layout.bayCentres.filter((c) => c > unit.u0 && c < unit.u1);
    for (let i = 0; i + 1 < centres.length; i++) {
      const u = (centres[i]! + centres[i + 1]!) / 2;
      box(trim, f, u - 0.27, u + 0.27, first.y0 + (near ? 0.5 : 0.2), cb - (near ? 0.35 : 0), 0, 0.12, ctx.trim, JAMB);
      if (!near) continue;
      box(trim, f, u - 0.35, u + 0.35, first.y0 + 0.2, first.y0 + 0.5, 0, 0.16, ctx.trim);
      box(trim, f, u - 0.37, u + 0.37, cb - 0.35, cb, 0, 0.18, ctx.trim);
    }
  }

  // ------------------------------------------------------------------ openings

  private opening(ctx: Ctx, f: EdgeFrame, o: Opening, unit: FrontageUnit, wall: THREE.Color): void {
    const near = this.level === 'near', { profile, r } = ctx;
    const paint = pick(DOOR_COLOURS, hash01(`${r.id}:door:${unit.seed}`));
    const tone = DARK_GLASS[Math.floor(hash01(`${r.id}:${o.u0.toFixed(1)}:${o.floor}`) * DARK_GLASS.length)]!;
    switch (o.kind) {
      case 'window': this.window(ctx, f, o, wall, tone); ctx.info.windows++; return;
      case 'baywindow': this.bayWindow(ctx, f, o, wall, tone); ctx.info.windows += 3; return;
      case 'door': {
        ctx.info.doors++;
        if (near) reveals(ctx.wall, f, o, 0.3, wall);
        this.sprite(Layer.PanelDoor, f, o, near ? -0.3 : 0.05, col(paint));
        const t = this.on(Layer.Trim);
        if (!near) return;
        if (profile.windowKit === 'classical' || profile.id === 'georgian' || profile.id === 'institutional') {
          const a = 0.2;
          box(t, f, o.u0 - a, o.u0, o.y0, o.y1, 0, 0.08, ctx.trim, JAMB);
          box(t, f, o.u1, o.u1 + a, o.y0, o.y1, 0, 0.08, ctx.trim, JAMB);
          box(t, f, o.u0 - a, o.u1 + a, o.y1, o.y1 + 0.22, 0, 0.08, ctx.trim, FRONT);
          box(t, f, o.u0 - a - 0.12, o.u1 + a + 0.12, o.y1 + 0.22, o.y1 + 0.36, 0, 0.24, ctx.trim);
        } else box(t, f, o.u0 - 0.12, o.u1 + 0.12, o.y1, o.y1 + 0.2, 0, 0.035, ctx.trim, FRONT);
        box(t, f, o.u0 - 0.15, o.u1 + 0.15, o.y0 - 0.6, o.y0, 0, 0.4, ctx.trim);
        return;
      }
      case 'shop': this.shopfront(ctx, f, o, unit, wall); ctx.info.shopfronts++; return;
      case 'passage': { // street or path through the building: a deep arch, closed in the dark
        const t = this.on(Layer.Trim), deep = 1.6;
        if (near) reveals(ctx.wall, f, o, deep, wall, false);
        this.sprite(Layer.Plain, f, o, near ? -deep : 0.05, ARCH_DARK);
        box(t, f, o.u0 - 0.22, o.u0, o.y0, o.y1, 0, 0.1, ctx.trim, JAMB);
        box(t, f, o.u1, o.u1 + 0.22, o.y0, o.y1, 0, 0.1, ctx.trim, JAMB);
        box(t, f, o.u0 - 0.3, o.u1 + 0.3, o.y1, o.y1 + 0.32, 0, 0.16, ctx.trim, FRONT);
        return;
      }
      case 'shutter':
        ctx.info.doors++;
        if (near) reveals(ctx.wall, f, o, 0.15, wall);
        this.sprite(Layer.Shutter, f, o, near ? -0.15 : 0.05, col(0xa9b0b4));
        return;
      case 'glazed': case 'ribbon': {
        const depth = profile.recess, panel = o.kind === 'glazed' ? 2.4 : 6;
        if (near) reveals(ctx.wall, f, o, depth, wall);
        this.sprite(o.kind === 'glazed' ? Layer.ShopWindow : profile.pane, f, o, near ? -depth : 0.05, tone, Math.max(1, Math.round((o.u1 - o.u0) / panel)));
        if (o.kind === 'ribbon') { ctx.info.windows += Math.max(1, Math.round((o.u1 - o.u0) / 1.5)); return; }
        ctx.info.shopfronts++;
        if (!near) return;
        const m = this.on(Layer.Plain), n = Math.max(1, Math.round((o.u1 - o.u0) / 2));
        for (let k = 0; k <= n; k++) { const u = o.u0 + ((o.u1 - o.u0) * k) / n; box(m, f, u - 0.05, u + 0.05, o.y0, o.y1, -depth, -depth + 0.1, METAL, JAMB); }
        if (o.door) {
          ctx.info.doors++;
          this.sprite(Layer.ShopDoor, f, { u0: o.door.u0, u1: o.door.u1, y0: o.y0, y1: Math.min(o.y1, o.y0 + 2.6) }, -depth + 0.05, METAL, 2);
          box(m, f, o.door.u0 - 0.5, o.door.u1 + 0.5, o.y0 + 2.75, o.y0 + 2.95, 0, 1.3, METAL);
        }
      }
    }
  }

  private window(ctx: Ctx, f: EdgeFrame, o: Opening, wall: THREE.Color, tone: THREE.Color): void {
    const { profile, trim: c } = ctx, near = this.level === 'near', kit = o.kit ?? profile.windowKit;
    const { u0, u1, y0, y1 } = o, t = this.on(Layer.Trim);
    if (near) reveals(ctx.wall, f, o, profile.recess, wall, kit === 'bare' || kit === 'arched');
    this.sprite(profile.pane, f, o, near ? -profile.recess : 0.09, kit === 'arched' ? c : tone);
    if (kit === 'bare') return;
    if (!near) {
      const m = kit === 'plain' ? 0.1 : 0.17;
      t.quad(f.at(u0 - m, y0 - 0.14, 0.045), f.at(u1 + m, y0 - 0.14, 0.045), f.at(u1 + m, y1 + 0.2, 0.045), f.at(u0 - m, y1 + 0.2, 0.045), ...UNIT_UV, c, f.n);
      return;
    }
    if (kit === 'arched') { box(t, f, u0 - 0.1, u1 + 0.1, y0 - 0.15, y0, 0, 0.14, c); return; }
    if (kit === 'plain') {
      box(t, f, u0 - 0.1, u1 + 0.1, y0 - 0.12, y0, -profile.recess, 0.09, c);
      box(t, f, u0 - 0.12, u1 + 0.12, y1, y1 + 0.22, 0, 0.03, c, FRONT);
      return;
    }
    const a = 0.16;
    box(t, f, u0 - a, u0, y0, y1, 0, 0.07, c, JAMB);
    box(t, f, u1, u1 + a, y0, y1, 0, 0.07, c, JAMB);
    box(t, f, u0 - a, u1 + a, y1, y1 + a, 0, 0.07, c, FRONT);
    box(t, f, u0 - 0.2, u1 + 0.2, y0 - 0.14, y0, -profile.recess, 0.16, c);
    if (kit === 'classical') { box(t, f, u0 - a - 0.08, u1 + a + 0.08, y1 + a, y1 + a + 0.14, 0, 0.18, c); return; }
    box(t, f, u0 - a, u1 + a, y1 + a, y1 + a + 0.14, 0, 0.08, c, JAMB);
    box(t, f, u0 - a - 0.1, u1 + a + 0.1, y1 + a + 0.14, y1 + a + 0.24, 0, 0.2, c);
    pediment(t, f, u0 - a - 0.1, u1 + a + 0.1, y1 + a + 0.24, 0.3, 0, 0.2, c);
  }

  /** Canted ground-floor bay, the signature of many Tyneside terraces. */
  private bayWindow(ctx: Ctx, f: EdgeFrame, o: Opening, wall: THREE.Color, tone: THREE.Color): void {
    const out = 0.62, cant = 0.45, sill = o.y0 + 0.72, head = o.y1 - 0.18;
    const plan: [number, number][] = [[o.u0, 0], [o.u0 + cant, out], [o.u1 - cant, out], [o.u1, 0]];
    const world = plan.map(([u, d]) => f.xz(u, d));
    const t = this.on(Layer.Trim);
    for (let i = 0; i < 3; i++) {
      const [ax, az] = world[i]!, [bx, bz] = world[i + 1]!;
      const len = Math.hypot(bx - ax, bz - az), s = (bx - ax) * f.nz - (bz - az) * f.nx;
      const side = s > 0 ? 1 : -1;
      const nx = ((bz - az) / len) * -side, nz = ((bx - ax) / len) * side;
      const facet = EdgeFrame.fromEdge(ax, az, bx, bz, nx, nz, f.uOffset + o.u0 + i);
      wallWithHoles(ctx.wall, facet, { u0: 0, u1: len, y0: Math.min(o.y0 - 0.4, o.y0), y1: sill }, [], wall);
      this.sprite(ctx.profile.pane, facet, { u0: 0.06, u1: len - 0.06, y0: sill + 0.06, y1: head }, 0, tone, i === 1 && len > 1.3 ? 2 : 1);
      box(t, facet, 0, 0.06, sill, head, -0.02, 0.03, ctx.trim, JAMB);
      box(t, facet, len - 0.06, len, sill, head, -0.02, 0.03, ctx.trim, JAMB);
      box(t, facet, 0, len, sill - 0.06, sill + 0.06, 0, 0.08, ctx.trim, FRONT);
      box(t, facet, 0, len, head, o.y1, 0, 0.08, ctx.trim, FRONT);
      // Lean-to slate roof back to the wall.
      const apex = o.y1 + 0.5, back = [plan[i]![0], plan[i + 1]![0]].map((u) => Math.min(Math.max(u, o.u0 + 0.12), o.u1 - 0.12));
      this.on(Layer.Slate).quad({ x: ax, y: o.y1, z: az }, { x: bx, y: o.y1, z: bz }, f.at(back[1]!, apex, 0), f.at(back[0]!, apex, 0), [0, 0], [len, 0], [len, 0.8], [0, 0.8], col(0x5c636d), { x: nx, y: 1, z: nz });
    }
  }

  private shopfront(ctx: Ctx, f: EdgeFrame, o: Opening, unit: FrontageUnit, wall: THREE.Color): void {
    const near = this.level === 'near', depth = 0.3, riser = 0.5, top = o.y1;
    const fascia = col(pick(FASCIA_COLOURS, hash01(`${ctx.r.id}:fascia:${unit.seed}`)));
    const retail = ctx.profile.id === 'retail_shopfront';
    const plain = this.on(Layer.Plain), trim = this.on(Layer.Trim);
    const span = o.u1 - o.u0, back = near ? -depth : 0.05;
    const ends = o.ends ?? [true, true], a = o.u0 - (ends[0] ? PILASTER_W : 0), b = o.u1 + (ends[1] ? PILASTER_W : 0), h = FASCIA_H - 0.12;
    if (near) reveals(ctx.wall, f, o, depth, wall, false);
    box(plain, f, a, b, top, top + h, 0, 0.16, fascia, near ? undefined : FRONT);
    // One invented trading name per frontage, centred on the fascia.
    const row = Math.floor(hash01(`${ctx.r.id}:sign:${unit.index}:${o.u0.toFixed(0)}`) * SIGN_ROWS), sw = Math.min(span * 0.8, 5.4) / 2, mid = (a + b) / 2;
    const v0 = 1 - (row + 1) / SIGN_ROWS, v1 = 1 - row / SIGN_ROWS, sh = Math.min(h * 0.72, (sw * 2) / 8) / 2, my = top + h / 2;
    if (o.door) this.on(Layer.Signs).quad(f.at(mid - sw, my - sh, 0.175), f.at(mid + sw, my - sh, 0.175), f.at(mid + sw, my + sh, 0.175), f.at(mid - sw, my + sh, 0.175), [0, v0], [1, v0], [1, v1], [0, v1], fascia, f.n);
    const segments = segmentsExcluding(o.u0, o.u1, o.door ? [[o.door.u0, o.door.u1]] : []);
    for (const [p, q] of segments) {
      this.sprite(Layer.ShopWindow, f, { u0: p, u1: q, y0: o.y0 + riser, y1: top }, back, SHOP_GLASS, Math.max(1, Math.round((q - p) / 3.4)));
      box(plain, f, p, q, o.y0 - 0.2, o.y0 + riser, near ? -depth : 0, near ? -depth + 0.12 : 0.06, fascia, { front: true, top: true });
      if (!near) continue;
      const panes = Math.max(1, Math.round((q - p) / 1.7));
      for (let k = 0; k <= panes; k++) { const u = p + ((q - p) * k) / panes; box(plain, f, Math.max(p, u - 0.04), Math.min(q, u + 0.04), o.y0 + riser, top, -depth, -depth + 0.09, fascia, JAMB); }
    }
    if (o.door) {
      ctx.info.doors++;
      this.sprite(Layer.ShopDoor, f, { u0: o.door.u0, u1: o.door.u1, y0: o.y0, y1: top }, back + 0.02, fascia);
    }
    if (!near) return;
    box(plain, f, o.u0, o.u1, top - 0.62, top - 0.54, -depth, -depth + 0.09, fascia, FRONT); // transom
    box(trim, f, a - 0.1, b + 0.1, top + h, top + h + 0.14, 0, 0.3, ctx.trim); // moulded cap
    for (const [p, q] of [[a, o.u0], [o.u1, b]] as const) box(retail ? plain : trim, f, p, q, o.y0 - 0.2, top, 0, 0.14, retail ? fascia : ctx.trim, JAMB);
    box(trim, f, o.u0, o.u1, o.y0 - 0.2, o.y0 + 0.02, -depth, 0.05, ctx.trim, { front: true, top: true });
    // Awnings on some shops.
    if (retail && unit.seed > 0.62 && span > 3) {
      const y = top + 0.05, reach = 1.25, drop = 0.75;
      plain.quad(f.at(o.u0, y, 0.17), f.at(o.u1, y, 0.17), f.at(o.u1, y - drop, reach), f.at(o.u0, y - drop, reach), ...UNIT_UV, fascia, { x: f.nx, y: 1, z: f.nz });
      plain.quad(f.at(o.u0, y, 0.17), f.at(o.u1, y, 0.17), f.at(o.u1, y - drop, reach), f.at(o.u0, y - drop, reach), ...UNIT_UV, fascia, { x: -f.nx, y: -1, z: -f.nz });
      box(plain, f, o.u0, o.u1, y - drop - 0.18, y - drop, reach - 0.01, reach, fascia, { front: true, back: true });
    }
  }

  // ------------------------------------------------------------------ roofline

  private balusters(ctx: Ctx, f: EdgeFrame, u0: number, u1: number, y0: number, y1: number): void {
    const t = this.on(Layer.Trim), n = Math.max(1, Math.floor((u1 - u0) / 0.42)), step = (u1 - u0) / n;
    for (let i = 0; i < n; i++) {
      const u = u0 + step * (i + 0.5);
      box(t, f, u - 0.08, u + 0.08, y0, y1, -0.22, -0.06, ctx.trim, { front: true, back: true, left: true, right: true });
    }
  }

  /** Chimney stack standing behind a parapet. */
  private stack(ctx: Ctx, f: EdgeFrame, u: number, seed: number, colour: THREE.Color): void {
    const w = 1.0 + seed * 0.8, d = 0.8, inset = 3.2, y0 = ctx.zones.roofLine;
    for (const [du, o] of [[-w / 2, -inset - d], [w / 2, -inset - d], [-w / 2, -inset + d], [w / 2, -inset + d]] as const) if (!insideFootprint(ctx.r.p, ...f.xz(u + du, o))) return;
    const slope = ctx.range ? Math.min(ctx.range.rise, inset * RANGE_PITCH) + 0.5 : 0;
    this.stackBox(ctx, f, u, w, -inset, d, y0, y0 + slope + 1.4 + seed * 0.9, colour);
  }

  /** Chimney on the apex of a gable wall. */
  private gableStack(ctx: Ctx, f: EdgeFrame, line: readonly [number, number][]): void {
    const apex = line.reduce((a, b) => (b[1] > a[1] ? b : a));
    if (apex[0] < 0.6 || apex[0] > f.length - 0.6) return;
    this.stackBox(ctx, f, apex[0], 1.15, -0.32, 0.6, ctx.r.b + apex[1] - 0.9, ctx.r.b + apex[1] + 1.15, ctx.base);
  }

  private stackBox(ctx: Ctx, f: EdgeFrame, u: number, w: number, out: number, d: number, y0: number, y1: number, colour: THREE.Color): void {
    const sides: BoxFaces = { front: true, back: true, left: true, right: true };
    box(ctx.wall, f, u - w / 2, u + w / 2, y0, y1, out - d / 2, out + d / 2, colour, { ...sides, top: true });
    ctx.info.chimneys++;
    if (this.level !== 'near') return;
    box(this.on(Layer.Trim), f, u - w / 2 - 0.05, u + w / 2 + 0.05, y1 - 0.12, y1, out - d / 2 - 0.05, out + d / 2 + 0.05, ctx.trim, ALL_FACES);
    const pots = Math.max(2, Math.round(w / 0.38));
    for (let i = 0; i < pots; i++) { const p = u - w / 2 + (w * (i + 0.5)) / pots; box(this.on(Layer.Plain), f, p - 0.1, p + 0.1, y1, y1 + 0.42, out - 0.1, out + 0.1, POT, { ...sides, top: true }); }
  }

  /** Lead-topped dormers on street slopes, lined up over the attic (inferred, on some buildings only). */
  private dormers(ctx: Ctx, roof: RangeRoof, slate: THREE.Color): void {
    const { r, zones } = ctx;
    if (roof.rise < 1.9 || hash01(`${r.id}:dormers`) > 0.45) return;
    const n = roof.outer.length, area = signedArea(roof.outer.flat() as number[]);
    for (let i = 0; i < n; i++) {
      if (roof.depth[i]! < 0.1) continue;
      const a = roof.outer[i]!, b = roof.outer[(i + 1) % n]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 9) continue;
      const [nx, nz] = outwardNormal(a[0], a[1], b[0], b[1], area, false), f = EdgeFrame.fromEdge(a[0], a[1], b[0], b[1], nx, nz);
      const count = Math.floor((len - 7) / 5.4) + 1, step = (len - 7) / Math.max(1, count);
      for (let k = 0; k < count; k++) {
        const u = 3.5 + step * (k + 0.5), y0 = zones.roofLine + 0.95 * RANGE_PITCH, y1 = y0 + 1.45, back = -0.95 - 1.45 / RANGE_PITCH, side = { left: true, right: true };
        box(this.on(Layer.Slate), f, u - 0.7, u + 0.7, y0, y1, back, -0.95, slate, side);
        box(this.on(Layer.Metal), f, u - 0.82, u + 0.82, y1, y1 + 0.12, back, -0.83, LEAD, ALL_FACES);
        this.on(Layer.Trim).quad(f.at(u - 0.7, y0, -0.95), f.at(u + 0.7, y0, -0.95), f.at(u + 0.7, y1, -0.95), f.at(u - 0.7, y1, -0.95), ...UNIT_UV, ctx.trim, f.n);
        this.sprite(Layer.Sash22, f, { u0: u - 0.5, u1: u + 0.5, y0: y0 + 0.15, y1: y1 - 0.08 }, -0.9, DARK_GLASS[1]!);
      }
    }
  }

  /** Parallel slate roofs with glazed ridges over a market hall, clipped to the space inside its street ranges. */
  private hallRoofs(roof: RangeRoof, y: number, slate: THREE.Color): void {
    const ring = roof.inner.flat() as number[], n = ring.length / 2;
    let longest = 0, tx = 1, tz = 0;
    for (let i = 0; i < n; i++) {
      const dx = ring[(2 * i + 2) % ring.length]! - ring[2 * i]!, dz = ring[(2 * i + 3) % ring.length]! - ring[2 * i + 1]!, l = Math.hypot(dx, dz);
      if (l > longest) { longest = l; tx = dx / l; tz = dz / l; }
    }
    const ox = ring[0]!, oz = ring[1]!, f = new EdgeFrame(ox, oz, tx, tz, -tz, tx, 1), base = y + roof.rise + 0.02, half = HALL_BAY_M / 2 - 0.4;
    let v0 = Infinity, v1 = -Infinity;
    for (let i = 0; i < n; i++) { const v = (ring[2 * i]! - ox) * -tz + (ring[2 * i + 1]! - oz) * tx; v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    for (let v = v0 + HALL_BAY_M / 2 + 1; v + half < v1 - 0.5; v += HALL_BAY_M) {
      const span = [v - half, v, v + half].map((o) => clearSpan(ring, f, o)), a = Math.max(...span.map((q) => q[0])) + 1, b = Math.min(...span.map((q) => q[1])) - 1;
      if (b - a < 8) continue;
      const slope = Math.hypot(half, HALL_RISE_M), glass = 0.7, gv = v + half * (1 - glass), top = base + HALL_RISE_M;
      for (const s of [1, -1]) {
        const eave = v + s * half, mid = v + s * (gv - v), ym = base + HALL_RISE_M * glass, facing = { x: f.nx * s, y: half / HALL_RISE_M, z: f.nz * s };
        this.on(Layer.Slate).quad(f.at(a, base, eave), f.at(b, base, eave), f.at(b, ym, mid), f.at(a, ym, mid), [0, 0], [b - a, 0], [b - a, slope * glass], [0, slope * glass], slate, facing);
        this.on(Layer.Glass).quad(f.at(a, ym, mid), f.at(b, ym, mid), f.at(b, top, v), f.at(a, top, v), [0, 0], [Math.round((b - a) / 1.2), 0], [Math.round((b - a) / 1.2), 1], [0, 1], RAIL_GLASS, facing);
      }
      for (const [u, d] of [[a, -1], [b, 1]] as const) this.on(Layer.Brick).triangle(f.at(u, base, v - half), f.at(u, base, v + half), f.at(u, top, v), [0, 0], [half * 2, 0], [half, HALL_RISE_M], col(0x8f6152), { x: tx * d, y: 0, z: tz * d });
    }
  }

  /** Vertical piers, brise-soleil or balconies, so modern blocks do not all read as plain ribbons. */
  private modernFront(ctx: Ctx, f: EdgeFrame, unit: FrontageUnit): void {
    const { r, profile, zones } = ctx, first = unit.floors[1], L = unit.u1 - unit.u0;
    if (!first || L < 5) return;
    const near = this.level === 'near', style = hash01(`${r.id.split('@')[0]}:modern`), top = zones.corniceBottom;
    if (r.t === 'apartments' || r.t === 'residential') {
      const pitch = 6.4, n = Math.floor(L / pitch);
      for (const band of unit.floors.slice(1)) for (let i = 0; i < n; i++) {
        const u = unit.u0 + (L * (i + 0.5)) / n, y = band.y0 + 0.05;
        box(this.on(Layer.Concrete), f, u - 1.5, u + 1.5, y - 0.18, y, 0, 1.35, BALCONY, near ? ALL_FACES : FRONT);
        box(this.on(Layer.Glass), f, u - 1.48, u + 1.48, y + 0.06, y + 1.05, 1.28, 1.32, RAIL_GLASS, { front: true, back: near, left: false, right: false });
        if (!near) continue;
        for (const s of [-1.46, 1.42]) box(this.on(Layer.Glass), f, u + s, u + s + 0.04, y + 0.06, y + 1.05, 0, 1.3, RAIL_GLASS, { left: true, right: true });
        box(this.on(Layer.Plain), f, u - 1.5, u + 1.5, y + 1.05, y + 1.11, 1.25, 1.35, METAL, ALL_FACES);
      }
      return;
    }
    if (style < 0.4) { // expressed frame
      const n = Math.max(1, Math.round(L / 3.2)), layer = profile.id === 'modern_glass' ? Layer.Plain : Layer.Concrete, colour = profile.id === 'modern_glass' ? METAL : ctx.base.clone().offsetHSL(0, 0, 0.05);
      for (let i = 0; i <= n; i++) {
        const u = Math.min(unit.u1 - 0.18, Math.max(unit.u0 + 0.18, unit.u0 + (L * i) / n));
        box(this.on(layer), f, u - 0.18, u + 0.18, first.y0, top, 0, 0.32, colour, JAMB);
      }
    } else if (style < 0.65) { // projecting sunshades over each storey
      for (const band of unit.floors.slice(1)) box(this.on(Layer.Metal), f, unit.u0 + 0.2, unit.u1 - 0.2, band.y1 - 0.24, band.y1 - 0.12, 0, 0.55, ctx.trim, FRONT);
    } else if (style < 0.82 && near) { // slim fins
      const n = Math.floor(L / 1.6);
      for (let i = 1; i < n; i++) box(this.on(Layer.Plain), f, unit.u0 + (L * i) / n - 0.03, unit.u0 + (L * i) / n + 0.03, first.y0, top, 0, 0.24, METAL, JAMB);
    }
  }

  /** Lift overruns, plant and rooflights scattered over flat roofs, more of them on bigger roofs. */
  private roofPlant(ctx: Ctx): void {
    const ring = ctx.r.p[0]!, n = ring.length / 2, y = ctx.zones.roofLine;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, longest = 0, tx = 1, tz = 0;
    for (let i = 0; i < n; i++) {
      const x = ring[2 * i]!, z = ring[2 * i + 1]!, dx = ring[(2 * i + 2) % ring.length]! - x, dz = ring[(2 * i + 3) % ring.length]! - z, l = Math.hypot(dx, dz);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      if (l > longest) { longest = l; tx = dx / l; tz = dz / l; }
    }
    const want = Math.min(7, 1 + Math.floor(Math.abs(signedArea(ring)) / 320)), random = rng(`${ctx.r.id}:plant`);
    for (let tries = 0, made = 0; tries < want * 4 && made < want; tries++) {
      const f = new EdgeFrame(x0 + (x1 - x0) * random(), z0 + (z1 - z0) * random(), tx, tz, -tz, tx, 1), kind = random(), w = kind < 0.35 ? 1.6 + random() * 2.4 : 1 + random() * 1.4, d = 0.9 + random() * 1.5;
      if (![[-w, -d], [w, -d], [-w, d], [w, d]].every(([u, o]) => insideFootprint(ctx.r.p, ...f.xz(u! * 1.4, o! * 1.4)))) continue;
      made++;
      if (kind < 0.35) box(this.on(Layer.Concrete), f, -w, w, y, y + 2.3 + random(), -d, d, BALCONY, ALL_FACES);
      else if (kind < 0.75) { box(this.on(Layer.Metal), f, -w, w, y + 0.25, y + 1.3 + random() * 0.6, -d, d, PLANT, ALL_FACES); }
      else { box(this.on(Layer.Plain), f, -w, w, y, y + 0.3, -d, d, METAL, ALL_FACES); this.on(Layer.Glass).quad(f.at(-w, y + 0.31, -d), f.at(w, y + 0.31, -d), f.at(w, y + 0.31, d), f.at(-w, y + 0.31, d), [0, 0], [3, 0], [3, 2], [0, 2], RAIL_GLASS, { x: 0, y: 1, z: 0 }); }
    }
  }
}

/** Convenience wrapper: generate every record in one pass. */
export function generateBuildings(records: readonly BuildingRecord[], level: DetailLevel, options: GeneratorOptions = {}): ProceduralBuildingGenerator {
  const g = new ProceduralBuildingGenerator(level, options);
  for (const r of records) g.add(r);
  return g;
}

/** Longest stretch of the line `o` metres off a frame's axis that lies inside a ring. */
function clearSpan(ring: readonly number[], f: EdgeFrame, o: number): [number, number] {
  const cuts: number[] = [], n = ring.length / 2, uv = (i: number): [number, number] => { const x = ring[2 * (i % n)]! - f.ax, z = ring[2 * (i % n) + 1]! - f.az; return [x * f.tx + z * f.tz, x * f.nx + z * f.nz]; };
  for (let i = 0; i < n; i++) { const [u0, w0] = uv(i), [u1, w1] = uv(i + 1); if ((w0 - o) * (w1 - o) < 0) cuts.push(u0 + ((u1 - u0) * (o - w0)) / (w1 - w0)); }
  cuts.sort((p, q) => p - q);
  let best: [number, number] = [0, 0];
  for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1]! - cuts[i]! > best[1] - best[0]) best = [cuts[i]!, cuts[i + 1]!];
  return best;
}

/** Sub-ranges of [a, b] not covered by any gap. */
export function segmentsExcluding(a: number, b: number, gaps: readonly (readonly [number, number])[]): [number, number][] {
  const sorted = gaps.map(([g0, g1]) => [Math.max(a, g0), Math.min(b, g1)] as const).filter(([g0, g1]) => g1 > g0).sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let cursor = a;
  for (const [g0, g1] of sorted) {
    if (g0 > cursor + 1e-3) out.push([cursor, g0]);
    cursor = Math.max(cursor, g1);
  }
  if (b > cursor + 1e-3) out.push([cursor, b]);
  return out;
}
