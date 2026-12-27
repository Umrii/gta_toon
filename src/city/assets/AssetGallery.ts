import * as THREE from 'three';
import { Environment } from '../Environment';
import { loadGltfAsset, type GltfAssetStats } from './GltfAsset';

/** `?scene=assets`: every Blender GLB on flat ground under the game's lighting, for checking exports. */
export class AssetGallery {
  readonly scene = new THREE.Scene();
  readonly environment: Environment;
  readonly presets: { key: string; label: string; target: THREE.Vector3; position: THREE.Vector3 }[] = [];
  readonly report: Record<string, GltfAssetStats & { size: number[] }> = {};

  constructor(renderer: THREE.WebGLRenderer) {
    this.environment = new Environment(this.scene, renderer, { mapSize: 2048, extent: 110 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(5000, 1200), new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  async load(files: readonly string[], base: string): Promise<void> {
    let x = 0;
    for (const [i, file] of files.entries()) {
      try {
        const { root, stats } = await loadGltfAsset(base + file, 8);
        if (file === 'props.glb') root.children.forEach((c, k) => c.position.set(k * 6, 0, 0));
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
        x += size.x / 2 + 20;
        root.position.x += x - c.x;
        this.scene.add(root);
        const r = Math.max(size.x, size.y, size.z), target = new THREE.Vector3(x, size.y * 0.42, c.z);
        this.presets.push({ key: '1234567890g'[i] ?? '', label: file.replace('.glb', ''), target, position: target.clone().add(new THREE.Vector3(-r * 0.55, r * 0.22, r * 0.95 + 3)) });
        this.report[file] = { ...stats, size: size.toArray().map((v) => +v.toFixed(2)) };
        x += size.x / 2 + 20;
      } catch (err) { console.error(`[TYNE CITY] ${file} failed to load`, err); }
    }
  }
}
