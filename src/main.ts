import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { config } from './app/config';
import { loadCity } from './city/CityLoader';
import { NewcastleScene } from './city/NewcastleScene';
import { GameLoop } from './core/GameLoop';
import { Logger, installGlobalErrorHandlers } from './core/Logger';
import { Renderer } from './rendering/Renderer';
import { TestScene } from './world/TestScene';

function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} element in index.html`);
  return el;
}

function showError(message: string): void {
  const el = document.getElementById('error');
  if (!el) return;
  el.textContent = `Something went wrong while running TYNE CITY.\n\n${message}\n\nCheck the browser console for details.`;
  el.hidden = false;
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = true;
}

interface ActiveScene {
  readonly scene: THREE.Scene;
  fixedUpdate(dt: number): void;
  frame(camera: THREE.Camera, target: THREE.Vector3, width: number, height: number): void;
  dispose(): void;
}

async function bootstrap(): Promise<() => void> {
  const removeErrorHandlers = installGlobalErrorHandlers(showError);
  const container = requireElement('app');
  const debugEl = requireElement('debug');
  const helpEl = requireElement('help');
  const attributionEl = requireElement('attribution');
  const loadingEl = requireElement('loading');
  const params = new URLSearchParams(window.location.search);
  const sceneName = params.get('scene') ?? 'newcastle';

  const renderer = new Renderer(container, config.render);
  const controls = new OrbitControls(renderer.camera, renderer.webgl.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;

  let active: ActiveScene;
  const keyHandlers = new Map<string, () => void>();
  let city: NewcastleScene | null = null;

  if (sceneName === 'test') {
    // Sprint 1 placeholder scene, preserved for regression checks.
    const test = new TestScene(config.testScene, config.render.shadows);
    renderer.camera.position.set(90, 70, 110);
    controls.target.set(0, 5, 0);
    active = {
      scene: test.scene,
      fixedUpdate: (dt) => test.fixedUpdate(dt),
      frame: () => undefined,
      dispose: () => test.dispose(),
    };
    helpEl.textContent = 'Sprint 1 test scene · drag to orbit, right-drag to pan, wheel to zoom';
  } else {
    loadingEl.textContent = 'Loading Newcastle map data…';
    const data = await loadCity(config.map.baseUrl, (label) => (loadingEl.textContent = `Loading ${label}…`));
    loadingEl.textContent = 'Building city geometry…';
    // Yield so the loading text paints; setTimeout (not rAF) so a background tab still builds.
    await new Promise((r) => setTimeout(r, 0));
    const loaded = new NewcastleScene(data, renderer.webgl, document.body);
    city = loaded;
    renderer.webgl.toneMappingExposure = config.map.exposure;
    renderer.camera.near = config.map.cameraNear;
    renderer.camera.far = config.map.cameraFar;
    renderer.camera.updateProjectionMatrix();
    controls.maxDistance = config.map.maxOrbitDistance;
    controls.minDistance = 3;
    attributionEl.innerHTML = data.manifest.attribution.map((a) => `<div>${a}</div>`).join('');

    const goTo = (index: number) => {
      const p = loaded.presets[index];
      if (!p) return;
      controls.target.copy(p.target);
      renderer.camera.position.copy(p.position);
      controls.update();
    };
    loaded.presets.forEach((p, i) => keyHandlers.set(p.key, () => goTo(i)));
    keyHandlers.set('h', () => loaded.setHeightSourceMode(!loaded.isHeightSourceMode));
    keyHandlers.set('l', () => loaded.toggleLabels());
    keyHandlers.set('b', () => loaded.toggleBuildings());
    keyHandlers.set('t', () => {
      // Top-down inspection view over the current target.
      renderer.camera.position.set(controls.target.x, controls.target.y + 1600, controls.target.z + 1);
      controls.update();
    });
    const presetHelp = loaded.presets.map((p) => `${p.key} ${p.label}`).join(' · ');
    helpEl.innerHTML =
      `<b>Newcastle preview</b> · drag orbit · right-drag pan · wheel zoom<br>${presetHelp}<br>` +
      'H height-source colours · L labels · B buildings · T top-down';
    goTo(0);
    const s = loaded.stats;
    Logger.info(
      `City built in ${s.buildMs} ms: ${s.buildings.volumes} building volumes ` +
        `(${s.buildings.pitchedRoofs} pitched roofs, ${s.buildings.skipped} skipped), ` +
        `${s.roads.ways} ways (${s.roads.bridges} bridges), ${s.water} water polygons, ${s.labels} labels`,
    );
    active = {
      scene: loaded.scene,
      fixedUpdate: () => undefined,
      frame: (camera, target, w, h) => {
        loaded.update(target);
        loaded.renderLabels(camera, w, h);
      },
      dispose: () => loaded.dispose(),
    };
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    keyHandlers.get(e.key.toLowerCase())?.();
  };
  window.addEventListener('keydown', onKey);

  let fpsFrames = 0;
  let fpsTime = 0;
  const loop: GameLoop = new GameLoop(config.loop, {
    fixedUpdate: (dt) => active.fixedUpdate(dt),
    render: (frameDelta) => {
      controls.update();
      renderer.render(active.scene);
      active.frame(renderer.camera, controls.target, container.clientWidth, container.clientHeight);
      fpsFrames++;
      fpsTime += frameDelta;
      if (fpsTime >= 0.5) {
        const info = renderer.webgl.info.render;
        const t = controls.target;
        const ground = city ? city.terrain.sample(t.x, t.z).toFixed(1) : '-';
        debugEl.textContent =
          `${Math.round(fpsFrames / fpsTime)} fps | ${info.calls} draw calls | ${(info.triangles / 1e6).toFixed(2)}M tris | ` +
          `target x ${t.x.toFixed(0)} z ${t.z.toFixed(0)} ground ${ground} m ODN` +
          (city?.isHeightSourceMode ? ' | colour = height source (green OSM height, blue levels, amber LiDAR, red fallback)' : '');
        fpsFrames = 0;
        fpsTime = 0;
      }
    },
  });

  const onVisibility = (): void => loop.setPaused(document.hidden);
  document.addEventListener('visibilitychange', onVisibility);

  if (import.meta.env.DEV) {
    // Development-only handle for profiling from the browser console; not present in production builds.
    (window as unknown as { __tyne?: unknown }).__tyne = { renderer, controls, scene: active.scene, city };
  }

  loop.start();
  loadingEl.hidden = true;
  Logger.info(`Scene "${sceneName}" running`);

  return () => {
    loop.stop();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('keydown', onKey);
    controls.dispose();
    active.dispose();
    renderer.dispose();
    removeErrorHandlers();
  };
}

bootstrap()
  .then((teardown) => import.meta.hot?.dispose(teardown))
  .catch((err: unknown) => {
    Logger.error('Failed to start', err);
    showError(err instanceof Error ? err.message : String(err));
  });
