import type { PedestrianFile } from './ambient/AmbientTypes';
import type { CityData, LandmarkFile, MapManifest, PropRecord, ShoreFile, WaterRecord, WayRecord } from './types';

async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load ${url} (HTTP ${response.status})`);
  return response;
}

async function fetchJson<T>(url: string): Promise<T> {
  return (await fetchOk(url)).json() as Promise<T>;
}

/** Loads all runtime map files for one map, validating the terrain payload size. */
export async function loadCity(baseUrl: string, onProgress?: (label: string) => void): Promise<CityData> {
  const root = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  onProgress?.('manifest');
  let manifest: MapManifest;
  try {
    manifest = await fetchJson<MapManifest>(`${root}manifest.json`);
  } catch (err) {
    throw new Error(
      `Newcastle map data not found at ${root}. Generate it with the map pipeline ` +
        `(see scripts/map-pipeline/README.md). ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const f = manifest.files;
  onProgress?.('terrain, roads, water, landmarks');
  const [terrainBuf, ways, water, landmarks, props, shore, pedestrian] = await Promise.all([
    fetchOk(root + f.terrain).then((r) => r.arrayBuffer()),
    fetchJson<WayRecord[]>(root + f.roads),
    fetchJson<WaterRecord[]>(root + f.water),
    fetchJson<LandmarkFile>(root + f.landmarks),
    fetchJson<PropRecord[]>(root + f.props),
    fetchJson<ShoreFile>(root + f.shore),
    f.pedestrian ? fetchJson<PedestrianFile>(root + f.pedestrian) : null,
  ]);
  const heights = new Float32Array(terrainBuf);
  const expected = manifest.terrain.nx * manifest.terrain.nz;
  if (heights.length !== expected) {
    throw new Error(`terrain.bin has ${heights.length} samples, expected ${expected}`);
  }
  return { manifest, heights, groundUrl: root + f.ground, ways, water, landmarks, props, shore, pedestrian };
}
