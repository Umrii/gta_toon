import type { DetailLevel } from '../buildings/ProceduralBuildingGenerator';
import type { PackedGeometry } from '../render/CompactBuffer';
import type { ProfileId } from '../types';

export type StreamLevel = Exclude<DetailLevel, 'far'>;
export const chunkKey = (cx: number, cz: number): string => `${cx}_${cz}`;

export interface TriangleSoup { readonly position: Float32Array; readonly index: Uint32Array; /** Leading indices that belong to buildings; the rest are street surfaces. */ readonly wallIndices?: number }

export type WorkerRequest =
  | { readonly type: 'init'; readonly baseUrl: string; readonly hidden: readonly string[]; readonly gates: readonly (readonly number[])[]; readonly profileOverride?: ProfileId }
  /** Whole-city base, shared out over the workers: far volumes of every `of`-th chunk; the first part adds the bridges and their collider. */
  | { readonly type: 'base'; readonly part: number; readonly of: number }
  | { readonly type: 'chunk'; readonly key: string; readonly level: StreamLevel }
  | { readonly type: 'collider'; readonly key: string };

export type WorkerReply =
  | { readonly type: 'ready' }
  | { readonly type: 'base'; readonly far: readonly { readonly key: string; readonly geometry: PackedGeometry; readonly buildings: number }[]; readonly bridges: PackedGeometry | null }
  | { readonly type: 'chunk'; readonly key: string; readonly level: StreamLevel; readonly buildings: PackedGeometry | null; readonly streets: PackedGeometry | null; readonly ms: number }
  | { readonly type: 'collider'; readonly key: string; readonly soup: TriangleSoup | null }
  | { readonly type: 'error'; readonly message: string };
