import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SUN_DIRECTION } from '../city/Environment';
import { damp } from './movement';

type Clip = 'idle' | 'walk' | 'run';
/** Ground speed each clip was authored for (tools/blender/assets/character.py). */
const STRIDE: Record<Clip, number> = { idle: 1, walk: 1.45, run: 4.6 };

/** Rigged character with idle/walk/run blending and a cheap projected shadow. */
export class Character {
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer | null;
  private readonly actions = new Map<Clip, THREE.AnimationAction>();
  private readonly shadowPlane = { value: 0 };

  private constructor(model: THREE.Object3D, clips: readonly THREE.AnimationClip[]) {
    this.root.name = 'player';
    this.root.add(model);
    const skinned: THREE.Mesh[] = [];
    model.traverse((o) => { if ((o as THREE.Mesh).isMesh) { const m = o as THREE.Mesh; m.receiveShadow = true; m.frustumCulled = false; skinned.push(m); } });
    // The city shadow map is cached, so the moving player casts a flat shadow projected along the sun.
    const dark = new THREE.MeshBasicMaterial({ color: 0x0b1016, transparent: true, opacity: 0.42, depthWrite: true, depthFunc: THREE.LessDepth, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, fog: false });
    dark.onBeforeCompile = (s) => {
      s.uniforms['uPlane'] = this.shadowPlane;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uPlane;').replace('#include <project_vertex>', `
        vec4 flatPos = modelMatrix * vec4(transformed, 1.0);
        flatPos.xyz -= vec3(${SUN_DIRECTION.toArray().map((v) => v.toFixed(5)).join(', ')}) * ((flatPos.y - uPlane) / ${SUN_DIRECTION.y.toFixed(5)});
        vec4 mvPosition = viewMatrix * flatPos;
        gl_Position = projectionMatrix * mvPosition;`);
    };
    for (const m of skinned) {
      let c: THREE.Mesh;
      if (m instanceof THREE.SkinnedMesh) {
        const k = new THREE.SkinnedMesh(m.geometry, dark);
        k.bind(m.skeleton, m.bindMatrix);
        c = k;
      } else c = new THREE.Mesh(m.geometry, dark);
      c.frustumCulled = false;
      c.renderOrder = 5;
      m.parent!.add(c);
    }
    this.mixer = clips.length ? new THREE.AnimationMixer(model) : null;
    for (const name of ['idle', 'walk', 'run'] as const) {
      const clip = clips.find((k) => k.name.toLowerCase().includes(name));
      if (!clip || !this.mixer) continue;
      const a = this.mixer.clipAction(clip);
      a.play();
      a.setEffectiveWeight(name === 'idle' ? 1 : 0);
      this.actions.set(name, a);
    }
  }

  static async load(url: string): Promise<Character> {
    try {
      const g = await new GLTFLoader().loadAsync(url);
      return new Character(g.scene, g.animations);
    } catch {
      console.warn('[TYNE CITY] character model missing; using a stand-in. Run npm run assets:blender.');
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.15, 6, 14), new THREE.MeshStandardMaterial({ color: 0x8a3b32, roughness: 0.8 }));
      body.position.y = 0.86;
      return new Character(body, []);
    }
  }

  update(p: THREE.Vector3, heading: number, speed: number, dt: number, grounded: boolean): void {
    this.root.position.copy(p);
    this.root.rotation.y = heading;
    this.shadowPlane.value = p.y + 0.02;
    if (!this.mixer) return;
    const run = THREE.MathUtils.smoothstep(speed, 2.2, 3.8), move = THREE.MathUtils.smoothstep(speed, 0.15, 0.9);
    const weights: Record<Clip, number> = { idle: 1 - move, walk: move * (1 - run), run: move * run };
    for (const [name, a] of this.actions) {
      a.setEffectiveWeight(damp(a.getEffectiveWeight(), weights[name], 12, dt));
      if (name !== 'idle') a.setEffectiveTimeScale(grounded ? Math.min(1.6, Math.max(0.5, speed / STRIDE[name])) : 0.4);
    }
    this.mixer.update(dt);
  }

  setVisible(on: boolean): void { this.root.visible = on; }
}
