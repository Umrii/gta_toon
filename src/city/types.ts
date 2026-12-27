import type { PedestrianFile } from './ambient/AmbientTypes';
/** Runtime map data produced by scripts/map-pipeline/build_runtime_map.py. */

export type HeightSource = 'osm_height' | 'osm_levels_estimate' | 'lidar_estimate' | 'fallback_estimate' | 'manual_override';
export type ProfileId = 'grainger_classical' | 'georgian' | 'victorian_brick' | 'victorian_commercial' | 'retail_shopfront' | 'tyneside_terrace'
  | 'modern_commercial' | 'modern_glass' | 'industrial' | 'institutional' | 'religious';
export type Confidence = 'high' | 'medium' | 'low';
export type FacadeMaterial = 'stone' | 'brick' | 'render' | 'concrete' | 'glass' | 'metal' | 'wood';
export type RoofShape = 'gabled' | 'hipped' | 'skillion' | 'pyramidal';

/** Pitched roof as a lower envelope of planes: height above base = min(a*x + b*z + c). */
export interface RoofSpec {
  readonly s: RoofShape;
  /** Rise from the lowest eave to the ridge, metres. */
  readonly h: number;
  readonly pl: readonly (readonly [number, number, number])[];
}

export interface BuildingRecord {
  readonly id: string;
  readonly role: 'outline' | 'outline_minus_parts' | 'part';
  readonly t: string;
  /** Ground base elevation (m ODN). */
  readonly b: number;
  /** Top of the volume, metres above base. */
  readonly h: number;
  /** Bottom of the volume, metres above base. */
  readonly mh: number;
  readonly src: HeightSource;
  readonly conf: Confidence;
  readonly lv: number | null;
  readonly lvs: string | null;
  readonly m: FacadeMaterial;
  readonly ms: string;
  readonly shop: boolean;
  /** Rings as flat [x0, z0, x1, z1, ...]; first is the outer ring. */
  readonly p: readonly (readonly number[])[];
  readonly n?: string;
  readonly c?: string;
  readonly rc?: string;
  readonly roof?: RoofSpec;
  /** Lowest eave height above base for pitched roofs. */
  readonly ea?: number;
  /** Architectural profile and its confidence (see classify.py). */
  readonly pf?: ProfileId;
  readonly pc?: Confidence;
  /** Listed-building grade when a Historic England entry falls on the footprint. */
  readonly li?: string;
  /** Nearest named street. */
  readonly st?: string;
}

export interface WayRecord {
  readonly id: string;
  readonly kind: 'road' | 'rail';
  /** highway=* or railway=* class. */
  readonly c: string;
  /** Width in metres. */
  readonly w: number;
  readonly ws: string;
  readonly n?: string;
  readonly o?: boolean;
  readonly ly?: number;
  /** Bridge flag. */
  readonly b: boolean;
  /** Flat [x0, z0, x1, z1, ...]. */
  readonly p: readonly number[];
  /** Per-vertex elevation (bridges only). */
  readonly y?: readonly number[];
  /** Raised approach to a bridge: 1 stands on an embankment, 2 is carried on a structure. */
  readonly rp?: 1 | 2;
  /** Pavement width on each side of a road deck, metres. */
  readonly pw?: number;
}

export interface WaterRecord {
  readonly id: string;
  readonly n?: string | null;
  readonly k?: string | null;
  /** Water surface level (m ODN). */
  readonly y: number;
  readonly p: readonly (readonly number[])[];
}

export interface LandmarkRecord {
  readonly n: string;
  readonly cat: string;
  readonly pr: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly id: string;
}

export interface TyneBridgeHero {
  readonly x: number;
  readonly z: number;
  readonly angle: number;
  readonly deck_y: number;
  readonly water_y: number;
  readonly arch_span_m: number;
  readonly arch_rise_m: number;
  readonly overall_height_above_river_m: number;
  readonly deck_width_m: number;
  readonly source: string;
}

export interface GreysMonumentHero {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly total_height_m: number;
  readonly column_diameter_m: number;
  readonly statue_height_m: number;
  readonly plinth_width_m_unverified: number;
  readonly plinth_height_m_unverified: number;
  readonly source: string;
}

export interface LandmarkFile {
  readonly landmarks: readonly LandmarkRecord[];
  readonly heroes: {
    readonly tyne_bridge?: TyneBridgeHero;
    readonly greys_monument?: GreysMonumentHero;
  };
}

export interface TerrainMeta {
  readonly nx: number;
  readonly nz: number;
  readonly spacing: number;
  /** Local x of grid column 0 (west edge). */
  readonly x0: number;
  /** Local z of grid row 0 (north edge). */
  readonly z0: number;
  readonly min: number;
  readonly max: number;
}

export interface MapManifest {
  readonly name: string;
  readonly version: number;
  readonly terrain: TerrainMeta;
  readonly files: Record<'terrain' | 'ground' | 'buildings' | 'roads' | 'water' | 'landmarks' | 'streets' | 'props' | 'shore' | 'decks', string> & { readonly pedestrian?: string };
  readonly counts: Record<string, number>;
  readonly height_sources: Record<string, number>;
  readonly attribution: readonly string[];
  readonly origin: { readonly name: string; readonly easting: number; readonly northing: number };
}

/** Rings of centimetre integers relative to the chunk corner; the first ring is the outline. */
export type StreetPolygon = readonly (readonly number[])[];
/** a carriageway, p pavement, s pedestrian street, k kerb, f path, i island, l railway, c coping stones, w white paint, y yellow paint, t tactile paving. */
export type SurfaceCode = 'a' | 'p' | 's' | 'k' | 'f' | 'i' | 'l' | 'w' | 'y' | 't' | 'c';
/** Terrain cells a chunk leaves out where water crosses them, and the exact land polygons that replace them. */
export interface ShoreChunk { readonly skip: readonly number[]; readonly land: readonly StreetPolygon[] }
/** Rings of [x, z, y, ...] in metres; the first ring is the outline. */
export type DeckPiece = readonly (readonly number[])[];
export interface DeckGroup {
  readonly ways: readonly string[];
  readonly rail?: 1;
  readonly surfaces: Partial<Record<SurfaceCode, readonly DeckPiece[]>>;
  /** Closed outlines [x, z, y, ...]; parapets and sides follow them. */
  readonly edges: readonly (readonly number[])[];
  /** Lines [x, z, y, ...] where a pavement meets the carriageway. */
  readonly kerbs: readonly (readonly number[])[];
  /** [x, z, radius] where another way carries on, so no parapet may close it. */
  readonly gates: readonly (readonly number[])[];
}
/** Concrete mouth where a road or path goes underground: front centre, direction into the hill, sizes in metres. */
export interface TunnelPortal { readonly x: number; readonly z: number; readonly dx: number; readonly dz: number; readonly y: number; readonly top: number; readonly len: number; readonly half: number; readonly mouth: number; readonly way: string }
export interface DeckFile {
  readonly groups: readonly DeckGroup[];
  readonly portals?: readonly TunnelPortal[];
  /** Archways per building id: x, z, width, direction x, direction z (into the building), repeated. */
  readonly passages?: Readonly<Record<string, readonly number[]>>;
}
export interface ShoreFile { readonly cells: number; readonly chunks: Readonly<Record<string, ShoreChunk>> }
export interface StreetFile {
  readonly size: number;
  readonly chunks: Readonly<Record<string, Partial<Record<SurfaceCode, readonly StreetPolygon[]>>>>;
}

export type PropKind = 'lamp' | 'signal' | 'beacon' | 'bench' | 'bin' | 'bollard' | 'busstop' | 'shelter' | 'tree' | 'shrub' | 'planter' | 'mooring' | 'car';
export interface PropRecord {
  readonly k: PropKind;
  readonly x: number;
  readonly z: number;
  /** Heading, radians in the x/z plane (0 = east, clockwise seen from above). */
  readonly r: number;
  readonly s: 'osm' | 'inferred';
  /** Variant: scale for trees, 0-99 for cars. */
  readonly v?: number;
  /** Trees: distance to the nearest wall, metres, when within 8 m. */
  readonly c?: number;
}

/** Placement of a bespoke Blender landmark (public/assets/blender/landmarks.json). */
export interface LandmarkModel {
  readonly name: string;
  readonly file: string;
  readonly version: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Rotation of the model's +x axis in the x/z plane, radians. */
  readonly heading: number;
  /** OSM ids of generic buildings and bridge decks this model stands in for. */
  readonly replaces: readonly string[];
  /** Flat [x, z, ...] rings where the deck passes through the quay railings. */
  readonly gates?: readonly (readonly number[])[];
}

export interface CityData {
  readonly manifest: MapManifest;
  readonly heights: Float32Array;
  readonly groundUrl: string;
  readonly ways: readonly WayRecord[];
  readonly water: readonly WaterRecord[];
  readonly shore: ShoreFile;
  readonly landmarks: LandmarkFile;
  readonly props: readonly PropRecord[];
  /** Walking network and anchors for ambient life; absent from maps built before it existed. */
  readonly pedestrian: PedestrianFile | null;
}
