import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { QualityConfig } from '../app/config';
import { AmbientLife } from './ambient/AmbientLife';
import { Environment } from './Environment';
import { Heightfield } from './Heightfield';
import { loadLandmark } from './landmarkModel';
import { buildGreysMonument, buildTyneBridge } from './Landmarks';
import { setOverlayVisible } from './overlay';
import { Props } from './Props';
import { River, type RiverSettings } from './River';
import { createCityMaterial, toBufferGeometry } from './render/CityMaterial';
import { createLayerTexture } from './render/layerTextures';
import { Layer } from './render/layers';
import { StreetNames } from './streetNames';
import { CityStreamer } from './stream/CityStreamer';
import type { TriangleSoup } from './stream/protocol';
import { Terrain } from './Terrain';
import type { CityData, LandmarkModel, LandmarkRecord, ProfileId } from './types';

const LABEL_MAX_DISTANCE_M = 900;

export interface CameraPreset {
  readonly key: string;
  readonly label: string;
  readonly target: THREE.Vector3;
  readonly position: THREE.Vector3;
}

export interface CityOptions {
  readonly baseUrl: string;
  readonly assetUrl: string;
  readonly quality: QualityConfig;
  readonly chunkMetres: number;
  /** Development QA only: force one architectural profile. */
  readonly profileOverride?: ProfileId;
}

/** Newcastle built from the runtime map: streamed chunks, terrain, water, landmarks, props and labels. */
export class NewcastleScene {
  readonly scene = new THREE.Scene();
  readonly presets: CameraPreset[] = [];
  readonly streets: StreetNames;
  readonly landmarks = new THREE.Group();
  /** Placement of the Blender landmarks. */
  models: readonly LandmarkModel[] = [];
  props: Props | null = null;
  life: AmbientLife | null = null;
  private river: River | null = null;
  /** Collision for the landmark models, which stand in for generic buildings. */
  readonly landmarkSoups: TriangleSoup[] = [];
  private readonly labels = new THREE.Group();
  private readonly labelRenderer = new CSS2DRenderer();
  private readonly disposables: { dispose(): void }[] = [];
  private readonly shown = new Map<string, boolean>();
  private inspecting = false;
  private readonly raised = new THREE.Vector3();

  private constructor(
    readonly data: CityData, readonly terrain: Heightfield, readonly streamer: CityStreamer, private readonly ground: Terrain, readonly environment: Environment,
    private readonly setInspection: (on: boolean) => void, labelContainer: HTMLElement,
  ) {
    this.streets = new StreetNames(data.ways);
    this.scene.add(ground.mesh, streamer.group, this.landmarks, this.labels);
    this.labelRenderer.domElement.className = 'labels';
    labelContainer.appendChild(this.labelRenderer.domElement);
    streamer.onChange = () => { this.syncTerrain(); environment.invalidateShadows(); };
  }

  static async create(data: CityData, renderer: THREE.WebGLRenderer, labelContainer: HTMLElement, o: CityOptions, onProgress: (label: string) => void): Promise<NewcastleScene> {
    const { quality: q } = o, terrain = new Heightfield(data.manifest.terrain, data.heights);
    onProgress('materials');
    const layers = createLayerTexture(q.textureSize, Math.min(q.anisotropy, renderer.capabilities.getMaxAnisotropy()));
    const city = createCityMaterial(layers), streets = createCityMaterial(layers);
    // Streets lie centimetres above the terrain; the offset keeps them on top at a distance.
    Object.assign(streets.material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 });
    const models = await loadModels(o.assetUrl);
    const cover = await new THREE.TextureLoader().loadAsync(data.groundUrl), groundMaterial = createGroundMaterial(cover, layers);
    const t = data.manifest.terrain, extent = [(t.nx - 1) * t.spacing, (t.nz - 1) * t.spacing] as const;
    const streamer = await CityStreamer.create({
      baseUrl: o.baseUrl, origin: [t.x0, t.z0], columns: Math.ceil(extent[0] / o.chunkMetres), rows: Math.ceil(extent[1] / o.chunkMetres), size: o.chunkMetres,
      hidden: models.flatMap((m) => m.replaces), gates: models.flatMap((m) => m.gates ?? []), material: city.material, streetMaterial: streets.material, lod: q.lod, workers: q.workers, cache: q.chunkCache,
      ...(o.profileOverride ? { profileOverride: o.profileOverride } : {}),
    }, onProgress);
    const scene = new THREE.Scene(), environment = new Environment(scene, renderer, q.shadow);
    const s = new NewcastleScene(data, terrain, streamer, new Terrain(terrain, o.chunkMetres, groundMaterial, data.shore), environment, (on) => { city.setInspection(on); }, labelContainer);
    // Environment was attached to a temporary scene so construction order stays simple; move it over.
    s.scene.add(...scene.children);
    s.scene.environment = scene.environment;
    s.scene.environmentIntensity = scene.environmentIntensity;
    s.scene.fog = scene.fog;
    s.disposables.push(layers, city.material, streets.material, groundMaterial);
    s.addWater(cover, q.river);
    onProgress('landmarks and street furniture');
    await Promise.all([s.addLandmarks(models, o.assetUrl, city.material), s.addProps(o.assetUrl, q.propRange), s.addLife(o.assetUrl)]);
    s.addLabels(data.landmarks.landmarks);
    s.buildPresets();
    return s;
  }

  /** Stream chunks and move shadows around the viewer. `focus` is what they look at; `eye` is the camera. */
  update(eye: THREE.Vector3, focus: THREE.Vector3): void {
    const above = Math.max(0, eye.y - this.terrain.sample(eye.x, eye.z) - 20);
    this.streamer.update(eye.x, eye.z, above);
    // Walking: shadows around the player. From the air: around the point looked at.
    this.environment.follow(this.raised.copy(focus));
    if (this.props?.update(eye.x, eye.z, above)) this.environment.invalidateShadows();
  }

  private syncTerrain(): void {
    for (const c of this.streamer.chunks.values()) {
      const detailed = c.shown !== 'far';
      if (this.shown.get(c.key) !== detailed) { this.shown.set(c.key, detailed); this.ground.setDetailed(c.key, detailed); }
    }
  }

  get isHeightSourceMode(): boolean { return this.inspecting; }
  setHeightSourceMode(on: boolean): void { this.inspecting = on; this.setInspection(on); }

  toggleLabels(): boolean {
    this.labels.visible = !this.labels.visible;
    // The CSS overlay keeps its last frame when rendering stops, so hide the element itself too.
    setOverlayVisible(this.labelRenderer.domElement, this.labels.visible);
    return this.labels.visible;
  }

  toggleBuildings(): boolean {
    const on = !this.landmarks.visible;
    this.landmarks.visible = on;
    this.streamer.setVisible(on);
    return on;
  }

  renderLabels(camera: THREE.Camera, width: number, height: number): void {
    if (!this.labels.visible) return;
    for (const l of this.labels.children) l.visible = l.position.distanceTo(camera.position) < LABEL_MAX_DISTANCE_M;
    this.labelRenderer.setSize(width, height);
    this.labelRenderer.render(this.scene, camera);
  }

  private addWater(cover: THREE.Texture, settings: RiverSettings): void {
    const t = this.terrain.meta;
    this.river = new River(this.data.water, cover, [t.x0, t.z0, (t.nx - 1) * t.spacing, (t.nz - 1) * t.spacing], settings);
    if (this.river.mesh) this.scene.add(this.river.mesh);
    this.disposables.push(this.river);
  }

  /** Moving water and its mirror image; call after `update`, just before drawing. Small street furniture is left out of the mirror. */
  drawRiver(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, dt: number): void {
    this.river?.update(renderer, this.scene, camera, dt, [this.labels, ...(this.props?.small ?? []), ...(this.life ? [this.life.group] : [])]);
  }

  /** Bespoke Blender models where they exist, else the simple stand-ins from Phase 1. */
  private async addLandmarks(models: readonly LandmarkModel[], assetUrl: string, material: THREE.Material): Promise<void> {
    this.models = models;
    await Promise.all(models.map(async (m) => {
      const packed = await loadLandmark(`${assetUrl}${m.file}`, m);
      if (!packed) return;
      const mesh = new THREE.Mesh(toBufferGeometry(packed), material);
      mesh.name = `landmark:${m.name}`;
      mesh.castShadow = mesh.receiveShadow = true;
      this.disposables.push(mesh.geometry);
      this.landmarkSoups.push({ position: packed.position, index: packed.index });
      this.landmarks.add(mesh);
    }));
    const have = new Set(models.map((m) => m.name)), h = this.data.landmarks.heroes;
    if (h.tyne_bridge && !have.has('tyne_bridge')) this.landmarks.add(buildTyneBridge(h.tyne_bridge, this.disposables));
    if (h.greys_monument && !have.has('greys_monument')) this.landmarks.add(buildGreysMonument(h.greys_monument, this.disposables));
  }

  private async addProps(assetUrl: string, range: number): Promise<void> {
    try {
      const lib = await new GLTFLoader().loadAsync(`${assetUrl}props.glb`);
      this.props = new Props(this.data.props, lib.scene, this.terrain, range, new Map(this.data.pedestrian?.benches.map((b) => [b[0], b[1]]) ?? []));
      this.scene.add(this.props.group);
      this.disposables.push(this.props);
    } catch (err) {
      console.warn('[TYNE CITY] street furniture unavailable; run npm run assets:blender', err);
    }
  }

  /** People, dogs and birds. The city works without them. */
  private async addLife(assetUrl: string): Promise<void> {
    if (!this.data.pedestrian) { console.warn('[TYNE CITY] no walking network; run scripts/map-pipeline/pedestrian.py for ambient life'); return; }
    try {
      this.life = await AmbientLife.create(this.data.pedestrian, this.data.props, this.terrain, assetUrl);
      this.scene.add(this.life.group);
      this.disposables.push(this.life);
    } catch (err) {
      console.warn('[TYNE CITY] ambient life unavailable; run npm run assets:blender -- --library people dogs birds', err);
    }
  }

  private addLabels(landmarks: readonly LandmarkRecord[]): void {
    // Curated categories only; memorial plaques and minor features are left out of the overlay.
    const keep = /^(railway=station|leisure=stadium|historic=(castle|monument|citywalls|tower)|tourism=(museum|gallery)|amenity=(theatre|townhall|university))$/;
    for (const l of landmarks.filter((q) => keep.test(q.cat) || (q.cat === 'amenity=place_of_worship' && /cathedral/i.test(q.n))).slice(0, 40)) {
      const el = document.createElement('div');
      el.className = 'map-label';
      el.textContent = l.n;
      const label = new CSS2DObject(el);
      label.position.set(l.x, l.y + 25, l.z);
      this.labels.add(label);
    }
  }

  private buildPresets(): void {
    const h = this.data.landmarks.heroes, V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const eye = (x: number, z: number, up: number) => V(x, this.terrain.sample(x, z) + up, z);
    const add = (key: string, label: string, target: THREE.Vector3, offset: THREE.Vector3) => this.presets.push({ key, label, target, position: target.clone().add(offset) });
    const named = (pattern: RegExp): THREE.Vector3 | null => {
      let sx = 0, sz = 0, n = 0;
      for (const w of this.data.ways) if (w.n && pattern.test(w.n)) for (let i = 0; i + 1 < w.p.length; i += 2) { sx += w.p[i]!; sz += w.p[i + 1]!; n++; }
      return n ? eye(sx / n, sz / n, 0) : null;
    };
    // Same framing as the November prototype, so screenshots stay comparable.
    add('1', "Grey's Monument", eye(h.greys_monument?.x ?? 0, h.greys_monument?.z ?? 0, 15), V(70, 55, 110));
    const grey = named(/^Grey Street$/), north = named(/^Northumberland Street$/), tb = h.tyne_bridge;
    if (grey) add('2', 'Grey Street', grey.add(V(0, 8, 0)), V(-25, 35, 140));
    if (north) add('3', 'Northumberland Street', north.add(V(0, 8, 0)), V(60, 60, 160));
    const station = this.data.landmarks.landmarks.find((l) => l.cat === 'railway=station' && /Central/.test(l.n));
    if (station) add('4', station.n, eye(station.x, station.z, 10), V(120, 90, 160));
    if (tb) add('5', 'Quayside & Tyne Bridge', V(tb.x, tb.deck_y, tb.z), V(-200, 60, 160));
    add('6', 'Overview', eye(0, 300, 0), V(-900, 1100, 1400));
    this.presets.push({ key: '7', label: 'Walking height, Grey Street', target: eye(2, 20, 1.6), position: eye(14, 72, 1.7) });
    this.presets.push({ key: '8', label: 'Driving height, Blackett Street', target: eye(-10, -34, 1.8), position: eye(-62, -40, 2.6) });
    add('9', 'Grainger Town, oblique', eye(15, 5, 8), V(-80, 42, 95));
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.streamer.dispose();
    this.environment.dispose();
    this.ground.mesh.dispose();
    this.labelRenderer.domElement.remove();
  }
}

async function loadModels(assetUrl: string): Promise<LandmarkModel[]> {
  const r = await fetch(`${assetUrl}landmarks.json`).catch(() => null);
  if (!r?.ok || !r.headers.get('content-type')?.includes('json')) return [];
  return ((await r.json()) as { models: LandmarkModel[] }).models;
}

/** Ground-cover colours from the map, with close-up grass and gravel detail. */
function createGroundMaterial(map: THREE.Texture, layers: THREE.DataArrayTexture): THREE.MeshStandardMaterial {
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.96 });
  m.onBeforeCompile = (s) => {
    s.uniforms['uLayers'] = { value: layers };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vG; uniform highp sampler2DArray uLayers;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.a = 1.0; // the map's alpha marks water for River; the terrain mesh itself ends at the bank
        float green = smoothstep(0.01, 0.06, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
        vec3 detail = mix(texture(uLayers, vec3(vG / 5.0, ${Layer.Path}.0)).rgb, texture(uLayers, vec3(vG / 7.0, ${Layer.Grass}.0)).rgb, green);
        diffuseColor.rgb *= detail * 1.3 * (0.86 + 0.24 * texture(uLayers, vec3(vG / 61.0, ${Layer.Render}.0)).r);`);
  };
  return m;
}
