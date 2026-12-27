import * as THREE from 'three';
import { triangulate } from './geometry/polygon';
import type { WaterRecord } from './types';

export interface RiverSettings {
  /** Reflection size as a fraction of the drawing buffer; 0 turns planar reflections off. */
  readonly reflection: number;
  /** Draw the reflection every n frames. */
  readonly every: number;
}
/** Reflections stop mattering when the viewer is this far from any water, metres. */
const REACH_M = 420;

const WAVES = `
  // Wind ripples: directional waves bent by slow noise. Fine waves fade with distance before they alias.
  vec2 riverSlope(vec2 p, float t, float d) {
    vec2 s = vec2(0.0), w = p + 1.7 * vec2(sin(p.y * 0.11 + t * 0.21), sin(p.x * 0.09 - t * 0.17));
    s += vec2(0.86, 0.5) * cos(dot(w, vec2(0.86, 0.5)) * 0.42 + t * 0.7) * 0.012;
    s += vec2(0.35, -0.94) * cos(dot(w, vec2(0.35, -0.94)) * 0.71 + t * 0.95) * 0.012;
    float f1 = 1.0 - smoothstep(60.0, 260.0, d), f2 = 1.0 - smoothstep(18.0, 80.0, d);
    s += f1 * vec2(0.98, -0.2) * cos(dot(w, vec2(0.98, -0.2)) * 1.63 + t * 1.6) * 0.016;
    s += f1 * vec2(-0.55, 0.83) * cos(dot(w, vec2(-0.55, 0.83)) * 2.3 + t * 1.9) * 0.014;
    s += f2 * vec2(0.72, 0.69) * cos(dot(w, vec2(0.72, 0.69)) * 4.1 + t * 2.7) * 0.018;
    s += f2 * vec2(-0.9, -0.43) * cos(dot(w, vec2(-0.9, -0.43)) * 5.9 + t * 3.3) * 0.014;
    return s;
  }`;

/** Water surfaces: moving ripples, a silty body colour that shallows towards the banks, and a planar reflection. */
export class River {
  readonly mesh: THREE.Mesh | null = null;
  private readonly uniforms = {
    uTime: { value: 0 }, uReflection: { value: null as THREE.Texture | null }, uReflectionOn: { value: 0 }, uMirror: { value: new THREE.Matrix4() },
    uCover: { value: null as THREE.Texture | null }, uExtent: { value: new THREE.Vector4() },
  };
  private readonly target: THREE.WebGLRenderTarget | null = null;
  private readonly eye = new THREE.PerspectiveCamera();
  private readonly banks: THREE.Vector3[] = [];
  private readonly level: number = 0;
  private frame = 0;
  private readonly size = new THREE.Vector2();

  /** `cover` is the ground map, whose alpha is 0 over water: blurred, it gives the distance to the bank. */
  constructor(water: readonly WaterRecord[], cover: THREE.Texture, extent: readonly [x0: number, z0: number, width: number, depth: number], private readonly settings: RiverSettings) {
    const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
    let largest = 0;
    for (const w of water) {
      const { vertices, triangles } = triangulate(w.p), base = pos.length / 3;
      if (w.k === 'river' && vertices.length > largest) { largest = vertices.length; this.level = w.y; }
      vertices.forEach((v, i) => { pos.push(v.x, w.y, v.y); nrm.push(0, 1, 0); if (i % 3 === 0) this.banks.push(new THREE.Vector3(v.x, w.y, v.y)); });
      for (const [a, b, c] of triangles) idx.push(base + a!, base + b!, base + c!);
    }
    if (!idx.length) return;
    this.uniforms.uCover.value = cover;
    this.uniforms.uExtent.value.set(...extent);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.12, metalness: 0, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uMirror; varying vec3 vW; varying vec4 vMirror;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position; vMirror = uMirror * vec4(position, 1.0);');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vW; varying vec4 vMirror; uniform float uTime, uReflectionOn; uniform sampler2D uReflection, uCover; uniform vec4 uExtent;
          vec2 rSlope; float rDist;${WAVES}`)
        .replace('#include <map_fragment>', `
          rDist = length(vViewPosition);
          rSlope = riverSlope(vW.xz, uTime, rDist);
          vec2 cuv = (vW.xz - uExtent.xy) / uExtent.zw; cuv.y = 1.0 - cuv.y;
          float shore = smoothstep(0.03, 0.55, textureLod(uCover, cuv, 3.6).a);
          float drift = 0.5 + 0.5 * sin(vW.x * 0.021 + sin(vW.z * 0.034) * 1.7 + uTime * 0.02);
          diffuseColor.rgb = mix(vec3(0.042, 0.062, 0.054), vec3(0.058, 0.074, 0.060), drift);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.108, 0.078), shore * 0.75);`)
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(-rSlope.x, 1.0, -rSlope.y, 0.0)).xyz);')
        .replace('#include <opaque_fragment>', `
          if (uReflectionOn > 0.5) {
            vec3 V = normalize(vViewPosition);
            float facing = clamp(dot(normal, V), 0.0, 1.0), fresnel = 0.03 + 0.97 * pow(1.0 - facing, 5.0);
            // Ripples stretch the mirror image vertically more than sideways, as on real water.
            vec2 muv = vMirror.xy / vMirror.w + rSlope * vec2(0.55, 1.5);
            vec3 mirror = texture2D(uReflection, clamp(muv, 0.002, 0.998)).rgb;
            vec3 glint = reflectedLight.directSpecular;
            outgoingLight = mix(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, mirror, clamp(fresnel * 0.92, 0.0, 0.85)) + glint * 0.6;
          }
          #include <opaque_fragment>`);
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.name = 'water';
    if (settings.reflection > 0) {
      this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0 });
      this.uniforms.uReflection.value = this.target.texture;
    }
  }

  /** Advance the ripples and refresh the mirror image when water is in view. `hide` lists objects left out of it. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number, hide: readonly THREE.Object3D[]): void {
    this.uniforms.uTime.value = (this.uniforms.uTime.value + dt) % 3600;
    if (!this.mesh || !this.target) return;
    const near = this.inView(camera);
    this.uniforms.uReflectionOn.value = near ? 1 : 0;
    if (!near || this.frame++ % this.settings.every !== 0) return;
    renderer.getDrawingBufferSize(this.size).multiplyScalar(this.settings.reflection).floor();
    if (this.target.width !== this.size.x || this.target.height !== this.size.y) this.target.setSize(this.size.x, this.size.y);

    // Mirror the camera in the water plane, then clip everything below it with an oblique near plane.
    camera.updateMatrixWorld();
    const e = this.eye, y = this.level, p = camera.position, forward = camera.getWorldDirection(new THREE.Vector3()), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    e.position.set(p.x, 2 * y - p.y, p.z);
    e.up.set(up.x, -up.y, up.z);
    e.lookAt(p.x + forward.x, 2 * y - (p.y + forward.y), p.z + forward.z);
    e.far = camera.far;
    e.updateMatrixWorld();
    e.projectionMatrix.copy(camera.projectionMatrix);
    this.uniforms.uMirror.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(e.projectionMatrix).multiply(e.matrixWorldInverse);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(y + 0.05)).applyMatrix4(e.matrixWorldInverse), clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const m = e.projectionMatrix.elements, q = new THREE.Vector4((Math.sign(clip.x) + m[8]!) / m[0]!, (Math.sign(clip.y) + m[9]!) / m[5]!, -1, (1 + m[10]!) / m[14]!);
    clip.multiplyScalar(2 / clip.dot(q));
    m[2] = clip.x; m[6] = clip.y; m[10] = clip.z + 1; m[14] = clip.w;
    e.projectionMatrixInverse.copy(e.projectionMatrix).invert();

    const shown = hide.map((o) => o.visible), before = renderer.getRenderTarget();
    this.mesh.visible = false;
    for (const o of hide) o.visible = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, e);
    renderer.setRenderTarget(before);
    hide.forEach((o, i) => { o.visible = shown[i]!; });
    this.mesh.visible = true;
  }

  private readonly frustum = new THREE.Frustum();
  private readonly spot = new THREE.Sphere(new THREE.Vector3(), 45);
  /** True when some mapped bank within reach lies in the view. */
  private inView(camera: THREE.PerspectiveCamera): boolean {
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (camera.position.y < this.level + 0.3) return false;
    for (const b of this.banks) {
      if (Math.hypot(b.x - camera.position.x, b.z - camera.position.z) > REACH_M) continue;
      this.spot.center.copy(b);
      if (this.frustum.intersectsSphere(this.spot)) return true;
    }
    return false;
  }

  dispose(): void {
    this.target?.dispose();
    this.mesh?.geometry.dispose();
    (this.mesh?.material as THREE.Material | undefined)?.dispose();
  }
}
