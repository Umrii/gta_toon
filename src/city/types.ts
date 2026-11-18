/** Runtime map data produced by scripts/map-pipeline/build_runtime_map.py. */

export type HeightSource = 'osm_height' | 'osm_levels_estimate' | 'lidar_estimate' | 'fallback_estimate';
export type Confidence = 'high' | 'medium' | 'low';
export type FacadeMaterial = 'stone' | 'brick' | 'render' | 'concrete' | 'glass' | 'metal' | 'wood';
export type RoofShape = 'gabled' | 'hipped' | 'skillion' | 'pyramidal' | 'dome';

export interface RoofSpec {
  /** Rendered roof shape. */
  readonly s: RoofShape;
  /** Roof height in metres (eave to ridge). */
  readonly h: number;
  /** Oriented bounding box: centre x, centre z, long-axis angle (radians, x/z plane), length, width. */
  readonly obb: readonly [number, number, number, number, number];
  readonly across?: boolean;
  /** Skillion downslope bearing, radians clockwise from north. */
  readonly dir?: number;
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
  readonly files: Record<'terrain' | 'ground' | 'buildings' | 'roads' | 'water' | 'landmarks', string>;
  readonly counts: Record<string, number>;
  readonly height_sources: Record<string, number>;
  readonly attribution: readonly string[];
  readonly origin: { readonly name: string; readonly easting: number; readonly northing: number };
}

export interface CityData {
  readonly manifest: MapManifest;
  readonly heights: Float32Array;
  readonly groundUrl: string;
  readonly buildings: readonly BuildingRecord[];
  readonly ways: readonly WayRecord[];
  readonly water: readonly WaterRecord[];
  readonly landmarks: LandmarkFile;
}
