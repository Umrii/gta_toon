import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Loads Blender-authored GLB assets (tools/blender) through Three's GLTFLoader.
 *
 * Asset conventions (see docs/BLENDER_PIPELINE.md): metres, Y up, origin at pavement level in the
 * centre of the front façade, front facing +Z. Transforms are applied in Blender, so the loaded
 * scene needs only a world placement.
 */
export interface GltfAssetStats {
  /** Meshes = draw calls (before shadow passes). */
  readonly meshes: number;
  readonly triangles: number;
  readonly materials: number;
  readonly textures: number;
}

export interface LoadedGltfAsset {
  readonly root: THREE.Group;
  readonly stats: GltfAssetStats;
  /** Custom properties written by the Blender pipeline (asset name, units, generator script). */
  readonly extras: Record<string, unknown>;
}

export async function loadGltfAsset(url: string, anisotropy: number): Promise<LoadedGltfAsset> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const root = gltf.scene;
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  let meshes = 0;
  let triangles = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const g = mesh.geometry;
    triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    for (const mat of [mesh.material].flat()) {
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (value instanceof THREE.Texture) {
          value.anisotropy = anisotropy;
          textures.add(value);
        }
      }
    }
  });
  const extras = (root.getObjectByProperty('type', 'Object3D')?.userData ?? root.children[0]?.userData ?? {}) as Record<string, unknown>;
  return { root, stats: { meshes, triangles, materials: materials.size, textures: textures.size }, extras };
}

/** Free GPU resources of a loaded asset. */
export function disposeGltfAsset(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const mat of [mesh.material].flat()) {
      for (const value of Object.values(mat)) if (value instanceof THREE.Texture) value.dispose();
      mat.dispose();
    }
  });
}
