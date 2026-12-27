import * as THREE from 'three';
import type { Heightfield } from '../Heightfield';
import { densify, interpolateAlong, type RibbonPoint } from '../geometry/ribbon';
import type { CompactBuffer } from '../render/CompactBuffer';
import { Layer, type LayerId } from '../render/layers';
import type { DeckFile, DeckPiece, SurfaceCode, TunnelPortal, WaterRecord, WayRecord } from '../types';
import { ALL_FACES, EdgeFrame, box, recessedPanel, reveals, wallWithHoles } from '../buildings/facadeGeometry';
import { insideFootprint } from '../buildings/neighbours';
import { KERB_M, SURFACES } from './drape';

const DECK = 1.2, PARAPET = 1.05, EDGE = 0.3, STEP = 4;
/** Decks lower than this above dry ground get solid sides down to it: abutments and embankment walls. */
const SOLID = 2.5;
/** A parapet stands wherever the drop beside the deck is larger than this. */
const DROP = 0.7;
/** Metres that a landmark model's own end walls run beyond the mapped deck, how far they fall over that length, and how much wider they grow, by bridge name. */
const MODEL_ENDS: readonly (readonly [RegExp, number, number, number])[] = [[/Swing Bridge/, 47, 2.4, 2.2], [/^/, 0.5, 1.2, 0.6]];
const FOOT = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway']);
const UP = { x: 0, y: 1, z: 0 };

export const isFoot = (w: Pick<WayRecord, 'c'>): boolean => FOOT.has(w.c);
export const isDeck = (w: WayRecord): w is WayRecord & { y: readonly number[] } => w.b && !!w.y && w.y.length * 2 === w.p.length && w.p.length >= 4;
/** Half the full width of a deck: carriageway, pavements and edge strip. */
export const deckHalf = (w: WayRecord): number => isFoot(w) ? Math.max(w.w, 2) / 2 : Math.max(w.w, 4) / 2 + (w.pw ?? 0) + EDGE;

interface Segment { readonly way: WayRecord; readonly half: number; readonly a: RibbonPoint; readonly b: RibbonPoint }

/** Finds decks at a point, so joining decks stay open to each other. */
export class DeckIndex {
  private readonly cells = new Map<string, Segment[]>();
  constructor(ways: readonly WayRecord[], private readonly size = 16) {
    for (const way of ways) {
      if (!isDeck(way)) continue;
      const half = deckHalf(way);
      for (let i = 0; i + 1 < way.y.length; i++) {
        const a = { x: way.p[2 * i]!, y: way.y[i]!, z: way.p[2 * i + 1]! }, b = { x: way.p[2 * i + 2]!, y: way.y[i + 1]!, z: way.p[2 * i + 3]! }, s = { way, half, a, b };
        for (let cx = Math.floor((Math.min(a.x, b.x) - half - 3) / size); cx <= Math.floor((Math.max(a.x, b.x) + half + 3) / size); cx++) {
          for (let cz = Math.floor((Math.min(a.z, b.z) - half - 3) / size); cz <= Math.floor((Math.max(a.z, b.z) + half + 3) / size); cz++) {
            const k = `${cx}_${cz}`, list = this.cells.get(k);
            if (list) list.push(s); else this.cells.set(k, [s]);
          }
        }
      }
    }
  }

  /** True when a deck outside `own` covers the point at about the height `y`. `margin` widens the decks. */
  covers(x: number, y: number, z: number, tolerance: number, margin: number, own?: ReadonlySet<string>, beyond = 0): boolean {
    for (const s of this.cells.get(`${Math.floor(x / this.size)}_${Math.floor(z / this.size)}`) ?? []) {
      if (own?.has(s.way.id)) continue;
      const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const along = ((x - s.a.x) * dx + (z - s.a.z) * dz) / len;
      if (along < -beyond || along > len + beyond) continue;
      if (Math.abs((x - s.a.x) * dz - (z - s.a.z) * dx) / len > s.half + margin) continue;
      if (Math.abs(s.a.y + (s.b.y - s.a.y) * Math.min(1, Math.max(0, along / len)) - y) < tolerance) return true;
    }
    return false;
  }
}

/**
 * Every bridge deck and raised approach in the map: merged surfaces from the pipeline (scripts/map-pipeline/decks.py), with
 * sides, parapets and piers added here. Always loaded; there are few. `models` are the ways drawn by
 * landmark models, whose own walls run some way past the mapped ends.
 */
export function buildBridges(buf: CompactBuffer, decks: DeckFile, ways: readonly WayRecord[], models: readonly WayRecord[], field: Heightfield, water: readonly WaterRecord[], noPiers: RegExp): void {
  const concrete = new THREE.Color(0xa9a59b), stone = new THREE.Color(0xa99a80), kerb = new THREE.Color(0xc2c0ba);
  const wet = (x: number, z: number): boolean => water.some((w) => insideFootprint(w.p, x, z));
  const index = new DeckIndex(ways), built = MODEL_ENDS.map(([, end, fall, wider], i) => ({ end, fall, wider, index: new DeckIndex(models.filter((w) => MODEL_ENDS.findIndex(([n]) => n.test(w.n ?? '')) === i)) })), byId = new Map(ways.map((w) => [w.id, w]));
  const coping = buf.layer(Layer.Kerb);
  for (const p of decks.portals ?? []) portal(buf, p);
  for (const g of decks.groups) {
    const own = new Set(g.ways), rail = !!g.rail, body = rail ? Layer.Ashlar : Layer.Concrete, side = buf.layer(body), beam = rail ? stone : concrete;
    for (const [code, pieces] of Object.entries(g.surfaces) as [SurfaceCode, readonly DeckPiece[]][]) {
      const style = SURFACES[code], up = rail ? SURFACES.l.lift : style.lift;
      for (const rings of pieces) deckPiece(buf, field, rings, style, up, body, beam);
    }
    for (const k of g.kerbs) for (let i = 0; i + 5 < k.length; i += 3) {
      const a = { x: k[i]!, y: k[i + 2]!, z: k[i + 1]! }, b = { x: k[i + 3]!, y: k[i + 5]!, z: k[i + 4]! }, l = Math.hypot(b.x - a.x, b.z - a.z), y0 = SURFACES.a.lift - 0.02, y1 = SURFACES.p.lift;
      for (const s of [1, -1]) coping.quad({ ...a, y: a.y + y0 }, { ...b, y: b.y + y0 }, { ...b, y: b.y + y1 }, { ...a, y: a.y + y1 }, [0, 0], [l, 0], [l, KERB_M], [0, KERB_M], kerb, { x: ((b.z - a.z) / l) * s, y: 0, z: ((a.x - b.x) / l) * s });
    }
    const gated = (x: number, z: number): boolean => g.gates.some(([gx, gz, r]) => Math.hypot(x - gx!, z - gz!) < r!);
    const lift = rail ? SURFACES.l.lift : SURFACES.p.lift;
    for (const e of g.edges) {
      const n = e.length / 3, parts = Array.from({ length: n }, (_, i) => {
        const j = (i + 1) % n, a = { x: e[3 * i]!, z: e[3 * i + 1]!, y: e[3 * i + 2]! }, b = { x: e[3 * j]!, z: e[3 * j + 1]!, y: e[3 * j + 2]! }, l = Math.hypot(b.x - a.x, b.z - a.z);
        if (l < 0.005) return null;
        // Outlines run counter-clockwise in x/z and holes clockwise, so the outside is always on the same hand.
        const o = { x: (b.z - a.z) / l, y: 0, z: -(b.x - a.x) / l }, back = { x: -o.x, y: 0, z: -o.z }, mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, my = (a.y + b.y) / 2;
        const drop = Math.max(...[0, 1].map((t) => my - field.sample(mx + o.x * t, mz + o.z * t))), solid = drop < SOLID && !wet(mx, mz);
        const foot = (p: RibbonPoint): number => solid ? Math.min(field.sample(p.x, p.z) - 0.5, p.y - 0.3) : p.y - DECK;
        const open = gated(mx, mz) || index.covers(mx + o.x * 0.3, my, mz + o.z * 0.3, 0.6, 0, own) || built.some((m) => m.index.covers(mx, my, mz, m.fall, m.wider, undefined, m.end)), h = lift + (!open && drop > DROP ? PARAPET : 0);
        return { a, b, l, o, back, foot, h };
      }).filter((s) => s !== null);
      let u = 0;
      for (const [i, { a, b, l, o, back, foot, h }] of parts.entries()) {
        const wall = (p: RibbonPoint, q: RibbonPoint, yp: number, yq: number, top: number, f: THREE.Vector3Like): void => side.quad({ ...p, y: yp }, { ...q, y: yq }, { ...q, y: q.y + top }, { ...p, y: p.y + top }, [u, yp], [u + l, yq], [u + l, q.y + top], [u, p.y + top], beam, f);
        wall(a, b, foot(a), foot(b), h, o);
        if (h > lift) {
          const T = 0.3, ai = { x: a.x - o.x * T, y: a.y, z: a.z - o.z * T }, bi = { x: b.x - o.x * T, y: b.y, z: b.z - o.z * T };
          wall(ai, bi, a.y, b.y, h, back);
          coping.quad({ ...a, y: a.y + h }, { ...b, y: b.y + h }, { ...bi, y: b.y + h }, { ...ai, y: a.y + h }, [u, 0], [u + l, 0], [u + l, T], [u, T], kerb, UP);
          // Ends of the parapet, where it stops at an opening.
          const railed = (k: number): boolean => parts[(k + parts.length) % parts.length]!.h > lift;
          for (const [p, pi, s] of [[a, ai, -1], [b, bi, 1]] as const) if (!railed(i + s)) side.quad({ ...p, y: p.y }, { ...pi, y: p.y }, { ...pi, y: p.y + h }, { ...p, y: p.y + h }, [0, 0], [T, 0], [T, h], [0, h], beam, { x: ((b.x - a.x) / l) * s, y: 0, z: ((b.z - a.z) / l) * s });
        }
        u += l;
      }
    }
    // Piers under long, high decks on land.
    for (const id of g.ways) {
      const w = byId.get(id);
      if (!w || !isDeck(w) || isFoot(w) || noPiers.test(w.n ?? '')) continue;
      const dense = densify(w.p, STEP), ys = interpolateAlong(w.p, w.y, dense);
      for (let i = 8; i + 1 < dense.length; i += 8) {
        const [x, z] = dense[i]!, [px, pz] = dense[i - 1]!, l = Math.hypot(x - px, z - pz) || 1, ground = field.sample(x, z), y1 = ys[i]! - DECK + 0.1, y0 = ground - 1;
        if (ys[i]! - ground <= 5 || wet(x, z)) continue;
        const t = { x: (x - px) / l, z: (z - pz) / l }, m = { x: -t.z, z: t.x }, hw = deckHalf(w) * 0.64, hd = 0.7;
        const corner = (s: number, v: number, y: number): RibbonPoint => ({ x: x + m.x * hw * s + t.x * hd * v, y, z: z + m.z * hw * s + t.z * hd * v });
        for (const [s0, u0, s1, u1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) {
          const f = { x: m.x * (s0 + s1) + t.x * (u0 + u1), y: 0, z: m.z * (s0 + s1) + t.z * (u0 + u1) };
          side.quad(corner(s0, u0, y0), corner(s1, u1, y0), corner(s1, u1, y1), corner(s0, u0, y1), [0, y0], [hw * 2, y0], [hw * 2, y1], [0, y1], beam, f);
        }
      }
    }
  }
}

/** One cell of a deck surface, with its underside where the deck stands clear of the ground. */
function deckPiece(buf: CompactBuffer, field: Heightfield, rings: DeckPiece, style: (typeof SURFACES)[SurfaceCode], lift: number, body: LayerId, beam: THREE.Color): void {
  const loops = rings.map((r) => { const v: THREE.Vector2[] = []; for (let i = 0; i + 2 < r.length; i += 3) v.push(new THREE.Vector2(r[i], r[i + 1])); return v; });
  if (!loops[0] || loops[0].length < 3) return;
  const flat = rings.flat(), top = buf.layer(style.layer), under = buf.layer(body), tint = new THREE.Color().setRGB(style.rgb[0] / 255, style.rgb[1] / 255, style.rgb[2] / 255, THREE.SRGBColorSpace);
  for (const f of THREE.ShapeUtils.triangulateShape(loops[0], loops.slice(1))) {
    const at = (k: number, dy: number): RibbonPoint => ({ x: flat[3 * k]!, z: flat[3 * k + 1]!, y: flat[3 * k + 2]! + dy }), uv = (k: number) => [flat[3 * k]!, flat[3 * k + 1]!] as const;
    const [i, j, k] = f as [number, number, number], m = at(i, 0);
    top.triangle(at(i, lift), at(j, lift), at(k, lift), uv(i), uv(j), uv(k), tint, UP);
    if (m.y - field.sample(m.x, m.z) >= SOLID - 1) under.triangle(at(i, -DECK), at(j, -DECK), at(k, -DECK), uv(i), uv(j), uv(k), beam, { x: 0, y: -1, z: 0 });
  }
}

const MOUTH_DEPTH = 0.9, TUNNEL_DARK = 0x0b0c0e;

/** Solid block over the end of a road that goes underground, with a dark mouth, side walls and a parapet. */
export function portal(buf: CompactBuffer, p: TunnelPortal): void {
  // Edge frame along the front, u from -half to +half; its outward normal faces the road.
  const f = new EdgeFrame(p.x, p.z, -p.dz, p.dx, -p.dx, -p.dz, 1), wall = buf.layer(Layer.Concrete), plain = buf.layer(Layer.Plain), colour = new THREE.Color(0xb1aca1), cap = new THREE.Color(0xc6c1b6);
  const y0 = p.y - 1.5, hole = { u0: -p.mouth, u1: p.mouth, y0: p.y - 0.4, y1: p.top - 1.0 };
  wallWithHoles(wall, f, { u0: -p.half, u1: p.half, y0, y1: p.top }, [hole], colour);
  reveals(wall, f, hole, MOUTH_DEPTH, colour, false);
  recessedPanel(plain, f, hole, MOUTH_DEPTH, new THREE.Color(TUNNEL_DARK));
  box(wall, f, -p.half, p.half, y0, p.top, -p.len, 0, colour, { top: true, left: true, right: true, back: true });
  box(wall, f, -p.mouth - 0.35, p.mouth + 0.35, hole.y1, hole.y1 + 0.45, 0, 0.18, cap); // lintel
  box(wall, f, -p.half - 0.1, p.half + 0.1, p.top, p.top + 0.95, -0.35, 0.05, cap, ALL_FACES); // parapet, so nobody walks off the top
}
