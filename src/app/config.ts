/** Central tuning values. Keep magic numbers out of game logic. */
export interface LoopConfig {
  /** Fixed simulation step in seconds. */
  readonly fixedStep: number;
  /** Largest frame delta accepted before clamping, in seconds. */
  readonly maxFrameDelta: number;
  /** Upper bound on fixed steps per rendered frame. */
  readonly maxSubSteps: number;
}

export interface RenderConfig {
  readonly fov: number;
  readonly near: number;
  readonly far: number;
  readonly maxPixelRatio: number;
  readonly shadows: boolean;
  readonly clearColour: number;
}

export interface TestSceneConfig {
  readonly groundSize: number;
  readonly gridDivisions: number;
  readonly blockCount: number;
  readonly seed: number;
}

export type QualityName = 'low' | 'medium' | 'high';

/** Everything that trades looks for speed. Pick with `?quality=` or the Q key. */
export interface QualityConfig {
  /** Metres from the viewer to a chunk's edge within which it shows near and medium detail. */
  readonly lod: { readonly near: number; readonly mid: number };
  /** Detailed chunks kept in memory after use. */
  readonly chunkCache: number;
  readonly workers: number;
  readonly textureSize: number;
  readonly anisotropy: number;
  readonly shadow: { readonly mapSize: number; readonly extent: number };
  /** Multiplier on street-furniture draw distances. */
  readonly propRange: number;
  readonly maxPixelRatio: number;
  /** Planar river reflection: size as a fraction of the screen (0 = off) and how often it is redrawn. */
  readonly river: { readonly reflection: number; readonly every: number };
}

export interface MapConfig {
  /** URL of the generated runtime map folder (see scripts/map-pipeline). */
  readonly baseUrl: string;
  /** Blender-built landmarks, street furniture and character. */
  readonly assetUrl: string;
  readonly cameraNear: number;
  readonly cameraFar: number;
  readonly maxOrbitDistance: number;
  readonly fov: number;
  /** Tone-mapping exposure for the outdoor city scene. */
  readonly exposure: number;
  /** Must match `streets.chunk_m` in data/configs/city-build.json. */
  readonly chunkMetres: number;
}

export interface PlayerConfig {
  /** Local metres (x east, z south of the map origin); yaw 0 faces north, positive turns left. */
  readonly spawn: { readonly x: number; readonly z: number; readonly yaw: number };
  readonly walkSpeed: number;
  readonly runSpeed: number;
  readonly mouseSensitivity: number;
  /** Extra field of view at full running speed, degrees. */
  readonly runFov: number;
  readonly cameraDistance: number;
  readonly cameraMin: number;
  readonly cameraMax: number;
  /** Collision is loaded for chunks within this many metres. */
  readonly collisionReach: number;
}

/** Full-screen map (M). Scales are screen pixels per metre. */
export interface MapScreenConfig {
  /** Space around the whole-city view, pixels. */
  readonly margin: number;
  readonly maxScale: number;
  /** Least zoom that "Find me" goes to. */
  readonly findMeScale: number;
  readonly footpathScale: number;
  /** Zoom at which place names appear: landmarks, stations and stadium, museums, other venues. */
  readonly placeScales: readonly [number, number, number, number];
  /** Zoom at which street names appear: main roads, streets, service roads. */
  readonly streetScales: readonly [number, number, number];
  /** Pixels between repeats of a street's name. */
  readonly labelGap: number;
  readonly buttonZoom: number;
  readonly wheelZoom: number;
  readonly panStep: number;
}

export type LifeLevel = 'off' | 'low' | 'medium' | 'high';

/** Ambient life at one density setting (N key or `?life=`). Counts are upper limits. */
export interface LifeLimits {
  readonly people: number;
  readonly dogs: number;
  readonly pigeons: number;
  readonly gulls: number;
  /** Metres around the viewer that are populated. */
  readonly radius: number;
  /** Multiplier on the street-by-street density in pedestrian.json. */
  readonly density: number;
  /** Full-detail figures: how many, and how near. */
  readonly nearCount: number;
  readonly near: number;
  /** Beyond `mid` metres, figures are plain silhouettes. */
  readonly mid: number;
  readonly shadow: number;
}

export interface LifeConfig {
  /** Simulation step, seconds. Frames are interpolated between steps. */
  readonly tick: number;
  /** Nothing is simulated when the camera is further than this from what it looks at. */
  readonly maxViewDistance: number;
  readonly levels: Readonly<Record<LifeLevel, LifeLimits>>;
}

export interface GameConfig {
  readonly loop: LoopConfig;
  readonly render: RenderConfig;
  readonly testScene: TestSceneConfig;
  readonly map: MapConfig;
  readonly player: PlayerConfig;
  readonly mapScreen: MapScreenConfig;
  readonly life: LifeConfig;
  readonly quality: Readonly<Record<QualityName, QualityConfig>>;
}

export const config: GameConfig = {
  loop: { fixedStep: 1 / 60, maxFrameDelta: 0.25, maxSubSteps: 5 },
  render: { fov: 60, near: 0.1, far: 2000, maxPixelRatio: 2, shadows: true, clearColour: 0xbdd0df },
  testScene: { groundSize: 400, gridDivisions: 40, blockCount: 60, seed: 1928 },
  map: {
    baseUrl: `${import.meta.env.BASE_URL}maps/newcastle-core/`, assetUrl: `${import.meta.env.BASE_URL}assets/blender/`,
    cameraNear: 0.3, cameraFar: 6000, maxOrbitDistance: 3000, fov: 60, exposure: 0.92, chunkMetres: 128,
  },
  // Beside Grey's Monument, looking down Grey Street.
  player: { spawn: { x: 6, z: 28, yaw: Math.PI * 1.08 }, walkSpeed: 1.7, runSpeed: 5.2, mouseSensitivity: 0.0022, runFov: 5, cameraDistance: 3.7, cameraMin: 1.6, cameraMax: 8, collisionReach: 45 },
  mapScreen: { margin: 14, maxScale: 6, findMeScale: 1.6, footpathScale: 0.7, placeScales: [0, 0.2, 0.6, 1.1], streetScales: [0.2, 0.55, 1.4], labelGap: 520, buttonZoom: 1.6, wheelZoom: 0.0018, panStep: 90 },
  life: {
    tick: 1 / 20, maxViewDistance: 420,
    levels: {
      off: { people: 0, dogs: 0, pigeons: 0, gulls: 0, radius: 60, density: 0, nearCount: 0, near: 0, mid: 0, shadow: 0 },
      low: { people: 30, dogs: 3, pigeons: 14, gulls: 6, radius: 100, density: 0.5, nearCount: 5, near: 11, mid: 38, shadow: 28 },
      medium: { people: 84, dogs: 8, pigeons: 36, gulls: 18, radius: 125, density: 1.1, nearCount: 9, near: 16, mid: 55, shadow: 45 },
      high: { people: 130, dogs: 12, pigeons: 60, gulls: 24, radius: 160, density: 1.6, nearCount: 16, near: 24, mid: 80, shadow: 70 },
    },
  },
  quality: {
    low: { lod: { near: 30, mid: 170 }, chunkCache: 16, workers: 1, textureSize: 256, anisotropy: 2, shadow: { mapSize: 1024, extent: 90 }, propRange: 0.55, maxPixelRatio: 1, river: { reflection: 0, every: 1 } },
    medium: { lod: { near: 60, mid: 280 }, chunkCache: 28, workers: 2, textureSize: 512, anisotropy: 4, shadow: { mapSize: 3072, extent: 150 }, propRange: 0.8, maxPixelRatio: 1, river: { reflection: 0.4, every: 2 } },
    high: { lod: { near: 110, mid: 480 }, chunkCache: 48, workers: 3, textureSize: 512, anisotropy: 8, shadow: { mapSize: 4096, extent: 190 }, propRange: 1, maxPixelRatio: 2, river: { reflection: 0.5, every: 1 } },
  },
};
