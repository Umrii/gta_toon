#!/usr/bin/env node
// Visible-browser benchmark and screenshots for TYNE CITY (no dependencies).
//
// Opens a real Chrome window with a throwaway profile, drives it over the DevTools protocol, and
// measures the interval between frames the browser actually presents (requestAnimationFrame). That is
// displayed frame rate, not forced GPU completion in a hidden pane.
//
//   node tools/bench/bench.mjs --out docs/assets/x --label baseline
//   node tools/bench/bench.mjs --views 1,2,7 --seconds 4 --query "quality=high" --uncapped
//
// Needs the dev server (npm run dev): it uses the development-only window.__tyne handle.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const flag = (name) => argv.includes(`--${name}`);

const base = opt('url', 'http://localhost:5173/');
const query = opt('query', '');
const views = opt('views', '1,2,6,7,8,9').split(',').filter(Boolean);
const seconds = Number(opt('seconds', '4'));
const settle = Number(opt('settle', '1.5'));
const out = opt('out', 'docs/assets/bench');
const label = opt('label', 'bench');
const evalArg = opt('eval', ''); // extra page script, or @file; its result is stored in the report
const script = evalArg.startsWith('@') ? readFileSync(evalArg.slice(1), 'utf8') : evalArg;
const width = 1280, height = 960;

const chrome = process.env.CHROME_EXE || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
if (!chrome) throw new Error('Chrome or Edge not found; set CHROME_EXE.');

const profile = mkdtempSync(join(tmpdir(), 'tyne-bench-'));
const port = 9300 + Math.floor(Math.random() * 500);
const child = spawn(chrome, [
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--force-device-scale-factor=1', `--window-size=${width + 16},${height + 100}`, '--window-position=0,0',
  ...(flag('uncapped') ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* browser still starting */ }
    await sleep(250);
  }
  throw new Error('Browser did not start');
}

const errors = [];
let send;
try {
  const ws = new WebSocket(await connect());
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(d.error.message)) : p.resolve(d.result); return; }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.bringToFront');
  // Exact 1280x960 viewport at DPR 1, whatever the window chrome takes up.
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const started = Date.now();
  await send('Page.navigate', { url: base + (query ? `?${query}` : '') });
  let ready = false;
  for (let i = 0; i < 240 && !ready; i++) {
    await sleep(250);
    ready = await evaluate(`!!window.__tyne && !(window.__tyneBusy?.())`).catch(() => false);
  }
  if (!ready) throw new Error(`App not ready: ${await evaluate(`document.getElementById('error')?.textContent`)} ${errors.join('; ')}`);
  const loadMs = Date.now() - started;

  const environment = await evaluate(`(() => { const gl = __tyne.renderer.webgl.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info');
    return { gpu: gl.getParameter(e.UNMASKED_RENDERER_WEBGL), userAgent: navigator.userAgent, dpr: devicePixelRatio,
      canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight], visibility: document.visibilityState }; })()`);
  mkdirSync(out, { recursive: true });
  const results = [];
  for (const key of views) {
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: 'Digit' + ${JSON.stringify(key)} }))`);
    await sleep(settle * 1000);
    for (let i = 0; i < 80 && await evaluate(`!!window.__tyneBusy?.()`); i++) await sleep(250);
    const m = await evaluate(`new Promise((resolve) => {
      const t = []; const end = performance.now() + ${seconds * 1000};
      const f = (now) => { t.push(now); if (performance.now() < end) return requestAnimationFrame(f);
        const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); const sum = d.reduce((a, b) => a + b, 0);
        const q = (p) => +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1); const info = __tyne.renderer.webgl.info;
        resolve({ frames: d.length, fps: +(1000 * d.length / sum).toFixed(1), avgMs: +(sum / d.length).toFixed(1), medianMs: q(.5), p95Ms: q(.95),
          drawCalls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures,
          heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
          visibility: document.visibilityState, world: window.__tyneStats?.() ?? null }); };
      requestAnimationFrame(f); })`);
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    const file = join(out, `${label}-view-${key}.jpg`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    results.push({ view: key, ...m, screenshot: file.replaceAll('\\', '/') });
    console.log(`view ${key}: ${m.fps} fps  avg ${m.avgMs}  median ${m.medianMs}  p95 ${m.p95Ms} ms  ${m.drawCalls} calls  ${(m.triangles / 1e6).toFixed(2)}M tris  ${m.heapMB} MB  ${m.world ? JSON.stringify(m.world) : ''}`);
  }
  const extra = script ? await evaluate(script) : undefined;
  if (extra !== undefined) console.log('eval:', JSON.stringify(extra));
  const report = { label, date: new Date().toISOString(), url: base, query, uncapped: flag('uncapped'), cpu: cpus()[0]?.model, environment, loadMs, results, extra, errors };
  writeFileSync(join(out, `${label}.json`), JSON.stringify(report, null, 2));
  console.log(`load ${loadMs} ms, ${environment.gpu}, ${environment.visibility}, console errors: ${errors.length}`);
  for (const e of errors.slice(0, 5)) console.log('  ', e.split('\n')[0]);
  await send('Browser.close').catch(() => undefined);
} finally {
  child.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a lock on its temp profile */ }
}
