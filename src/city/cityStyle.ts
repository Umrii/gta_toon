import type { FacadeMaterial, HeightSource } from './types';

/** Visual tuning for the procedural city. Kept separate from geometry code. */
export interface FacadeStyle {
  /** Base wall colour (multiplied with the greyscale facade texture). */
  readonly base: number;
  /** Width of one window bay in metres (one texture tile horizontally). */
  readonly bayWidth: number;
  /** Typical storey height used when no level count is available. */
  readonly floorHeight: number;
  readonly hueJitter: number;
  readonly lightJitter: number;
  readonly roughness: number;
  readonly metalness: number;
}

export const FACADE_STYLES: Record<FacadeMaterial, FacadeStyle> = {
  stone: { base: 0xc9b48e, bayWidth: 3.4, floorHeight: 3.8, hueJitter: 0.02, lightJitter: 0.1, roughness: 0.9, metalness: 0 },
  brick: { base: 0x8e4f3a, bayWidth: 3.0, floorHeight: 3.0, hueJitter: 0.03, lightJitter: 0.14, roughness: 0.92, metalness: 0 },
  render: { base: 0xd9d3c4, bayWidth: 3.0, floorHeight: 3.0, hueJitter: 0.04, lightJitter: 0.08, roughness: 0.9, metalness: 0 },
  concrete: { base: 0xa9a59c, bayWidth: 3.6, floorHeight: 3.6, hueJitter: 0.02, lightJitter: 0.1, roughness: 0.85, metalness: 0 },
  glass: { base: 0x8fa6b8, bayWidth: 1.6, floorHeight: 3.7, hueJitter: 0.03, lightJitter: 0.1, roughness: 0.25, metalness: 0.35 },
  metal: { base: 0x8d9296, bayWidth: 2.0, floorHeight: 5.0, hueJitter: 0.05, lightJitter: 0.12, roughness: 0.6, metalness: 0.3 },
  wood: { base: 0x8b6a4a, bayWidth: 2.5, floorHeight: 3.0, hueJitter: 0.02, lightJitter: 0.1, roughness: 0.9, metalness: 0 },
};

export const ROOF_COLOURS: { flat: number; pitched: number; flatByMaterial: Partial<Record<FacadeMaterial, number>> } = {
  flat: 0x4f4e4c,
  pitched: 0x3c4047, // slate
  flatByMaterial: { stone: 0x55524d, brick: 0x4a4846, concrete: 0x63615d, glass: 0x5a5d61, metal: 0x6b6f72 },
};

/** Debug colouring for the "height source" inspection mode. */
export const HEIGHT_SOURCE_COLOURS: Record<HeightSource, number> = {
  osm_height: 0x2e8b57, // green: mapped value
  osm_levels_estimate: 0x3d7dd8, // blue: levels x storey estimate
  lidar_estimate: 0xe0a030, // amber: LiDAR DSM-DTM estimate
  fallback_estimate: 0xd03c3c, // red: type-based fallback
};

export interface WayStyle {
  readonly colour: number;
  /** Vertical lift above terrain to avoid z-fighting; larger draws on top. */
  readonly lift: number;
  readonly group: 'major' | 'minor' | 'path' | 'rail';
}

const MAJOR = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']);
const PATH = new Set(['footway', 'path', 'cycleway', 'bridleway', 'steps', 'pedestrian', 'track']);

export function wayStyle(kind: 'road' | 'rail', cls: string): WayStyle {
  if (kind === 'rail') return { colour: 0x6b6258, lift: 0.35, group: 'rail' };
  if (MAJOR.has(cls)) return { colour: 0x3a3b3e, lift: 0.45, group: 'major' };
  if (PATH.has(cls)) return { colour: cls === 'pedestrian' ? 0x9d978b : 0x8f8a80, lift: 0.25, group: 'path' };
  return { colour: 0x45464a, lift: 0.35, group: 'minor' };
}
