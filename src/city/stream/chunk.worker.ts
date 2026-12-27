import { Heightfield } from '../Heightfield';
import { transferables } from '../render/CompactBuffer';
import type { BuildingRecord, DeckFile, MapManifest, StreetFile, WaterRecord, WayRecord } from '../types';
import { ChunkBuilder } from './ChunkBuilder';
import type { WorkerReply, WorkerRequest } from './protocol';

const scope = self as unknown as { onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null; postMessage(m: WorkerReply, transfer?: Transferable[]): void };
let builder: ChunkBuilder | null = null;

async function init(req: Extract<WorkerRequest, { type: 'init' }>): Promise<void> {
  const get = async (file: string): Promise<Response> => {
    const r = await fetch(req.baseUrl + file);
    if (!r.ok) throw new Error(`Failed to load ${file} (HTTP ${r.status})`);
    return r;
  };
  const manifest = (await (await get('manifest.json')).json()) as MapManifest, f = manifest.files;
  const [heights, buildings, streets, ways, water, decks] = await Promise.all([
    get(f.terrain).then((r) => r.arrayBuffer()), get(f.buildings).then((r) => r.json() as Promise<BuildingRecord[]>), get(f.streets).then((r) => r.json() as Promise<StreetFile>),
    get(f.roads).then((r) => r.json() as Promise<WayRecord[]>), get(f.water).then((r) => r.json() as Promise<WaterRecord[]>), get(f.decks).then((r) => r.json() as Promise<DeckFile>),
  ]);
  builder = new ChunkBuilder({
    field: new Heightfield(manifest.terrain, new Float32Array(heights)), buildings, streets, ways, water, decks, hidden: new Set(req.hidden), gates: req.gates,
    ...(req.profileOverride ? { profileOverride: req.profileOverride } : {}),
  });
}

async function handle(req: WorkerRequest): Promise<void> {
  if (req.type === 'init') { await init(req); scope.postMessage({ type: 'ready' }); return; }
  if (!builder) throw new Error('Worker used before init');
  if (req.type === 'base') {
    const far = [...builder.byChunk.keys()].sort().filter((_, i) => i % req.of === req.part).flatMap((key) => { const b = builder!.buildings(key, 'far'); return b.geometry ? [{ key, geometry: b.geometry, buildings: b.count }] : []; });
    const bridges = req.part === 0 ? builder.bridges() : null;
    scope.postMessage({ type: 'base', far, bridges }, [...far.flatMap((f) => transferables(f.geometry)), ...transferables(bridges)]);
  } else if (req.type === 'chunk') {
    const t = performance.now(), buildings = builder.buildings(req.key, req.level).geometry, streets = builder.streets(req.key, req.level);
    scope.postMessage({ type: 'chunk', key: req.key, level: req.level, buildings, streets, ms: performance.now() - t }, [...transferables(buildings), ...transferables(streets)]);
  } else {
    const soup = builder.collider(req.key);
    scope.postMessage({ type: 'collider', key: req.key, soup }, soup ? [soup.position.buffer as ArrayBuffer, soup.index.buffer as ArrayBuffer] : []);
  }
}

scope.onmessage = (e) => { handle(e.data).catch((err: unknown) => scope.postMessage({ type: 'error', message: err instanceof Error ? err.stack ?? err.message : String(err) })); };
