import type { BuildingRecord, FacadeMaterial, ProfileId } from '../types';
import { Layer, type LayerId } from '../render/layers';

/**
 * Newcastle architectural profiles for the procedural building generator.
 *
 * Profiles are visual design rules, not survey facts. The map pipeline (scripts/map-pipeline/classify.py)
 * picks one per building and records why, from which source and with what confidence.
 */
export type { ProfileId } from '../types';
export const PROFILE_IDS: readonly ProfileId[] = ['grainger_classical', 'georgian', 'victorian_brick', 'victorian_commercial', 'retail_shopfront',
  'tyneside_terrace', 'modern_commercial', 'modern_glass', 'industrial', 'institutional', 'religious'];

export type WallMaterial = 'stone' | 'brick' | 'render' | 'concrete' | 'metal';
/** Surround detail: moulded architrave, the same with a pediment, sill and lintel only, or none. */
export type WindowKitId = 'classical' | 'classical_pediment' | 'plain' | 'bare' | 'arched';
export type GroundFloorKind = 'shopfront' | 'entrances' | 'glazed' | 'house' | 'service' | 'church';

export interface ArchitecturalProfile {
  readonly id: ProfileId;
  readonly label: string;
  /** Colours for stone trim (surrounds, sills, cornices, string courses). */
  readonly trimPalette: readonly number[];
  readonly groundFloorHeight: number;
  /** Typical upper storey height; used when no plausible level count is available. */
  readonly floorHeight: number;
  /** Relative storey heights from the first floor upwards (last value repeats). */
  readonly floorWeights: readonly number[];
  readonly bayWidth: number;
  readonly windowWidth: number;
  /** Window height as a fraction of storey height. */
  readonly windowHeightRatio: number;
  /** Sill height above the storey's floor line as a fraction of storey height. */
  readonly sillRatio: number;
  /** Depth of the window recess (wall thickness shown in reveals), metres. */
  readonly recess: number;
  /** Clear wall left at each end of a façade edge, metres. */
  readonly edgeMargin: number;
  /** Bays per frontage unit [min, max]. Units vary colour and detailing along one OSM outline. */
  readonly unitBays: readonly [number, number];
  readonly pane: LayerId;
  readonly farBay: LayerId;
  readonly windowKit: WindowKitId;
  /** Kit used on the first floor (piano nobile) when a unit is detailed. */
  readonly firstFloorKit: WindowKitId;
  readonly groundFloor: GroundFloorKind;
  readonly cornice: { readonly height: number; readonly depth: number };
  readonly parapetHeight: number;
  readonly stringCourse: boolean;
  /** Probability that a frontage unit gets pilasters between bays (giant order). */
  readonly pilasterChance: number;
  /** Probability that a frontage unit's parapet is a balustrade. */
  readonly balustradeChance: number;
  readonly chimneys: boolean;
  /** Modern profiles use continuous ribbon glazing instead of punched windows. */
  readonly ribbonGlazing: boolean;
  /** One tall storey (halls, churches). */
  readonly singleStorey?: boolean;
}

const SANDSTONE = [0xc4a677, 0xb8986a, 0xcdb184, 0xae9166, 0xa38e70, 0xc1a87f];
const SANDSTONE_TRIM = [0xd2bd98, 0xcab38c, 0xd9c6a4];

/**
 * Wall colours by wall material (sRGB hex), picked deterministically per building and jittered per
 * frontage unit. The material itself comes from the runtime record (OSM tag or pipeline heuristic).
 */
export const MATERIAL_PALETTES: Record<WallMaterial, readonly number[]> = {
  stone: SANDSTONE,
  brick: [0x97644f, 0xa0705c, 0x86584a, 0xa87a66, 0x8f6152, 0x996a56],
  render: [0xe4dccb, 0xd8c9ab, 0xcfd3cc, 0xe2d0bc, 0xc9b597, 0xd9d4c6],
  concrete: [0xb9b5ab, 0xaaa69c, 0xc6c2b8, 0xa3a7a9, 0xb5a892],
  metal: [0x8f979c, 0x7b858c, 0xa4aaa8, 0x6f7f86],
};

const base = {
  trimPalette: SANDSTONE_TRIM, floorWeights: [1], edgeMargin: 0.7, unitBays: [2, 4] as const, windowKit: 'plain' as const, firstFloorKit: 'plain' as const,
  stringCourse: false, pilasterChance: 0, balustradeChance: 0, chimneys: true, ribbonGlazing: false, recess: 0.2, farBay: Layer.FarBrick,
};

export const PROFILES: Record<ProfileId, ArchitecturalProfile> = {
  grainger_classical: {
    ...base, id: 'grainger_classical', label: 'Grainger Classical', groundFloorHeight: 4.6, floorHeight: 3.6, floorWeights: [1.18, 1.0, 0.92, 0.85],
    bayWidth: 3.4, windowWidth: 1.25, windowHeightRatio: 0.6, sillRatio: 0.22, recess: 0.28, edgeMargin: 0.9, unitBays: [3, 5], pane: Layer.Sash66,
    farBay: Layer.FarClassic, windowKit: 'classical', firstFloorKit: 'classical_pediment', groundFloor: 'entrances', cornice: { height: 0.75, depth: 0.55 },
    parapetHeight: 1.1, stringCourse: true, pilasterChance: 0.35, balustradeChance: 0.3,
  },
  georgian: {
    ...base, id: 'georgian', label: 'Georgian', groundFloorHeight: 3.6, floorHeight: 3.2, floorWeights: [1.12, 1, 0.8], bayWidth: 2.9, windowWidth: 1.08,
    windowHeightRatio: 0.58, sillRatio: 0.24, unitBays: [3, 3], pane: Layer.Sash66, groundFloor: 'entrances', cornice: { height: 0.35, depth: 0.28 }, parapetHeight: 0.7,
  },
  victorian_brick: {
    ...base, id: 'victorian_brick', label: 'Victorian Brick', trimPalette: [0xd9ccb0, 0xcfc0a2], groundFloorHeight: 3.4, floorHeight: 3.0, bayWidth: 3.0,
    windowWidth: 1.1, windowHeightRatio: 0.58, sillRatio: 0.25, edgeMargin: 0.6, unitBays: [2, 3], pane: Layer.Sash22, groundFloor: 'entrances',
    cornice: { height: 0.3, depth: 0.18 }, parapetHeight: 0.6, stringCourse: true,
  },
  victorian_commercial: {
    ...base, id: 'victorian_commercial', label: 'Victorian Commercial', groundFloorHeight: 4.5, floorHeight: 3.7, floorWeights: [1.1, 1, 0.95, 0.85], bayWidth: 2.9,
    windowWidth: 1.4, windowHeightRatio: 0.62, sillRatio: 0.2, recess: 0.3, unitBays: [3, 5], pane: Layer.Sash11, farBay: Layer.FarClassic, windowKit: 'classical',
    firstFloorKit: 'classical_pediment', groundFloor: 'entrances', cornice: { height: 0.95, depth: 0.65 }, parapetHeight: 1.0, stringCourse: true, pilasterChance: 0.6,
    balustradeChance: 0.2,
  },
  retail_shopfront: {
    ...base, id: 'retail_shopfront', label: 'Retail Shopfront', trimPalette: [0xece6da, 0xe0d6c2], groundFloorHeight: 4.4, floorHeight: 3.3, bayWidth: 3.1, windowWidth: 1.25,
    windowHeightRatio: 0.55, sillRatio: 0.25, pane: Layer.Sash11, groundFloor: 'shopfront', cornice: { height: 0.45, depth: 0.3 }, parapetHeight: 0.8,
  },
  tyneside_terrace: {
    ...base, id: 'tyneside_terrace', label: 'Traditional Tyneside Terrace', trimPalette: [0xdcd0b6, 0xe6dfcf, 0xc9b99a], groundFloorHeight: 3.0, floorHeight: 2.8, bayWidth: 2.45,
    windowWidth: 1.1, windowHeightRatio: 0.56, sillRatio: 0.27, recess: 0.12, edgeMargin: 0.3, unitBays: [2, 2], pane: Layer.Sash22, groundFloor: 'house',
    cornice: { height: 0.14, depth: 0.2 }, parapetHeight: 0.35,
  },
  modern_commercial: {
    ...base, id: 'modern_commercial', label: 'Modern Commercial', trimPalette: [0x8a8f93, 0x6f7478], groundFloorHeight: 4.6, floorHeight: 3.4, bayWidth: 1.6, windowWidth: 1.5,
    windowHeightRatio: 0.55, sillRatio: 0.3, recess: 0.14, edgeMargin: 0.5, unitBays: [100, 100], pane: Layer.Curtain, farBay: Layer.FarModern, windowKit: 'bare',
    firstFloorKit: 'bare', groundFloor: 'glazed', cornice: { height: 0.25, depth: 0.08 }, parapetHeight: 0.9, chimneys: false, ribbonGlazing: true,
  },
  modern_glass: {
    ...base, id: 'modern_glass', label: 'Modern Glass and Steel', trimPalette: [0x8a8f93, 0x60686e], groundFloorHeight: 4.8, floorHeight: 3.7, bayWidth: 1.5, windowWidth: 1.5,
    windowHeightRatio: 0.86, sillRatio: 0.06, recess: 0.06, edgeMargin: 0.25, unitBays: [100, 100], pane: Layer.Curtain, farBay: Layer.FarModern, windowKit: 'bare',
    firstFloorKit: 'bare', groundFloor: 'glazed', cornice: { height: 0.2, depth: 0.12 }, parapetHeight: 1.0, chimneys: false, ribbonGlazing: true,
  },
  industrial: {
    ...base, id: 'industrial', label: 'Industrial', trimPalette: [0x767c80, 0x8f8a80], groundFloorHeight: 5, floorHeight: 4.2, bayWidth: 5.5, windowWidth: 2.4, windowHeightRatio: 0.28,
    sillRatio: 0.58, recess: 0.06, unitBays: [1, 3], pane: Layer.Casement, farBay: Layer.FarBlank, windowKit: 'bare', firstFloorKit: 'bare', groundFloor: 'service',
    cornice: { height: 0.18, depth: 0.12 }, parapetHeight: 0.3, chimneys: false,
  },
  institutional: {
    ...base, id: 'institutional', label: 'Institutional and Civic', groundFloorHeight: 4.2, floorHeight: 3.7, floorWeights: [1.05, 1], bayWidth: 3.3, windowWidth: 1.7,
    windowHeightRatio: 0.58, sillRatio: 0.24, recess: 0.24, edgeMargin: 0.9, unitBays: [4, 8], pane: Layer.Casement, farBay: Layer.FarClassic, groundFloor: 'entrances',
    cornice: { height: 0.5, depth: 0.35 }, parapetHeight: 0.9, stringCourse: true, chimneys: false,
  },
  religious: {
    ...base, id: 'religious', label: 'Religious', groundFloorHeight: 30, floorHeight: 9, bayWidth: 4.2, windowWidth: 1.5, windowHeightRatio: 0.6, sillRatio: 0.24, recess: 0.3,
    edgeMargin: 0.9, unitBays: [100, 100], pane: Layer.ChurchWindow, farBay: Layer.FarBlank, windowKit: 'arched', firstFloorKit: 'arched', groundFloor: 'church',
    cornice: { height: 0.3, depth: 0.25 }, parapetHeight: 0.8, chimneys: false, singleStorey: true,
  },
};

/** Painted joinery colours (doors, shop fascias) and per-building sash paint. */
export const DOOR_COLOURS = [0x1f2a3a, 0x2a3b2a, 0x6e2020, 0x222224, 0x5e4127, 0x2c4a55, 0x8a6a2c];
export const FASCIA_COLOURS = [0x1f3b2d, 0x16191d, 0x5a1f24, 0xcfc4ab, 0x2d4f5e, 0x3b3f44, 0x1c2a44, 0x6b5a3e, 0x7a2f1e];

export interface ProfileChoice {
  readonly profile: ProfileId;
  /** Where the choice came from; detailed reasons live in the pipeline's provenance file. */
  readonly reason: string;
  readonly wallMaterial: WallMaterial;
}

const RETAIL_TYPES = new Set(['retail', 'commercial', 'supermarket', 'kiosk', 'shop']);

export function wallFor(m: FacadeMaterial): WallMaterial {
  if (m === 'glass') return 'concrete';
  return m === 'wood' ? 'render' : m;
}

/** Use the pipeline's profile; fall back to material and type rules for records without one (fixtures). */
export function classifyProfile(r: Pick<BuildingRecord, 'm' | 'ms' | 't' | 'h' | 'pf'>, override?: ProfileId): ProfileChoice {
  if (override) {
    const wall: Partial<Record<ProfileId, WallMaterial>> = {
      victorian_brick: 'brick', tyneside_terrace: 'brick', modern_commercial: 'concrete', modern_glass: 'metal', industrial: 'metal', retail_shopfront: 'render',
    };
    return { profile: override, reason: 'qa_override', wallMaterial: wall[override] ?? 'stone' };
  }
  const wallMaterial = wallFor(r.m);
  if (r.pf) return { profile: r.pf, reason: 'pipeline', wallMaterial };
  if (r.m === 'glass' || r.m === 'concrete' || r.m === 'metal') return { profile: 'modern_commercial', reason: `material:${r.m} (${r.ms})`, wallMaterial };
  if (r.h > 40) return { profile: 'modern_commercial', reason: 'height>40m', wallMaterial: 'concrete' };
  if (RETAIL_TYPES.has(r.t)) return { profile: 'retail_shopfront', reason: `building=${r.t}`, wallMaterial };
  if (r.m === 'stone') return { profile: 'grainger_classical', reason: `material:stone (${r.ms})`, wallMaterial };
  return { profile: 'victorian_brick', reason: `material:${r.m} (${r.ms})`, wallMaterial };
}
