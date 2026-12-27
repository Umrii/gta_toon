import * as THREE from 'three';
import { SUN_DIRECTION } from '../Environment';
import type { BakedRig } from './BakedRig';

/** Colour slots per look; see tools/blender/tyne_bpy/rigged.py. */
export const SLOTS = 16;

/** Instance values shared by a figure and its shadow. */
export interface Placement {
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  scale: number;
  /** Rows of the baked texture being blended, and how much of `b` shows. */
  a: number;
  b: number;
  blend: number;
  /** Row of the palette. */
  look: number;
  /** 0 hidden to 1 solid; figures dissolve in and out at the edge of the populated area. */
  fade: number;
}

const HEADER = `#include <common>
  attribute vec4 skinIndex; attribute vec4 skinWeight; attribute vec4 aLife;
  uniform highp sampler2D uBones; uniform sampler2D uPalette;
  varying vec3 vLook; varying float vFade;
  vec4 texel(int r, float row) {
    ivec2 p = ivec2(int(skinIndex.x + 0.5) * 3 + r, int(row));
    vec4 v = texelFetch(uBones, p, 0) * skinWeight.x;
    if (skinWeight.y > 0.0) v += texelFetch(uBones, ivec2(int(skinIndex.y + 0.5) * 3 + r, p.y), 0) * skinWeight.y;
    #ifdef FINE
      if (skinWeight.z > 0.0) v += texelFetch(uBones, ivec2(int(skinIndex.z + 0.5) * 3 + r, p.y), 0) * skinWeight.z;
      return v;
    #else
      return v / (skinWeight.x + skinWeight.y);
    #endif
  }
  mat4 rowPose(float row) {
    vec4 x = texel(0, row), y = texel(1, row), z = texel(2, row);
    #ifdef FINE
      float f = fract(row);
      x = mix(x, texel(0, row + 1.0), f); y = mix(y, texel(1, row + 1.0), f); z = mix(z, texel(2, row + 1.0), f);
    #endif
    return transpose(mat4(x, y, z, vec4(0.0, 0.0, 0.0, 1.0)));
  }
  mat4 lifePose() {
    mat4 m = rowPose(aLife.x);
    if (aLife.z > 0.001) { mat4 n = rowPose(aLife.y); m = m * (1.0 - aLife.z) + n * aLife.z; }
    return m;
  }`;

function material(rig: BakedRig, palette: THREE.Texture, fine: boolean, shadow: boolean): THREE.Material {
  const m: THREE.Material = shadow
    ? new THREE.MeshBasicMaterial({ color: 0x0b1016, transparent: true, opacity: 0.42, depthWrite: true, depthFunc: THREE.LessDepth, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, fog: false })
    : new THREE.MeshStandardMaterial({ roughness: 0.85 });
  if (fine) m.defines = { ...m.defines, FINE: '' };
  m.customProgramCacheKey = () => `life:${fine}:${shadow}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uBones: { value: rig.texture }, uPalette: { value: palette } });
    s.vertexShader = s.vertexShader.replace('#include <common>', shadow ? `${HEADER}\nattribute vec2 aSlope;` : HEADER)
      .replace('#include <beginnormal_vertex>', 'mat4 lifeM = lifePose(); vec3 objectNormal = mat3(lifeM) * normal;')
      .replace('#include <begin_vertex>', `${shadow ? 'mat4 lifeM = lifePose();' : ''} vec3 transformed = (lifeM * vec4(position, 1.0)).xyz;
        vLook = texelFetch(uPalette, ivec2(int(uv.x * ${SLOTS}.0), int(aLife.w)), 0).rgb; vFade = fract(aLife.w);`);
    if (shadow) {
      // Laid along the sun onto the sloping ground under the figure's feet.
      s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `
        vec4 flatPos = instanceMatrix * vec4(transformed, 1.0);
        vec3 sun = vec3(${SUN_DIRECTION.toArray().map((v) => v.toFixed(5)).join(', ')});
        vec3 foot = instanceMatrix[3].xyz; foot.y += 0.02;
        flatPos.xyz -= sun * ((flatPos.y - foot.y - dot(aSlope, flatPos.xz - foot.xz)) / (sun.y - dot(aSlope, sun.xz)));
        vec4 mvPosition = viewMatrix * flatPos;
        gl_Position = projectionMatrix * mvPosition;`);
    }
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLook; varying float vFade;')
      .replace('#include <color_fragment>', `${shadow ? '' : 'diffuseColor.rgb *= vLook;'}
        if (vFade > 0.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) < vFade) discard;`);
  };
  return m;
}

class Batch {
  readonly mesh: THREE.InstancedMesh;
  private readonly life: THREE.InstancedBufferAttribute;
  private readonly slope: THREE.InstancedBufferAttribute | null = null;
  count = 0;
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Vector3();

  constructor(source: THREE.BufferGeometry, mat: THREE.Material, readonly capacity: number, shadow: boolean) {
    const g = new THREE.BufferGeometry();
    for (const [k, v] of Object.entries(source.attributes)) g.setAttribute(k, v);
    g.setIndex(source.index);
    this.life = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute('aLife', this.life);
    if (shadow) { this.slope = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute; g.setAttribute('aSlope', this.slope); }
    this.mesh = new THREE.InstancedMesh(g, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // culled one figure at a time by the caller
    this.mesh.receiveShadow = !shadow;
    this.mesh.count = 0;
    this.mesh.visible = false;
    if (shadow) this.mesh.renderOrder = 5;
  }

  add(p: Placement, slope?: readonly [number, number]): void {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    this.mesh.setMatrixAt(i, this.m.compose(p.position, p.quaternion, this.s.setScalar(p.scale)));
    this.life.setXYZW(i, p.a, p.b, p.blend, p.look + (1 - Math.min(1, Math.max(0.01, p.fade))) * 0.99);
    if (slope) this.slope?.setXY(i, slope[0], slope[1]);
  }

  flush(): void {
    const n = this.count;
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n) for (const a of [this.mesh.instanceMatrix, this.life, this.slope]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
    this.count = 0;
  }
}

/** Draws every figure of one rig: a mesh per model and detail level, plus one projected shadow batch. */
export class Crowd {
  readonly group = new THREE.Group();
  private readonly batches = new Map<string, Batch>();
  private readonly shadows = new Map<string, Batch>();
  private readonly materials: THREE.Material[];
  private readonly palette: THREE.DataTexture;

  /** `looks` are palettes of hex colours. `shadowModels` are the simple meshes used for shadows. */
  constructor(readonly rig: BakedRig, looks: readonly (readonly string[])[], capacity: number, shadowModels: readonly string[]) {
    const px = new Uint8Array(SLOTS * looks.length * 4);
    looks.forEach((l, r) => { for (let i = 0; i < SLOTS; i++) { const c = parseInt(l[i] ?? '888888', 16); px.set([c >> 16, (c >> 8) & 255, c & 255, 255], (r * SLOTS + i) * 4); } });
    this.palette = new THREE.DataTexture(px, SLOTS, looks.length, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.palette.colorSpace = THREE.SRGBColorSpace;
    this.palette.needsUpdate = true;
    const fine = material(rig, this.palette, true, false), plain = material(rig, this.palette, false, false), dark = material(rig, this.palette, false, true);
    this.materials = [fine, plain, dark];
    for (const [name, g] of rig.models) {
      const b = new Batch(g, /_mid$|^far_/.test(name) ? plain : fine, capacity, false);
      b.mesh.name = `life:${name}`;
      this.batches.set(name, b);
      this.group.add(b.mesh);
      if (!shadowModels.includes(name)) continue;
      const s = new Batch(g, dark, capacity, true);
      s.mesh.name = `life-shadow:${name}`;
      this.shadows.set(name, s);
      this.group.add(s.mesh);
    }
  }

  add(model: string, p: Placement): void { this.batches.get(model)?.add(p); }
  shadow(model: string, p: Placement, slope: readonly [number, number]): void { this.shadows.get(model)?.add(p, slope); }
  /** Send this frame's figures to the GPU and start collecting the next. */
  flush(): void { for (const m of [this.batches, this.shadows]) for (const b of m.values()) b.flush(); }

  dispose(): void {
    for (const m of [this.batches, this.shadows]) for (const b of m.values()) { b.mesh.dispose(); b.mesh.geometry.dispose(); }
    for (const m of this.materials) m.dispose();
    this.palette.dispose();
    this.rig.dispose();
  }
}
