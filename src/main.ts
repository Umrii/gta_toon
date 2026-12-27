import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { config, type LifeLevel, type QualityName } from './app/config';
import { AssetGallery } from './city/assets/AssetGallery';
import { PROFILE_IDS, type ProfileId } from './city/buildings/profiles';
import { PedestrianManager } from './city/ambient/PedestrianManager';
import { loadCity } from './city/CityLoader';
import { NewcastleScene } from './city/NewcastleScene';
import { GameLoop } from './core/GameLoop';
import { Logger, installGlobalErrorHandlers } from './core/Logger';
import { Character } from './game/Character';
import { CollisionView } from './game/CollisionView';
import { CityMap } from './game/CityMap';
import { Hud } from './game/Hud';
import { Input } from './game/Input';
import { compass } from './game/movement';
import { BODY, Physics } from './game/Physics';
import { Player } from './game/Player';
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
  /** Before rendering: move cameras, stream, animate. */
  before(dt: number, alpha: number): void;
  /** After rendering: overlays. */
  after(fps: number): void;
  dispose(): void;
  /** Takes a key press before the shortcuts; true when handled. */
  key?(e: KeyboardEvent): boolean;
  /** Something opaque covers the scene, so it need not be drawn. */
  covered?(): boolean;
  busy?(): boolean;
  stats?(): Record<string, unknown>;
}

const QUALITY_KEY = 'tyne.quality';
function chosenQuality(param: string | null): QualityName {
  let stored: string | null = null;
  try { stored = localStorage.getItem(QUALITY_KEY); } catch { /* storage blocked */ }
  const q = param ?? stored ?? 'medium';
  return q in config.quality ? (q as QualityName) : 'medium';
}

const LIFE_KEY = 'tyne.life';
/** How busy the city is. Follows the quality setting until the player picks a level. */
function chosenLife(param: string | null, quality: QualityName): LifeLevel {
  let stored: string | null = null;
  try { stored = localStorage.getItem(LIFE_KEY); } catch { /* storage blocked */ }
  const v = param ?? stored ?? quality;
  return v in config.life.levels ? (v as LifeLevel) : quality;
}

async function bootstrap(): Promise<() => void> {
  const removeErrorHandlers = installGlobalErrorHandlers(showError);
  const container = requireElement('app'), debugEl = requireElement('debug'), helpEl = requireElement('help'), attributionEl = requireElement('attribution'), loadingEl = requireElement('loading');
  const params = new URLSearchParams(window.location.search), sceneName = params.get('scene') ?? 'newcastle';
  const qualityName = chosenQuality(params.get('quality')), quality = config.quality[qualityName];
  const renderer = new Renderer(container, { ...config.render, maxPixelRatio: quality.maxPixelRatio });
  const controls = new OrbitControls(renderer.camera, renderer.webgl.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  const camera = renderer.camera, keys = new Map<string, () => void>();
  let active: ActiveScene, dev: Record<string, unknown> = {};

  const useCamera = (near: number, far: number, fov: number): void => { Object.assign(camera, { near, far, fov }); camera.updateProjectionMatrix(); };

  if (sceneName === 'test') {
    // Sprint 1 placeholder scene, preserved for regression checks.
    const test = new TestScene(config.testScene, config.render.shadows);
    camera.position.set(90, 70, 110);
    controls.target.set(0, 5, 0);
    helpEl.textContent = 'Sprint 1 test scene · drag to orbit, right-drag to pan, wheel to zoom';
    active = { scene: test.scene, fixedUpdate: (dt) => test.fixedUpdate(dt), before: () => controls.update(), after: (fps) => { debugEl.textContent = `${fps} fps`; }, dispose: () => test.dispose() };
  } else if (sceneName === 'assets') {
    const g = new AssetGallery(renderer.webgl);
    renderer.webgl.toneMappingExposure = config.map.exposure;
    useCamera(0.1, 3000, 50);
    const list = (await (await fetch(`${config.map.assetUrl}landmarks.json`)).json()) as { models: { file: string }[] };
    await g.load(['props.glb', 'character.glb', ...list.models.map((m) => m.file), 'grainger_town_building.glb'], config.map.assetUrl);
    await g.loadLife(config.map.assetUrl).catch((err: unknown) => Logger.error('Ambient life models failed to load', err));
    const go = (i: number): void => { const p = g.presets[i]; if (p) { controls.target.copy(p.target); camera.position.copy(p.position); controls.update(); } };
    g.presets.forEach((p, i) => keys.set(p.key, () => go(i)));
    go(0);
    helpEl.innerHTML = `<b>Asset gallery</b> · ${g.presets.map((p) => `${p.key} ${p.label}`).join(' · ')}`;
    dev = { gallery: g };
    active = { scene: g.scene, fixedUpdate: () => undefined, before: () => { controls.update(); g.animate(performance.now() / 1000); g.environment.follow(controls.target); }, after: (fps) => { debugEl.textContent = `${fps} fps`; }, dispose: () => g.environment.dispose() };
  } else {
    loadingEl.textContent = 'Loading Newcastle…';
    const progress = (label: string): void => { loadingEl.textContent = `Loading ${label}…`; };
    const data = await loadCity(config.map.baseUrl, progress);
    const profile = params.get('profile');
    const override = import.meta.env.DEV && profile && (PROFILE_IDS as readonly string[]).includes(profile) ? (profile as ProfileId) : undefined;
    renderer.webgl.toneMappingExposure = config.map.exposure;
    useCamera(config.map.cameraNear, config.map.cameraFar, config.map.fov);
    controls.maxDistance = config.map.maxOrbitDistance;
    controls.minDistance = 3;
    const started = performance.now();
    const city = await NewcastleScene.create(data, renderer.webgl, document.body, {
      baseUrl: config.map.baseUrl, assetUrl: config.map.assetUrl, quality, chunkMetres: config.map.chunkMetres, ...(override ? { profileOverride: override } : {}),
    }, progress);
    progress('player');
    const [physics, character] = await Promise.all([Physics.create(), Character.load(`${config.map.assetUrl}character.glb`)]);
    const input = new Input(renderer.webgl.domElement);
    const player = new Player(city, physics, input, character, config.player, config.map.chunkMetres, [city.streamer.bridgeSoup, ...city.landmarkSoups], config.map.fov);
    city.scene.add(character.root);
    const t = data.manifest.terrain;
    const hud = new Hud(document.body, { url: data.groundUrl, x0: t.x0, z0: t.z0, width: (t.nx - 1) * t.spacing, depth: (t.nz - 1) * t.spacing }, data.ways,
      '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk · <kbd>Shift</kbd> run · <kbd>Space</kbd> jump · click, then move the mouse to look · wheel zoom<br><kbd>M</kbd> map · <kbd>P</kbd> pause · <kbd>N</kbd> people · <kbd>R</kbd> reset · <kbd>1</kbd>–<kbd>9</kbd> city views · <kbd>F</kbd> back to walking');
    attributionEl.innerHTML = data.manifest.attribution.map((a) => `<div>${a}</div>`).join('');
    let walking = true, paused = false, debug = import.meta.env.DEV;

    const setWalking = (on: boolean): void => {
      walking = on;
      input.enabled = on;
      input.release();
      controls.enabled = !on;
      hud.setWalking(on);
      helpEl.hidden = on;
      character.setVisible(on);
      if (!on && document.pointerLockElement) document.exitPointerLock();
    };
    const setPaused = (on: boolean): void => {
      paused = on;
      hud.setPaused(on);
      input.release();
      if (on && document.pointerLockElement) document.exitPointerLock();
    };
    const view = (i: number): void => {
      const p = city.presets[i];
      if (!p) return;
      setWalking(false);
      useCamera(config.map.cameraNear, config.map.cameraFar, config.map.fov);
      controls.target.copy(p.target);
      camera.position.copy(p.position);
      controls.update();
    };
    city.presets.forEach((p, i) => keys.set(p.key, () => view(i)));
    keys.set('f', () => { if (!walking) { player.spawn(controls.target.x, controls.target.z); setWalking(true); } });
    let relock = false;
    const cityMap = new CityMap(document.body, data, config.map.baseUrl, city.models, config.mapScreen, () => {
      input.release();
      input.enabled = walking;
      controls.enabled = !walking;
      // Give the mouse back to the camera if it had it.
      if (relock) try { void (renderer.webgl.domElement.requestPointerLock() as unknown as Promise<void> | undefined)?.catch(() => undefined); } catch { /* unsupported */ }
    });
    keys.set('m', () => {
      relock = input.locked;
      if (relock) document.exitPointerLock();
      input.release();
      input.enabled = controls.enabled = false;
      const p = player.position;
      cityMap.open({ x: p.x, z: p.z, yaw: player.yaw, street: city.streets.nearest(p.x, p.y, p.z), heading: compass(player.yaw) });
    });
    keys.set('p', () => { if (walking) setPaused(!paused); });
    keys.set('r', () => { if (walking) player.spawn(config.player.spawn.x, config.player.spawn.z, config.player.spawn.yaw); });
    city.life?.setLevel(chosenLife(params.get('life'), qualityName));
    keys.set('n', () => {
      if (!city.life) return;
      const names = Object.keys(config.life.levels) as LifeLevel[], next = names[(names.indexOf(city.life.level) + 1) % names.length]!;
      city.life.setLevel(next);
      hud.notice(`People and animals: ${next}`);
      try { localStorage.setItem(LIFE_KEY, next); } catch { /* storage blocked */ }
    });
    keys.set('h', () => city.setHeightSourceMode(!city.isHeightSourceMode));
    keys.set('l', () => city.toggleLabels());
    keys.set('b', () => city.toggleBuildings());
    keys.set('i', () => { debug = !debug; });
    keys.set('t', () => { setWalking(false); camera.position.set(controls.target.x, controls.target.y + 700, controls.target.z + 1); controls.update(); });
    keys.set('q', () => {
      const names = Object.keys(config.quality) as QualityName[], next = names[(names.indexOf(qualityName) + 1) % names.length]!;
      try { localStorage.setItem(QUALITY_KEY, next); } catch { /* storage blocked */ }
      const url = new URL(location.href);
      url.searchParams.set('quality', next);
      location.href = url.href;
    });
    helpEl.innerHTML = `<b>City views</b> · drag orbit · right-drag pan · wheel zoom · <b>F</b> walk from here · <b>M</b> map<br>${city.presets.map((p) => `${p.key} ${p.label}`).join(' · ')}<br>H height sources · L labels · B buildings · N people · T top-down · Q quality (${qualityName}) · I debug`;
    city.toggleLabels(); // off while walking; L brings them back
    setWalking(true);
    // Load the streets around the start before showing them.
    const focus = new THREE.Vector3();
    player.frame(camera, 0.016, 1);
    for (let i = 0; i < 400 && (i < 3 || city.streamer.busyNear(60) || !player.ready); i++) { city.update(camera.position, player.position); player.fixedUpdate(1 / 60); await new Promise((r) => setTimeout(r, 25)); }
    player.spawn(config.player.spawn.x, config.player.spawn.z, config.player.spawn.yaw);
    Logger.info(`City ready in ${Math.round(performance.now() - started)} ms at ${qualityName} quality: ${city.streamer.chunks.size} chunks, ${city.landmarks.children.length} landmarks`);

    const fits = (x: number, y: number, z: number): boolean => physics.fits(x, y, z);
    const gaze = new THREE.Vector3(), stepLife = (dt: number): void => {
      camera.getWorldDirection(gaze);
      const f = walking ? player.position : controls.target, l = Math.hypot(gaze.x, gaze.z) || 1;
      city.life?.fixedUpdate(dt, { x: f.x, z: f.z, dirX: gaze.x / l, dirZ: gaze.z / l }, walking ? 0 : camera.position.distanceTo(f), walking ? PedestrianManager.player(f.x, f.z, player.speed, { y: player.position.y, vx: player.wish[0], vz: player.wish[1] }) : null, fits);
      // Before the player moves, so their collision query meets everyone where they are now.
      physics.syncAmbientColliders(walking && city.life ? city.life.solids({ x: player.position.x, y: player.position.y, z: player.position.z, radius: BODY.radius }, dt) : []);
    };
    // A moment of life before the first frame, so nobody is seen fading in.
    for (let i = 0; i < 90; i++) stepLife(1 / 60);

    const worldStats = (): Record<string, unknown> => ({
      ...city.streamer.stats, quality: qualityName, glbAssets: city.landmarks.children.filter((c) => c.name.startsWith('landmark:')).length + (city.props ? 1 : 0), collisionChunks: physics.chunkCount, solidPeople: physics.ambientCount, life: city.life?.stats,
    });
    if (import.meta.env.DEV) {
      keys.set('v', () => { const f = walking ? player.position : controls.target; city.life?.toggleOverlay(f.x, f.z); });
      // C shows the collision the player really meets. Built on first use, so it costs nothing until then.
      keys.set('c', () => {
        if (!player.view) {
          const v = (player.view = new CollisionView([t.x0, t.z0], config.map.chunkMetres, data.water));
          if (city.streamer.bridgeSoup) v.add('fixed', city.streamer.bridgeSoup, [[0, city.streamer.bridgeSoup.index.length, 'bridge']]);
          for (const s of city.landmarkSoups) v.add('fixed', s, [[0, s.index.length, 'landmark']]);
          city.scene.add(v.group);
          physics.keepChunks(new Set(['fixed'])); // reload the rest, so they are drawn too
        }
        player.view.group.visible = !player.view.group.visible;
      });
    }
    const lifeLine = (): string => {
      const v = city.life, k = v?.drawn;
      return v && k ? `life ${v.level}: ${v.people.people} people ${v.people.dogs} dogs ${v.birds.pigeons} pigeons ${v.birds.gulls.size} gulls\n  drawn ${k.near}/${k.mid}/${k.far}, step ${v.cost.step.toFixed(2)} frame ${v.cost.frame.toFixed(2)} ms\n` : '';
    };
    dev = { city, player, physics, hud, cityMap };
    active = {
      scene: city.scene,
      fixedUpdate: (dt) => {
        if (paused || cityMap.isOpen) return;
        stepLife(dt);
        if (walking) player.fixedUpdate(dt);
      },
      before: (dt, alpha) => {
        if (walking) { if (!paused) player.frame(camera, dt, alpha); focus.copy(player.position); } else {
          controls.update();
          // From high up, shadows matter only near the middle of the view.
          focus.copy(controls.target);
        }
        city.update(camera.position, focus);
        city.life?.render(camera, paused ? 0 : alpha, config.loop.fixedStep);
        if (player.view?.group.visible) player.view.showSolids(physics.shapes());
        city.drawRiver(renderer.webgl, camera, dt);
      },
      after: (fps) => {
        city.renderLabels(camera, container.clientWidth, container.clientHeight);
        const p = walking ? player.position : controls.target, s = city.streamer.stats, info = renderer.webgl.info.render;
        hud.update({
          fps, street: city.streets.nearest(p.x, p.y, p.z), heading: compass(player.yaw), x: p.x, z: p.z, yaw: player.yaw,
          status: paused ? 'Paused' : !player.ready ? 'Loading' : player.speed > 3 ? 'Running' : player.speed > 0.2 ? 'Walking' : 'Standing',
          debug: debug ? `x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)}  ${p.y.toFixed(1)} m ODN\n${info.calls} calls  ${(info.triangles / 1e6).toFixed(2)}M tris\nchunks ${s.near} near / ${s.mid} mid / ${s.far} far${s.pending ? `, ${s.pending} loading` : ''}\n${lifeLine()}${qualityName}${city.isHeightSourceMode ? '\nheights: green OSM, blue storeys, amber LiDAR, red default' : ''}` : null,
        });
      },
      key: (e) => { if (!cityMap.isOpen) return false; cityMap.key(e); return true; },
      covered: () => cityMap.isOpen,
      busy: () => city.streamer.busy,
      stats: worldStats,
      dispose: () => { cityMap.dispose(); input.dispose(); physics.dispose(); city.dispose(); },
    };
  }

  const onKey = (e: KeyboardEvent): void => { if (e.ctrlKey || e.metaKey || e.altKey || active.key?.(e)) return; if (!e.repeat) keys.get(e.key.toLowerCase())?.(); };
  window.addEventListener('keydown', onKey);
  let frames = 0, elapsed = 0, fps = 0;
  const loop: GameLoop = new GameLoop(config.loop, {
    fixedUpdate: (dt) => active.fixedUpdate(dt),
    render: (dt, alpha) => {
      if (active.covered?.()) return;
      renderer.webgl.info.reset(); // count every pass of the frame, reflections included
      active.before(dt, alpha);
      renderer.render(active.scene);
      frames++;
      elapsed += dt;
      if (elapsed >= 0.5) { fps = Math.round(frames / elapsed); frames = elapsed = 0; }
      active.after(fps);
    },
  });
  const onVisibility = (): void => loop.setPaused(document.hidden);
  document.addEventListener('visibilitychange', onVisibility);
  if (import.meta.env.DEV) {
    // Development-only handles for the benchmark and browser tests; absent from production builds.
    Object.assign(window, { __tyne: { renderer, controls, camera, scene: active.scene, ...dev }, __tyneBusy: active.busy, __tyneStats: active.stats });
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
