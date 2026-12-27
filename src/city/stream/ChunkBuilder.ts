import { generateBuildings, type DetailLevel } from '../buildings/ProceduralBuildingGenerator';
import { insideFootprint, NeighbourIndex } from '../buildings/neighbours';
import { Heightfield } from '../Heightfield';
import { CompactBuffer, type PackedGeometry } from '../render/CompactBuffer';
import type { BuildingRecord, DeckFile, ProfileId, StreetFile, WaterRecord, WayRecord } from '../types';
import { buildBridges } from './bridges';
import { buildQuays, Gates } from './quays';
import { SURFACES, SURFACE_CODES, drapePolygon, skirt } from './drape';
import { chunkKey, type StreamLevel, type TriangleSoup } from './protocol';

export interface ChunkSource {
  readonly field: Heightfield;
  readonly buildings: readonly BuildingRecord[];
  readonly streets: StreetFile;
  readonly ways: readonly WayRecord[];
  readonly water: readonly WaterRecord[];
  readonly decks: DeckFile;
  /** Buildings replaced by bespoke landmark models. */
  readonly hidden: ReadonlySet<string>;
  /** Railing openings of the landmark bridges. */
  readonly gates?: readonly (readonly number[])[];
  readonly profileOverride?: ProfileId;
}

/** Average of the outline vertices: decides which chunk owns a building. */
export function anchor(r: Pick<BuildingRecord, 'p'>): [number, number] {
  const ring = r.p[0] ?? [], n = ring.length / 2 || 1;
  let x = 0, z = 0;
  for (let i = 0; i + 1 < ring.length; i += 2) { x += ring[i]!; z += ring[i + 1]!; }
  return [x / n, z / n];
}

/** Builds chunk geometry from map data. No WebGL here, so it runs in workers and in unit tests. */
export class ChunkBuilder {
  readonly byChunk = new Map<string, BuildingRecord[]>();
  private readonly neighbours: NeighbourIndex;

  constructor(private readonly src: ChunkSource) {
    this.neighbours = new NeighbourIndex(src.buildings);
    const { x0, z0 } = src.field.meta;
    for (const b of src.buildings) {
      if (src.hidden.has(b.id.split('@')[0]!)) continue;
      const [x, z] = anchor(b), k = chunkKey(Math.floor((x - x0) / src.streets.size), Math.floor((z - z0) / src.streets.size));
      const list = this.byChunk.get(k);
      if (list) list.push(b); else this.byChunk.set(k, [b]);
    }
  }

  private origin(key: string): [number, number] {
    const [cx, cz] = key.split('_').map(Number) as [number, number], { x0, z0 } = this.src.field.meta;
    return [x0 + cx * this.src.streets.size, z0 + cz * this.src.streets.size];
  }

  buildings(key: string, level: DetailLevel): { geometry: PackedGeometry | null; count: number } {
    const records = this.byChunk.get(key) ?? [];
    const g = generateBuildings(records, level, {
      groundAt: (x, z) => this.src.field.sample(x, z) + 0.12, neighbours: this.neighbours, ...(this.src.decks.passages ? { passages: this.src.decks.passages } : {}),
      ...(this.src.profileOverride ? { profileOverride: this.src.profileOverride } : {}),
    });
    return { geometry: g.buffer.pack(), count: records.length };
  }

  streets(key: string, level: StreamLevel): PackedGeometry | null {
    const layers = this.src.streets.chunks[key];
    if (!layers) return null;
    const buf = new CompactBuffer(), [ox, oz] = this.origin(key);
    buf.source = -1;
    for (const code of SURFACE_CODES) {
      if (level === 'mid' && (code === 't' || code === 'y')) continue;
      const style = SURFACES[code];
      for (const rings of layers[code] ?? []) {
        drapePolygon(buf, this.src.field, rings, ox, oz, style);
        if (style.skirt && level === 'near') skirt(buf, this.src.field, rings, ox, oz, style, this.src.streets.size);
      }
    }
    return buf.pack();
  }

  bridges(): PackedGeometry | null {
    const buf = new CompactBuffer();
    buf.source = -1;
    buildBridges(buf, this.src.decks, this.src.ways.filter((w) => !this.src.hidden.has(w.id)), this.src.ways.filter((w) => this.src.hidden.has(w.id)), this.src.field, this.src.water, /Tyne Bridge|Millen+ium|Swing Bridge/i);
    const gates = this.src.gates ?? [];
    // A bridge model with its own gates replaces the openings of the mapped ways it stands on.
    buildQuays(buf, this.src.water, this.src.field, new Gates(this.src.ways.filter((w) => !this.src.hidden.has(w.id) || !gates.some((g) => insideFootprint([g], w.p[0]!, w.p[1]!) || insideFootprint([g], w.p[w.p.length - 2]!, w.p[w.p.length - 1]!))), gates));
    return buf.pack();
  }

  /** Simplified collision surface: plain wall volumes plus walkable street surfaces. */
  collider(key: string): TriangleSoup | null {
    const soup = { position: [] as number[], index: [] as number[] };
    const walls = this.buildings(key, 'far').geometry;
    if (walls) { for (const v of walls.position) soup.position.push(v); for (const v of walls.index) soup.index.push(v); }
    const wallIndices = soup.index.length, layers = this.src.streets.chunks[key], [ox, oz] = this.origin(key), scratch = new CompactBuffer();
    for (const code of ['a', 'p', 's', 'k', 'f', 'i', 'l', 'c'] as const) for (const rings of layers?.[code] ?? []) drapePolygon(scratch, this.src.field, rings, ox, oz, SURFACES[code], soup);
    return soup.index.length ? { position: new Float32Array(soup.position), index: new Uint32Array(soup.index), wallIndices } : null;
  }
}
