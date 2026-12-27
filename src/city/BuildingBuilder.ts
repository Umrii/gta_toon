import * as THREE from 'three';
import type { BuildingRecord, FacadeMaterial, HeightSource, RoofSpec } from './types';
import { MeshBuffer } from './geometry/MeshBuffer';
import { outwardNormal, signedArea, triangulate } from './geometry/polygon';
import { FACADE_STYLES, HEIGHT_SOURCE_COLOURS, ROOF_COLOURS } from './cityStyle';

export type BuildingGroup = FacadeMaterial | 'shopfront' | 'roof';

export interface BuildingStats {
  volumes: number;
  walls: number;
  pitchedRoofs: number;
  flatRoofs: number;
  skipped: number;
}

const SHOP_BAY_M = 5;
const UP = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };

/** Deterministic 0..1 value from an id, for per-building tint variation. */
export function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Number of floors used to lay out window rows: OSM/estimated levels, else wall height / style floor height. */
export function floorCount(record: Pick<BuildingRecord, 'lv'>, wallHeight: number, styleFloor: number): number {
  const fromLevels = record.lv && record.lv > 0 ? Math.round(record.lv) : 0;
  const fromHeight = Math.max(1, Math.round(wallHeight / styleFloor));
  // Ignore level counts that would give implausible storey heights for this wall (e.g. parts).
  if (fromLevels > 0) {
    const storey = wallHeight / fromLevels;
    if (storey >= 2.4 && storey <= 7) return fromLevels;
  }
  return fromHeight;
}

/** Roof surface: returns the eave height used for walls and a function giving roof height at a point. */
export interface RoofSurface {
  /** Height above which walls stop (absolute y) at a given x/z. */
  wallTop(x: number, z: number): number;
}

class BuildingBuilderImpl {
  readonly buffers = new Map<BuildingGroup, MeshBuffer>();
  readonly stats: BuildingStats = { volumes: 0, walls: 0, pitchedRoofs: 0, flatRoofs: 0, skipped: 0 };
  private readonly colour = new THREE.Color();
  private readonly alt = new THREE.Color();
  private readonly roofColour = new THREE.Color();

  buffer(group: BuildingGroup): MeshBuffer {
    let b = this.buffers.get(group);
    if (!b) {
      b = new MeshBuffer();
      this.buffers.set(group, b);
    }
    return b;
  }

  add(r: BuildingRecord): void {
    const outer = r.p[0];
    if (!outer || outer.length < 6) {
      this.stats.skipped++;
      return;
    }
    const style = FACADE_STYLES[r.m] ?? FACADE_STYLES.brick;
    const bottom = r.b + r.mh;
    const top = r.b + r.h;
    const roof = r.roof && r.roof.h > 0.2 && r.roof.h < top - bottom ? r.roof : undefined;
    const eave = roof ? top - roof.h : top;
    if (eave - bottom < 0.3) {
      this.stats.skipped++;
      return;
    }

    // Colours: OSM building:colour when tagged, else style base with deterministic variation.
    const v = hash01(r.id);
    if (r.c) this.colour.set(r.c);
    else this.colour.set(style.base).offsetHSL((v - 0.5) * style.hueJitter, (v - 0.5) * 0.08, (v - 0.5) * style.lightJitter);
    this.alt.set(HEIGHT_SOURCE_COLOURS[r.src as HeightSource] ?? 0xff00ff);
    // Roof tone: tagged roof:colour, else slate for pitched roofs and a material-dependent flat-roof tone.
    this.roofColour.set(r.rc ?? (roof ? ROOF_COLOURS.pitched : (ROOF_COLOURS.flatByMaterial[r.m] ?? ROOF_COLOURS.flat)));
    if (!r.rc) this.roofColour.offsetHSL(0, 0, (hash01(`${r.id}:roof`) - 0.5) * 0.12);

    const surface = roof ? roofSurface(roof, eave) : { wallTop: () => eave };
    const wallH = eave - bottom;
    const floors = floorCount(r, wallH, style.floorHeight);
    const floorH = wallH / floors;
    const shopfront = r.shop && floors >= 2;
    const groundTop = bottom + floorH;

    r.p.forEach((ring, ringIndex) => {
      const area = signedArea(ring);
      const n = ring.length / 2;
      let u = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = ring[2 * i] ?? 0, az = ring[2 * i + 1] ?? 0;
        const bx = ring[2 * j] ?? 0, bz = ring[2 * j + 1] ?? 0;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const [nx, nz] = outwardNormal(ax, az, bx, bz, area, ringIndex > 0);
        const facing = { x: nx, y: 0, z: nz };
        const ua = u / style.bayWidth;
        const ub = (u + len) / style.bayWidth;
        u += len;
        const ta = surface.wallTop(ax, az);
        const tb = surface.wallTop(bx, bz);
        const start = shopfront ? groundTop : bottom;
        if (shopfront) {
          // Shopfront texture tile = one shop unit of SHOP_BAY_M metres.
          const sa = (u - len) / SHOP_BAY_M;
          const sb = u / SHOP_BAY_M;
          this.buffer('shopfront').quad(
            { x: ax, y: bottom, z: az }, { x: bx, y: bottom, z: bz },
            { x: bx, y: groundTop, z: bz }, { x: ax, y: groundTop, z: az },
            [sa, 0], [sb, 0], [sb, 1], [sa, 1],
            this.colour, this.alt, facing,
          );
        }
        const buf = this.buffer(r.m);
        const va = (start - bottom) / floorH;
        buf.quad(
          { x: ax, y: start, z: az }, { x: bx, y: start, z: bz },
          { x: bx, y: tb, z: bz }, { x: ax, y: ta, z: az },
          [ua, va], [ub, va], [ub, (tb - bottom) / floorH], [ua, (ta - bottom) / floorH],
          this.colour, this.alt, facing,
        );
        this.stats.walls++;
      }
    });

    if (roof) {
      emitPitchedRoof(this.buffer('roof'), this.buffer(r.m), r, roof, eave, this.roofColour, this.colour, this.alt);
      this.stats.pitchedRoofs++;
    } else {
      this.addFlatCap(r.p, top, UP);
      this.stats.flatRoofs++;
    }
    if (r.mh > 0.5) this.addFlatCap(r.p, bottom, DOWN, this.colour);
    this.stats.volumes++;
  }

  private addFlatCap(rings: readonly (readonly number[])[], y: number, facing: THREE.Vector3Like, colour?: THREE.Color): void {
    const { vertices, triangles } = triangulate(rings);
    const buf = this.buffer('roof');
    const c = colour ?? this.roofColour;
    for (const [i, j, k] of triangles) {
      const a = vertices[i!], b = vertices[j!], d = vertices[k!];
      if (!a || !b || !d) continue;
      buf.triangle(
        { x: a.x, y, z: a.y }, { x: b.x, y, z: b.y }, { x: d.x, y, z: d.y },
        [a.x / 4, a.y / 4], [b.x / 4, b.y / 4], [d.x / 4, d.y / 4], c, this.alt, facing,
      );
    }
  }
}

/** Walls under ridge roofs stop at the eave; gable ends are filled by the roof itself. */
export function roofSurface(roof: RoofSpec, eave: number): RoofSurface {
  if (roof.s !== 'skillion') return { wallTop: () => eave };
  const dir = roof.dir ?? roof.obb[2];
  // Downslope direction in x/z (bearing clockwise from north; north = -z).
  const dx = Math.sin(dir), dz = -Math.cos(dir);
  const [cx, cz, , L, W] = roof.obb;
  const half = Math.max(L, W) / 2;
  return {
    wallTop: (x: number, z: number) => {
      const t = ((x - cx) * dx + (z - cz) * dz) / (2 * half) + 0.5; // 0 = high side, 1 = low side
      return eave + roof.h * (1 - Math.min(Math.max(t, 0), 1));
    },
  };
}

/** Pitched roof surfaces (gabled, hipped, skillion, pyramidal, dome); gable ends go to `wallBuf`. */
export function emitPitchedRoof(
  buf: MeshBuffer, wallBuf: MeshBuffer, r: BuildingRecord, roof: RoofSpec, eave: number,
  roofColour: THREE.Color, wallColour: THREE.Color, alt: THREE.Color,
): void {
  const [cx, cz, angle, length, width] = roof.obb;
  const across = roof.across === true;
  const a = across ? angle + Math.PI / 2 : angle;
  const L = (across ? width : length) / 2;
  const W = (across ? length : width) / 2;
  const ux = Math.cos(a), uz = Math.sin(a);
  const vx = -uz, vz = ux;
  const top = eave + roof.h;
  const P = (u: number, v: number, y: number) => ({ x: cx + u * ux + v * vx, y, z: cz + u * uz + v * vz });
  const uv = (p: { x: number; z: number }): [number, number] => [p.x / 3, p.z / 3];
  const c = roofColour;
  const outward = (p: { x: number; y: number; z: number }) => ({ x: p.x - cx, y: 0.5 * L, z: p.z - cz });

  if (roof.s === 'gabled') {
    const r0 = P(-L, 0, top), r1 = P(L, 0, top);
    const e = [P(-L, -W, eave), P(L, -W, eave), P(L, W, eave), P(-L, W, eave)] as const;
    buf.quad(e[0], e[1], r1, r0, uv(e[0]), uv(e[1]), uv(r1), uv(r0), c, alt, outward(P(0, -W, 0)));
    buf.quad(e[2], e[3], r0, r1, uv(e[2]), uv(e[3]), uv(r0), uv(r1), c, alt, outward(P(0, W, 0)));
    // Gable ends use the facade material so they read as wall.
    const wall = wallBuf;
    wall.triangle(e[3], e[0], r0, [0, 0], [2 * W / 3, 0], [W / 3, roof.h / 3], wallColour, alt, { x: -ux, y: 0, z: -uz });
    wall.triangle(e[1], e[2], r1, [0, 0], [2 * W / 3, 0], [W / 3, roof.h / 3], wallColour, alt, { x: ux, y: 0, z: uz });
    return;
  }
  if (roof.s === 'hipped' && L > W) {
    const r0 = P(-L + W, 0, top), r1 = P(L - W, 0, top);
    const e = [P(-L, -W, eave), P(L, -W, eave), P(L, W, eave), P(-L, W, eave)] as const;
    buf.quad(e[0], e[1], r1, r0, uv(e[0]), uv(e[1]), uv(r1), uv(r0), c, alt, outward(P(0, -W, 0)));
    buf.quad(e[2], e[3], r0, r1, uv(e[2]), uv(e[3]), uv(r0), uv(r1), c, alt, outward(P(0, W, 0)));
    buf.triangle(e[3], e[0], r0, uv(e[3]), uv(e[0]), uv(r0), c, alt, outward(P(-L, 0, 0)));
    buf.triangle(e[1], e[2], r1, uv(e[1]), uv(e[2]), uv(r1), c, alt, outward(P(L, 0, 0)));
    return;
  }
  if (roof.s === 'skillion') {
    const surface = roofSurface(roof, eave);
    const { vertices, triangles } = triangulate(r.p);
    for (const [i, j, k] of triangles) {
      const p = vertices[i!], q = vertices[j!], s = vertices[k!];
      if (!p || !q || !s) continue;
      buf.triangle(
        { x: p.x, y: surface.wallTop(p.x, p.y), z: p.y }, { x: q.x, y: surface.wallTop(q.x, q.y), z: q.y },
        { x: s.x, y: surface.wallTop(s.x, s.y), z: s.y }, uv({ x: p.x, z: p.y }), uv({ x: q.x, z: q.y }),
        uv({ x: s.x, z: s.y }), c, alt, UP,
      );
    }
    return;
  }
  // Pyramidal / dome / hipped-square: rings shrinking toward the footprint centre.
  const ring = r.p[0] ?? [];
  const n = ring.length / 2;
  let mx = 0, mz = 0;
  for (let i = 0; i < n; i++) { mx += ring[2 * i] ?? 0; mz += ring[2 * i + 1] ?? 0; }
  mx /= n; mz /= n;
  const steps = roof.s === 'dome' ? 6 : 1;
  const level = (k: number) => {
    const t = k / steps;
    return roof.s === 'dome'
      ? { s: Math.cos((t * Math.PI) / 2), y: eave + roof.h * Math.sin((t * Math.PI) / 2) }
      : { s: 1 - t, y: eave + roof.h * t };
  };
  for (let k = 0; k < steps; k++) {
    const lo = level(k), hi = level(k + 1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const pt = (idx: number, l: { s: number; y: number }) => ({
        x: mx + ((ring[2 * idx] ?? 0) - mx) * l.s, y: l.y, z: mz + ((ring[2 * idx + 1] ?? 0) - mz) * l.s,
      });
      const a0 = pt(i, lo), b0 = pt(j, lo), a1 = pt(i, hi), b1 = pt(j, hi);
      const face = { x: (a0.x + b0.x) / 2 - mx, y: 0.3, z: (a0.z + b0.z) / 2 - mz };
      if (hi.s < 1e-3) buf.triangle(a0, b0, a1, uv(a0), uv(b0), uv(a1), c, alt, face);
      else buf.quad(a0, b0, b1, a1, uv(a0), uv(b0), uv(b1), uv(a1), c, alt, face);
    }
  }
}

/** Build merged building geometry, one buffer per facade/roof material group. */
export function buildBuildings(records: readonly BuildingRecord[]): {
  geometries: Map<BuildingGroup, THREE.BufferGeometry>;
  stats: BuildingStats;
} {
  const builder = new BuildingBuilderImpl();
  for (const r of records) builder.add(r);
  const geometries = new Map<BuildingGroup, THREE.BufferGeometry>();
  for (const [group, buffer] of builder.buffers) {
    if (buffer.vertexCount > 0) geometries.set(group, buffer.toGeometry());
  }
  return { geometries, stats: builder.stats };
}
