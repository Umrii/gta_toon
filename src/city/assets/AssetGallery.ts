import * as THREE from 'three';
import { BakedRig } from '../ambient/BakedRig';
import { Crowd } from '../ambient/Crowd';
import { DOG_LOOKS, GULL_LOOKS, peopleLooks, PIGEON_LOOKS } from '../ambient/looks';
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

  /** People, dogs and birds in rows in front of the other models: every look, then every clip. */
  async loadLife(base: string): Promise<void> {
    const [people, dogs, birds] = await Promise.all(['people', 'dogs', 'birds'].map((n) => BakedRig.load(`${base}${n}.glb`)));
    const looks = peopleLooks(), z0 = 40;
    const rows: { crowd: Crowd; items: { model: string; clip: string; look: number; scale: number; x: number; z: number; y: number }[] }[] = [
      { crowd: new Crowd(people!, looks.map((l) => l.palette), 80, ['far_man', 'far_woman']), items: [
        ...looks.map((l, i) => ({ model: l.model, clip: ['idle', 'walk', 'look', 'talk', 'walk'][i % 5]!, look: i, scale: l.scale, x: Math.floor(i / 5) * 1.1, z: z0 + (i % 5) * 1.6, y: 0 })),
        ...looks.filter((_, i) => i % 5 === 0).flatMap((l, i) => [{ ...l, model: `${l.model}_mid` }, ...(i < 2 ? [{ ...l, model: ['far_man', 'far_woman'][i]! }] : [])].map((q, k) => ({ model: q.model, clip: 'walk', look: i * 5, scale: l.scale, x: i * 1.1, z: z0 - 1.6 - k * 1.6, y: 0 }))),
        ...[...people!.clips.keys()].map((clip, i) => ({ model: looks[(i * 7) % 50]!.model, clip, look: (i * 7) % 50, scale: 1, x: 13 + (i % 9) * 1.3, z: z0 + Math.floor(i / 9) * 2, y: 0 })),
      ] },
      { crowd: new Crowd(dogs!, DOG_LOOKS.map((l) => l.palette), 40, []), items: DOG_LOOKS.flatMap((l, i) => [...dogs!.clips.keys()].map((clip, k) => ({ model: l.model, clip, look: i, scale: l.scale, x: 27 + k * 1.3, z: z0 + i * 1.3, y: 0 }))) },
      { crowd: new Crowd(birds!, [...PIGEON_LOOKS, ...GULL_LOOKS], 40, []), items: [...PIGEON_LOOKS, ...GULL_LOOKS].flatMap((_, i) => [...birds!.clips.keys()].map((clip, k) => ({ model: i < 4 ? 'pigeon' : 'gull', clip, look: i, scale: i < 4 ? 0.58 : 1, x: 36 + k * 1.3, z: z0 + i * 0.9, y: /flap|glide/.test(clip) ? 0.8 : 0 }))) },
    ];
    for (const r of rows) this.scene.add(r.crowd.group);
    const position = new THREE.Vector3(), quaternion = new THREE.Quaternion();
    this.animate = (t) => {
      for (const { crowd, items } of rows) {
        for (const q of items) crowd.add(q.model, { position: position.set(q.x, q.y, q.z), quaternion: quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI - 0.35), scale: q.scale, a: crowd.rig.frame(q.clip, t + q.x * 0.37), b: 0, blend: 0, look: q.look, fade: 1 });
        crowd.flush();
      }
    };
    this.animate(0);
    this.presets.push({ key: 'l', label: 'ambient life', target: new THREE.Vector3(5, 1, z0), position: new THREE.Vector3(5, 3, z0 + 14) });
  }

  /** Moves the ambient life models; set once they are loaded. */
  animate: (seconds: number) => void = () => undefined;
}
