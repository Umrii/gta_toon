import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CompactBuffer, type PackedGeometry } from './render/CompactBuffer';
import { Layer, TILE_M } from './render/layers';
import type { LandmarkModel } from './types';

/** Blender material names are `<Layer>_<sRGB hex>`; anything else is a mistake in the asset. */
export function parseMaterialName(name: string): { layer: number; rgb: readonly [number, number, number] } | null {
  const m = /^([A-Za-z0-9]+)_([0-9a-f]{6})$/.exec(name), layer = m ? (Layer as Record<string, number>)[m[1]!] : undefined;
  if (!m || layer === undefined) return null;
  const c = parseInt(m[2]!, 16);
  return { layer, rgb: [c >> 16, (c >> 8) & 255, c & 255] };
}

/** Merge a landmark into one world-space geometry that shares the city material. */
export function packLandmark(root: THREE.Object3D, at: Pick<LandmarkModel, 'x' | 'y' | 'z' | 'heading'>): PackedGeometry | null {
  const buf = new CompactBuffer(), v = new THREE.Vector3(), n = new THREE.Vector3();
  const place = new THREE.Matrix4().makeRotationY(-at.heading).setPosition(at.x, at.y, at.z);
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = (mesh.material as THREE.Material).name, spec = parseMaterialName(name);
    if (!spec) { console.error(`[TYNE CITY] landmark material "${name}" has no matching texture layer`); return; }
    const g = mesh.geometry, p = g.getAttribute('position'), nm = g.getAttribute('normal'), uv = g.getAttribute('uv'), s = 1 / (TILE_M[spec.layer] ?? 1);
    const world = new THREE.Matrix4().multiplyMatrices(place, mesh.matrixWorld), rot = new THREE.Matrix3().getNormalMatrix(world), base = buf.vertexCount;
    buf.source = -1;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(world);
      n.fromBufferAttribute(nm, i).applyMatrix3(rot).normalize();
      // glTF flips v; undo it so sprites stand upright.
      buf.vertex(v.x, v.y, v.z, n.x, n.y, n.z, uv ? uv.getX(i) * s : 0, uv ? (1 - uv.getY(i)) * s : 0, ...spec.rgb, spec.layer);
    }
    const idx = g.index;
    for (let i = 0; i < (idx?.count ?? p.count); i += 3) buf.tri(base + (idx?.getX(i) ?? i), base + (idx?.getX(i + 1) ?? i + 1), base + (idx?.getX(i + 2) ?? i + 2));
  });
  return buf.pack();
}

export async function loadLandmark(url: string, at: LandmarkModel): Promise<PackedGeometry | null> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const packed = packLandmark(gltf.scene, at);
  gltf.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  return packed;
}
