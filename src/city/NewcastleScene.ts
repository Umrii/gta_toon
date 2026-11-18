import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { buildBuildings, type BuildingGroup, type BuildingStats } from './BuildingBuilder';
import { FACADE_STYLES } from './cityStyle';
import { createFacadeTexture } from './FacadeTextures';
import { Heightfield } from './Heightfield';
import { buildGreysMonument, buildTyneBridge } from './Landmarks';
import { buildRoads, type RoadStats } from './RoadBuilder';
import { buildTerrainGeometry } from './TerrainBuilder';
import { triangulate } from './geometry/polygon';
import type { CityData, FacadeMaterial, LandmarkRecord } from './types';

const LABEL_MAX_DISTANCE_M = 1100;

export interface CameraPreset {
  readonly key: string;
  readonly label: string;
  readonly target: THREE.Vector3;
  readonly position: THREE.Vector3;
}

export interface CitySceneStats {
  buildings: BuildingStats;
  roads: RoadStats;
  water: number;
  labels: number;
  buildMs: number;
}

/** Real-geometry Newcastle preview built from the runtime map data. */
export class NewcastleScene {
  readonly scene = new THREE.Scene();
  readonly terrain: Heightfield;
  readonly presets: CameraPreset[] = [];
  readonly stats: CitySceneStats;
  readonly labelRenderer: CSS2DRenderer;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly buildingMeshes: THREE.Mesh[] = [];
  private readonly roadMeshes: THREE.Object3D[] = [];
  private readonly labels = new THREE.Group();
  private readonly sun: THREE.DirectionalLight;
  private heightSourceMode = false;

  constructor(private readonly data: CityData, renderer: THREE.WebGLRenderer, labelContainer: HTMLElement) {
    const started = performance.now();
    this.terrain = new Heightfield(data.manifest.terrain, data.heights);
    const anisotropy = renderer.capabilities.getMaxAnisotropy();

    this.setupSkyAndLight(renderer);
    this.sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight;

    // Terrain with ground-cover texture (parks, paving, water bed) generated from OSM.
    const terrainGeo = this.track(buildTerrainGeometry(this.terrain));
    const groundTex = this.track(new THREE.TextureLoader().load(data.groundUrl));
    groundTex.colorSpace = THREE.SRGBColorSpace;
    groundTex.anisotropy = anisotropy;
    const terrainMat = this.track(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95 }));
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.name = 'terrain';
    this.scene.add(terrainMesh);

    // Buildings: one merged mesh per facade material + shopfronts + roofs.
    const built = buildBuildings(data.buildings);
    for (const [group, geometry] of built.geometries) {
      this.track(geometry);
      const mesh = new THREE.Mesh(geometry, this.buildingMaterial(group, anisotropy));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `buildings:${group}`;
      this.buildingMeshes.push(mesh);
      this.scene.add(mesh);
    }

    // Roads and railways draped on terrain; bridges use pipeline elevations.
    const roads = buildRoads(data.ways, this.terrain);
    for (const [group, geometry] of roads.geometries) {
      this.track(geometry);
      const mat = this.track(new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: group === 'rail' ? 1 : 0.88,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: group === 'major' ? -6 : -4,
      }));
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.receiveShadow = true;
      mesh.name = `ways:${group}`;
      this.roadMeshes.push(mesh);
      this.scene.add(mesh);
    }
    if (roads.deck) {
      this.track(roads.deck);
      const deck = new THREE.Mesh(roads.deck, this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })));
      deck.castShadow = true;
      deck.receiveShadow = true;
      deck.name = 'bridge-decks';
      this.roadMeshes.push(deck);
      this.scene.add(deck);
    }

    this.addWater();
    this.addHeroes();

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'labels';
    labelContainer.appendChild(this.labelRenderer.domElement);
    this.addLabels(data.landmarks.landmarks);
    this.scene.add(this.labels);
    this.buildPresets();

    this.stats = {
      buildings: built.stats, roads: roads.stats, water: data.water.length,
      labels: this.labels.children.length, buildMs: Math.round(performance.now() - started),
    };
  }

  /** Keep the shadow camera centred on what the user is looking at. */
  update(target: THREE.Vector3): void {
    const offset = new THREE.Vector3(-260, 420, -180);
    this.sun.position.copy(target).add(offset);
    this.sun.target.position.copy(target);
    this.sun.target.updateMatrixWorld();
  }

  setHeightSourceMode(on: boolean): void {
    this.heightSourceMode = on;
    for (const mesh of this.buildingMeshes) {
      const geo = mesh.geometry;
      geo.userData['colorMain'] ??= geo.getAttribute('color');
      const next = on ? geo.getAttribute('colorAlt') : (geo.userData['colorMain'] as THREE.BufferAttribute);
      geo.setAttribute('color', next);
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.map = on ? null : (mat.userData['map'] as THREE.Texture | null);
      mat.needsUpdate = true;
    }
  }

  get isHeightSourceMode(): boolean {
    return this.heightSourceMode;
  }

  toggleLabels(): boolean {
    this.labels.visible = !this.labels.visible;
    return this.labels.visible;
  }

  toggleBuildings(): boolean {
    const visible = !(this.buildingMeshes[0]?.visible ?? true);
    for (const m of this.buildingMeshes) m.visible = visible;
    return visible;
  }

  renderLabels(camera: THREE.Camera, width: number, height: number): void {
    if (!this.labels.visible) return;
    // Hide labels far from the camera to avoid clutter in overview shots.
    for (const label of this.labels.children) {
      label.visible = label.position.distanceTo(camera.position) < LABEL_MAX_DISTANCE_M;
    }
    this.labelRenderer.setSize(width, height);
    this.labelRenderer.render(this.scene, camera);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.labelRenderer.domElement.remove();
  }

  // ------------------------------------------------------------------ internals

  private track<T extends { dispose(): void }>(resource: T): T {
    this.disposables.push(resource);
    return resource;
  }

  private buildingMaterial(group: BuildingGroup, anisotropy: number): THREE.MeshStandardMaterial {
    if (group === 'roof') {
      return this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
    }
    const texture = this.track(createFacadeTexture(group as FacadeMaterial | 'shopfront', anisotropy));
    const style = group === 'shopfront' ? FACADE_STYLES.render : FACADE_STYLES[group as FacadeMaterial];
    const mat = this.track(new THREE.MeshStandardMaterial({
      map: texture, vertexColors: true, roughness: style.roughness, metalness: style.metalness,
    }));
    mat.userData['map'] = texture;
    return mat;
  }

  private setupSkyAndLight(renderer: THREE.WebGLRenderer): void {
    const sky = new Sky();
    sky.scale.setScalar(20000);
    const u = sky.material.uniforms;
    u['turbidity']!.value = 6;
    u['rayleigh']!.value = 1.4;
    u['mieCoefficient']!.value = 0.006;
    u['mieDirectionalG']!.value = 0.85;
    // Late-morning sun from the south-east; fixed daytime for Phase 1.
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(150));
    u['sunPosition']!.value.copy(sunDir);
    this.scene.add(sky);
    this.track(sky.geometry);
    this.track(sky.material);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(sky.clone());
    const env = pmrem.fromScene(envScene);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.35;
    this.track(env);
    pmrem.dispose();

    this.scene.fog = new THREE.FogExp2(0xbfcad6, 0.00028);
    const hemi = new THREE.HemisphereLight(0xc9d6e6, 0x4a443c, 0.45);
    const sun = new THREE.DirectionalLight(0xffeedd, 2.1);
    sun.name = 'sun';
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = 380;
    const cam = sun.shadow.camera;
    cam.left = -s; cam.right = s; cam.top = s; cam.bottom = -s; cam.near = 10; cam.far = 1600;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    this.scene.add(hemi, sun, sun.target);
  }

  private addWater(): void {
    const geo = new THREE.BufferGeometry();
    const pos: number[] = [];
    for (const w of this.data.water) {
      const { vertices, triangles } = triangulate(w.p);
      for (const tri of triangles) {
        for (const idx of [tri[0], tri[2], tri[1]]) {
          const v = vertices[idx!];
          if (v) pos.push(v.x, w.y, v.y);
        }
      }
    }
    if (!pos.length) return;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    // Ensure upward normals regardless of ring orientation.
    const n = geo.getAttribute('normal');
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    const mat = this.track(new THREE.MeshStandardMaterial({ color: 0x2c4654, roughness: 0.12, metalness: 0.1, side: THREE.DoubleSide }));
    const mesh = new THREE.Mesh(this.track(geo), mat);
    mesh.receiveShadow = true;
    mesh.name = 'water';
    this.scene.add(mesh);
  }

  private addHeroes(): void {
    const heroes = this.data.landmarks.heroes;
    if (heroes.tyne_bridge) this.scene.add(buildTyneBridge(heroes.tyne_bridge, this.disposables));
    if (heroes.greys_monument) this.scene.add(buildGreysMonument(heroes.greys_monument, this.disposables));
  }

  private addLabels(landmarks: readonly LandmarkRecord[]): void {
    // Curated categories only; memorial plaques and minor features are left out of the overlay.
    const keep = /^(railway=station|leisure=stadium|historic=(castle|monument|citywalls|tower)|tourism=(museum|gallery)|amenity=(theatre|townhall|university))$/;
    const shown = landmarks
      .filter((l) => keep.test(l.cat) || (l.cat === 'amenity=place_of_worship' && /cathedral/i.test(l.n)))
      .slice(0, 40);
    for (const l of shown) {
      const el = document.createElement('div');
      el.className = 'map-label';
      el.textContent = l.n;
      const label = new CSS2DObject(el);
      label.position.set(l.x, l.y + 25, l.z);
      this.labels.add(label);
    }
  }

  private buildPresets(): void {
    const heroes = this.data.landmarks.heroes;
    const at = (x: number, z: number) => new THREE.Vector3(x, this.terrain.sample(x, z), z);
    const add = (key: string, label: string, target: THREE.Vector3, offset: THREE.Vector3) =>
      this.presets.push({ key, label, target, position: target.clone().add(offset) });
    const gm = heroes.greys_monument;
    add('1', "Grey's Monument", at(gm?.x ?? 0, gm?.z ?? 0).add(new THREE.Vector3(0, 15, 0)), new THREE.Vector3(70, 55, 110));
    const named = (pattern: RegExp) => {
      let sx = 0, sz = 0, n = 0;
      for (const w of this.data.ways) {
        if (!w.n || !pattern.test(w.n)) continue;
        for (let i = 0; i + 1 < w.p.length; i += 2) { sx += w.p[i]!; sz += w.p[i + 1]!; n++; }
      }
      return n ? at(sx / n, sz / n) : null;
    };
    const grey = named(/^Grey Street$/);
    if (grey) add('2', 'Grey Street', grey.add(new THREE.Vector3(0, 8, 0)), new THREE.Vector3(-25, 35, 140));
    const northumberland = named(/^Northumberland Street$/);
    if (northumberland) add('3', 'Northumberland Street', northumberland.add(new THREE.Vector3(0, 8, 0)), new THREE.Vector3(60, 60, 160));
    const station = this.data.landmarks.landmarks.find((l) => l.cat === 'railway=station' && /Central/.test(l.n));
    if (station) add('4', station.n, at(station.x, station.z).add(new THREE.Vector3(0, 10, 0)), new THREE.Vector3(120, 90, 160));
    const tb = heroes.tyne_bridge;
    if (tb) add('5', 'Quayside & Tyne Bridge', new THREE.Vector3(tb.x, tb.deck_y, tb.z), new THREE.Vector3(-200, 60, 160));
    add('6', 'Overview', at(0, 300), new THREE.Vector3(-900, 1100, 1400));
  }
}
