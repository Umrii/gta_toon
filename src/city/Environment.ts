import * as THREE from 'three';

/** Afternoon sun from the south-west, as azimuth clockwise from north and elevation. */
const SUN_AZIMUTH = THREE.MathUtils.degToRad(222), SUN_ELEVATION = THREE.MathUtils.degToRad(37);
export const SUN_DIRECTION = new THREE.Vector3(Math.sin(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION), Math.sin(SUN_ELEVATION), -Math.cos(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION));

export interface ShadowSettings { readonly mapSize: number; readonly extent: number }

/** Gradient sky with soft procedural cumulus, evaluated only where sky is visible. */
function skyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: SUN_DIRECTION }, uHorizon: { value: new THREE.Color(0xc9dbe8) }, uZenith: { value: new THREE.Color(0x3f7fc4) } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 vDir; uniform vec3 uSun, uHorizon, uZenith;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ return n(p)*0.5 + n(p*2.03+3.1)*0.27 + n(p*4.1+7.7)*0.15 + n(p*8.3+1.3)*0.08; }
      void main(){
        vec3 d = normalize(vDir); float up = max(d.y, 0.0);
        vec3 c = mix(uHorizon, uZenith, pow(up, 0.55));
        float s = max(dot(d, uSun), 0.0);
        c += vec3(1.0, 0.86, 0.62) * (pow(s, 900.0) * 6.0 + pow(s, 14.0) * 0.16);
        if (d.y > 0.02) {
          vec2 p = d.xz / (d.y + 0.16) * 1.25;
          float f = fbm(p + 2.0), cover = smoothstep(0.5, 0.74, f);
          float lit = clamp(0.62 + (f - fbm(p + 2.0 + uSun.xz * 0.22)) * 2.6, 0.45, 1.1);
          c = mix(c, vec3(1.0, 0.985, 0.96) * lit, cover * smoothstep(0.02, 0.2, d.y) * 0.9);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Sky, image-based ambient light, sun with a view-following cached shadow map, and distance haze. */
export class Environment {
  readonly sun = new THREE.DirectionalLight(0xffecd0, 3.5);
  private readonly sky: THREE.Mesh;
  private readonly env: THREE.WebGLRenderTarget;
  private readonly centre = new THREE.Vector3(Infinity, 0, 0);

  constructor(private readonly scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer, private readonly shadow: ShadowSettings) {
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), skyMaterial());
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 10; // after opaque geometry, so hidden sky costs nothing
    this.sky.name = 'sky';
    scene.add(this.sky);
    const pmrem = new THREE.PMREMGenerator(renderer), room = new THREE.Scene();
    const bounce = new THREE.Mesh(new THREE.SphereGeometry(5, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 vP; void main(){ float y = normalize(vP).y; vec3 sky = mix(vec3(0.78,0.81,0.84), vec3(0.46,0.55,0.68), pow(max(y,0.0),0.6));
        gl_FragColor = vec4(mix(vec3(0.3,0.27,0.23), sky, smoothstep(-0.12,0.08,y)), 1.0); }`,
    }));
    room.add(bounce);
    this.env = pmrem.fromScene(room, 0.02);
    pmrem.dispose();
    bounce.geometry.dispose();
    bounce.material.dispose();
    scene.environment = this.env.texture;
    scene.environmentIntensity = 0.86;
    scene.fog = new THREE.FogExp2(0xbdd0df, 0.00034);
    const s = this.sun, c = s.shadow.camera;
    s.name = 'sun';
    s.castShadow = true;
    s.shadow.mapSize.set(shadow.mapSize, shadow.mapSize);
    c.left = c.bottom = -shadow.extent; c.right = c.top = shadow.extent; c.near = 1; c.far = 900;
    s.shadow.bias = -0.00025;
    s.shadow.normalBias = 0.06;
    s.shadow.intensity = 0.92;
    scene.add(s, s.target);
    renderer.shadowMap.autoUpdate = false; // the sun is fixed: redraw only when the view or city changes
  }

  /** Follow the point of interest in steps, re-rendering the shadow map only after a step. */
  follow(target: THREE.Vector3): void {
    if (Math.hypot(target.x - this.centre.x, target.z - this.centre.z) < this.shadow.extent * 0.12) return;
    this.centre.copy(target);
    this.sun.position.copy(target).addScaledVector(SUN_DIRECTION, 420);
    this.sun.target.position.copy(target);
    this.sun.target.updateMatrixWorld();
    this.invalidateShadows();
  }

  invalidateShadows(): void { this.renderer.shadowMap.needsUpdate = true; }

  dispose(): void {
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    this.env.dispose();
    this.sun.shadow.dispose();
    this.scene.remove(this.sky, this.sun, this.sun.target);
  }
}
