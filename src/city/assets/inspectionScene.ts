import type { ProceduralAreaConfig } from '../../app/config';
import type { BuildingRecord, CityData, MapManifest } from '../types';

/**
 * Synthetic flat "map" for the asset inspection scene (`?scene=assets`).
 *
 * It contains no geographic data. It lets NewcastleScene render three versions of the same
 * 16 m x 14 m Grainger Town unit side by side, under identical lighting and shadows:
 *   x = -24: Phase 1 textured extrusion,
 *   x =   0: Stage 1 procedural generator,
 *   x = +24: Blender GLB (added by main.ts).
 * All fronts lie on z = 0 facing +Z, matching the Blender asset convention.
 */
export const INSPECTION_SLOTS = { extrusion: -24, generator: 0, blender: 24 } as const;
export const INSPECTION_HEIGHT_M = 18.2; // balustrade top of the Blender asset (its ridge is higher)

const EXTENT = 200;
const SPACING = 5;

function unit(id: string, name: string, cx: number): BuildingRecord {
  return {
    id, role: 'outline', t: 'yes', b: 0, h: INSPECTION_HEIGHT_M, mh: 0,
    src: 'osm_height', conf: 'high', lv: 4, lvs: 'osm', m: 'stone', ms: 'inspection_fixture', shop: true,
    p: [[cx - 8, -14, cx + 8, -14, cx + 8, 0, cx - 8, 0]], n: name,
  };
}

function groundTexture(): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#8d8a84'; // paving
  ctx.fillRect(0, 0, 512, 512);
  // Carriageway between z = 4.5 and z = 15.5 (row 0 = north edge, z = -100).
  const row = (z: number) => ((z + EXTENT / 2) / EXTENT) * 512;
  ctx.fillStyle = '#3c3d40';
  ctx.fillRect(0, row(4.5), 512, row(15.5) - row(4.5));
  ctx.fillStyle = '#a9a59d'; // kerb line
  ctx.fillRect(0, row(4.3), 512, 1.2);
  return canvas.toDataURL('image/png');
}

export function inspectionCityData(): CityData {
  const n = EXTENT / SPACING + 1;
  const manifest: MapManifest = {
    name: 'asset-inspection', version: 1,
    terrain: { nx: n, nz: n, spacing: SPACING, x0: -EXTENT / 2, z0: -EXTENT / 2, min: 0, max: 0 },
    files: { terrain: '', ground: '', buildings: '', roads: '', water: '', landmarks: '' },
    counts: {}, height_sources: {},
    attribution: ['Asset inspection scene: synthetic flat ground, no map data'],
    origin: { name: 'asset inspection', easting: 0, northing: 0 },
  };
  return {
    manifest,
    heights: new Float32Array(n * n),
    groundUrl: groundTexture(),
    buildings: [
      unit('inspection/extrusion', 'Phase 1 extrusion', INSPECTION_SLOTS.extrusion),
      unit('inspection/generator', 'Stage 1 generator', INSPECTION_SLOTS.generator),
    ],
    ways: [],
    water: [],
    landmarks: { landmarks: [], heroes: {} },
  };
}

/** Procedural area covering only the middle slot. */
export const INSPECTION_PROCEDURAL_AREA: ProceduralAreaConfig = {
  enabled: true,
  area: { xMin: INSPECTION_SLOTS.generator - 9, xMax: INSPECTION_SLOTS.generator + 9, zMin: -20, zMax: 5 },
};
