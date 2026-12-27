import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Clips are sampled at this rate; the vertex shader blends between neighbouring samples. */
export const BAKE_FPS = 30;

export interface BakedClip { readonly row: number; readonly frames: number; readonly duration: number }

/**
 * A skinned GLB with every clip sampled into one texture of bone matrices: a row per frame, three texels per bone.
 * Any number of instances can then play any clip at any moment without a skeleton or mixer each.
 */
export class BakedRig {
  private constructor(
    readonly models: ReadonlyMap<string, THREE.BufferGeometry>, readonly clips: ReadonlyMap<string, BakedClip>, readonly bones: readonly string[],
    private readonly data: Float32Array, readonly texture: THREE.DataTexture,
  ) {}

  static async load(url: string): Promise<BakedRig> {
    const g = await new GLTFLoader().loadAsync(url);
    return BakedRig.bake(g.scene, g.animations);
  }

  static bake(root: THREE.Object3D, animations: readonly THREE.AnimationClip[]): BakedRig {
    const models = new Map<string, THREE.BufferGeometry>();
    let skeleton: THREE.Skeleton | null = null;
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      skeleton ??= m.skeleton;
      const g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(name, m.geometry.getAttribute(name)!);
      g.setIndex(m.geometry.getIndex());
      models.set(m.name, g);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    const sk = skeleton as THREE.Skeleton | null;
    if (!sk) throw new Error('No skinned mesh to bake');
    const bones = sk.bones, clips = new Map<string, BakedClip>();
    let rows = 0;
    for (const c of animations) {
      const frames = Math.max(1, Math.round(c.duration * BAKE_FPS));
      clips.set(c.name, { row: rows, frames, duration: c.duration });
      rows += frames + 1;
    }
    const width = bones.length * 3, data = new Float32Array(width * rows * 4), mixer = new THREE.AnimationMixer(root), m = new THREE.Matrix4();
    for (const c of animations) {
      const { row, frames } = clips.get(c.name)!;
      mixer.stopAllAction();
      const action = mixer.clipAction(c);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      for (let f = 0; f <= frames; f++) {
        mixer.setTime(Math.min(f / BAKE_FPS, c.duration));
        root.updateMatrixWorld(true);
        bones.forEach((b, i) => {
          const e = m.multiplyMatrices(b.matrixWorld, sk.boneInverses[i]!).elements, o = ((row + f) * width + i * 3) * 4;
          for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) data[o + r * 4 + k] = e[k * 4 + r]!;
        });
      }
      action.stop();
    }
    const texture = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return new BakedRig(models, clips, bones.map((b) => b.name), data, texture);
  }

  /** Texture row for a moment of a clip. One-shot clips hold their last frame. */
  frame(clip: string, time: number, once = false): number {
    const c = this.clips.get(clip);
    if (!c) throw new Error(`No clip "${clip}"`);
    const t = time * BAKE_FPS;
    return c.row + (once ? Math.min(Math.max(t, 0), c.frames - 0.001) : ((t % c.frames) + c.frames) % c.frames);
  }

  /** Where a point fixed to a bone (given in the rest pose) is at a texture row, in the model's own space. */
  point(bone: number, row: number, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const o = (Math.round(row) * this.bones.length * 3 + bone * 3) * 4, d = this.data, at = (r: number): number => d[o + r * 4]! * x + d[o + r * 4 + 1]! * y + d[o + r * 4 + 2]! * z + d[o + r * 4 + 3]!;
    return out.set(at(0), at(1), at(2));
  }

  /** Ground speed at which a gait's feet do not slide: the foot's travel, twice per cycle. */
  stride(clip: string, bone: string, x: number, y: number, z: number): number {
    const c = this.clips.get(clip), b = this.bones.indexOf(bone), p = new THREE.Vector3();
    if (!c || b < 0) return 1;
    let lo = Infinity, hi = -Infinity;
    for (let f = 0; f <= c.frames; f++) { this.point(b, c.row + f, x, y, z, p); lo = Math.min(lo, p.z); hi = Math.max(hi, p.z); }
    return (2 * (hi - lo)) / c.duration;
  }

  dispose(): void {
    this.texture.dispose();
    for (const g of this.models.values()) g.dispose();
  }
}
