import type { BuildingRecord, CityData } from '../city/types';
import { displayName } from '../city/streetNames';
import type { MapScreenConfig } from '../app/config';
import { clampView, fitView, joinLines, labelSpots, scaleBar, toScreen, zoomAt, type Bounds, type MapView, type Size } from './mapView';

export interface MapMarker { readonly x: number; readonly z: number; /** Camera yaw: 0 north, positive turns left. */ readonly yaw: number; readonly street: string | null; readonly heading: string }

const LAND = '#2a3138', WATER = '#2b6279', EDGE = '#8b98a3', RAIL = '#79838d', BUILDING = '#46505b', LANDMARK = '#a88b5c';
const PARK = [52, 80, 60, 255] as const, WOOD = [40, 66, 49, 255] as const;
type RoadRank = 'major' | 'middle' | 'minor' | 'foot';
const ROAD: Record<RoadRank, { colour: string; min: number }> = {
  foot: { colour: '#7f8b95', min: 1 }, minor: { colour: '#97a2ac', min: 1 }, middle: { colour: '#ccd3d9', min: 1.4 }, major: { colour: '#f3d58a', min: 2.2 },
};
const RANKS: readonly RoadRank[] = ['foot', 'minor', 'middle', 'major'];
const rank = (c: string): RoadRank => /^(motorway|trunk|primary|secondary)/.test(c) ? 'major' : /^(footway|path|steps|cycleway|track|corridor)$/.test(c) ? 'foot' : c === 'service' ? 'minor' : 'middle';

/** Names shown first, for the modelled landmarks. */
const HEROES: Record<string, string> = {
  greys_monument: "Grey's Monument", theatre_royal: 'Theatre Royal', central_station: 'Newcastle Central Station', civic_centre: 'Civic Centre', baltic: 'BALTIC', millennium_bridge: 'Gateshead Millennium Bridge',
  glasshouse: 'The Glasshouse', tyne_bridge: 'Tyne Bridge', swing_bridge: 'Swing Bridge', high_level_bridge: 'High Level Bridge', cathedral: 'St Nicholas Cathedral', castle_keep: 'Castle Keep',
};
/** The same places under their map names, so they are not labelled twice. */
const REPEATS = new Set(['BALTIC Centre', 'The Glasshouse', 'Civic Centre', 'St Nicholas Cathedral', 'Theatre Royal', 'Newcastle']);

interface Place { readonly name: string; readonly x: number; readonly z: number; readonly tier: number }
interface Street { readonly name: string; readonly rank: RoadRank; readonly lines: readonly number[][]; readonly length: number }

/** Full-screen map of the whole playable area, drawn from the same data as the city. Opens on M. */
export class CityMap {
  isOpen = false;
  private readonly root = document.createElement('div');
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pin: HTMLElement;
  private readonly bounds: Bounds;
  private readonly roads: Record<RoadRank, Map<number, Path2D>> = { foot: new Map(), minor: new Map(), middle: new Map(), major: new Map() };
  private readonly rail = new Path2D();
  private readonly water = new Path2D();
  private buildings: Path2D | null = null;
  private readonly special = new Path2D();
  private green: HTMLCanvasElement | null = null;
  private readonly places: readonly Place[];
  private readonly streets: readonly Street[];
  private readonly widths = new Map<string, number>();
  private readonly off = new AbortController();
  private view: MapView = { x: 0, z: 0, scale: 1 };
  private marker: MapMarker = { x: 0, z: 0, yaw: 0, street: null, heading: 'N' };
  private loaded = false;
  private queued = 0;

  constructor(parent: HTMLElement, private readonly data: CityData, baseUrl: string, models: readonly { name: string; x: number; z: number; replaces: readonly string[] }[], private readonly cfg: MapScreenConfig, private readonly onClose: () => void) {
    this.buildingsUrl = `${baseUrl}${data.manifest.files.buildings}`;
    this.modelled = new Set(models.flatMap((m) => m.replaces));
    const t = data.manifest.terrain;
    this.bounds = { x0: t.x0, z0: t.z0, width: (t.nx - 1) * t.spacing, depth: (t.nz - 1) * t.spacing };
    this.root.id = 'citymap';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'City map');
    this.root.innerHTML = `<canvas></canvas><div class="pin"><i class="cone"></i><i class="pulse"></i><svg viewBox="-14 -14 28 28"><path d="M0-12 9 10 0 5-9 10Z"/></svg><span>You</span></div>
      <header><b>Newcastle upon Tyne</b><span class="at"></span></header>
      <nav><button type="button" data-do="in" aria-label="Zoom in">+</button><button type="button" data-do="out" aria-label="Zoom out">−</button><button type="button" data-do="me">Find me</button><button type="button" data-do="all">Whole city</button><button type="button" data-do="close">Close</button></nav>
      <footer><div class="bar"><i></i><span></span></div><div class="hint"><kbd>M</kbd> close · drag to move · wheel to zoom · <kbd>C</kbd> find me</div></footer>`;
    parent.appendChild(this.root);
    this.canvas = this.root.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.pin = this.root.querySelector('.pin')!;

    for (const w of data.water) this.ring(this.water, w.p);
    const named = new Map<string, { rank: RoadRank; lines: (readonly number[])[] }>();
    for (const w of data.ways) {
      const r = w.kind === 'rail' ? null : rank(w.c);
      let path = this.rail;
      if (r) { const width = Math.max(1, Math.round(w.w)); path = this.roads[r].get(width) ?? new Path2D(); this.roads[r].set(width, path); }
      for (let i = 0; i + 1 < w.p.length; i += 2) if (i) path.lineTo(w.p[i]!, w.p[i + 1]!); else path.moveTo(w.p[0]!, w.p[1]!);
      if (!r || !w.n || r === 'foot') continue;
      const n = displayName(w.n), s = named.get(n);
      if (s) { s.lines.push(w.p); if (RANKS.indexOf(r) > RANKS.indexOf(s.rank)) s.rank = r; } else named.set(n, { rank: r, lines: [w.p] });
    }
    const heroNames = new Set(Object.values(HEROES)), lengthOf = (l: readonly number[]): number => { let d = 0; for (let i = 2; i < l.length; i += 2) d += Math.hypot(l[i]! - l[i - 2]!, l[i + 1]! - l[i - 1]!); return d; };
    this.streets = [...named].filter(([n]) => !heroNames.has(n)).map(([name, s]) => { const lines = joinLines(s.lines); return { name, rank: s.rank, lines, length: lines.reduce((d, l) => d + lengthOf(l), 0) }; })
      .sort((a, b) => RANKS.indexOf(b.rank) - RANKS.indexOf(a.rank) || b.length - a.length);
    this.places = [
      ...models.filter((m) => HEROES[m.name]).map((m) => ({ name: HEROES[m.name]!, x: m.x, z: m.z, tier: 0 })),
      ...data.landmarks.landmarks.filter((l) => l.pr > 0 && l.cat !== 'amenity=place_of_worship' && !REPEATS.has(l.n)).map((l) => ({ name: l.n, x: l.x, z: l.z, tier: l.pr <= 2 ? 1 : l.pr === 3 ? 2 : 3 })),
    ].sort((a, b) => a.tier - b.tier);
    this.listen();
  }

  private readonly buildingsUrl: string;
  private readonly modelled: ReadonlySet<string>;
  private get size(): Size { return [this.root.clientWidth, this.root.clientHeight]; }

  private ring(path: Path2D, rings: readonly (readonly number[])[]): void {
    for (const r of rings) { for (let i = 0; i + 1 < r.length; i += 2) if (i) path.lineTo(r[i]!, r[i + 1]!); else path.moveTo(r[0]!, r[1]!); path.closePath(); }
  }

  /** Building outlines and green space are fetched on first opening, so they cost nothing at start-up. */
  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    void fetch(this.buildingsUrl).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const list = (await r.json()) as BuildingRecord[], path = new Path2D();
      for (const b of list) this.ring(this.modelled.has(b.id.split('@')[0]!) || this.modelled.has(b.id) ? this.special : path, b.p);
      this.buildings = path;
      this.redraw();
    }).catch((e: unknown) => { this.loaded = false; console.warn('Map buildings could not be loaded', e); });
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Math.ceil(img.width / 2); c.height = Math.ceil(img.height / 2);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, c.width, c.height);
      const px = g.getImageData(0, 0, c.width, c.height), d = px.data;
      // Keep only mapped grass and woodland; everything else is drawn from outlines.
      for (let i = 0; i < d.length; i += 4) {
        const k = d[i + 3]! > 200 && d[i + 1]! - d[i]! >= 14 ? (d[i]! < 85 ? WOOD : PARK) : null;
        if (k) d.set(k, i); else d[i + 3] = 0;
      }
      g.putImageData(px, 0, 0);
      this.green = c;
      this.redraw();
    };
    img.src = this.data.groundUrl;
  }

  open(marker: MapMarker): void {
    this.isOpen = true;
    this.marker = marker;
    this.root.hidden = false;
    document.body.classList.add('map-open');
    this.root.querySelector('.at')!.textContent = `${marker.street ? `You are near ${marker.street}` : 'You are here'}, facing ${marker.heading}`;
    this.load();
    this.view = fitView(this.bounds, this.size, this.cfg.margin);
    this.redraw();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.hidden = true;
    document.body.classList.remove('map-open');
    this.onClose();
  }

  /** Handles a key while open. */
  key(e: KeyboardEvent): void {
    const [w, h] = this.size, s = this.cfg.panStep, pan: Record<string, [number, number]> = { arrowleft: [s, 0], arrowright: [-s, 0], arrowup: [0, s], arrowdown: [0, -s] }, k = e.key.toLowerCase(), p = pan[k];
    if (p) this.pan(...p);
    else if (k === '+' || k === '=') this.zoom(w / 2, h / 2, this.cfg.buttonZoom);
    else if (k === '-') this.zoom(w / 2, h / 2, 1 / this.cfg.buttonZoom);
    else if (k === 'c') this.findMe();
    else if ((k === 'm' || k === 'escape') && !e.repeat) this.close();
  }

  private set(v: MapView): void { this.view = clampView(v, this.bounds, this.size, this.cfg.margin, this.cfg.maxScale); this.redraw(); }
  private zoom(x: number, y: number, f: number): void {
    const max = this.cfg.maxScale, least = fitView(this.bounds, this.size, this.cfg.margin).scale;
    this.set(zoomAt(this.view, this.size, x, y, Math.min(max, Math.max(least, this.view.scale * f)) / this.view.scale));
  }
  private pan(dx: number, dy: number): void { this.set({ ...this.view, x: this.view.x - dx / this.view.scale, z: this.view.z - dy / this.view.scale }); }
  private findMe(): void { this.set({ x: this.marker.x, z: this.marker.z, scale: Math.max(this.view.scale, this.cfg.findMeScale) }); }

  private listen(): void {
    const o = { signal: this.off.signal }, c = this.canvas;
    let last: [number, number] | null = null;
    c.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); }, o);
    c.addEventListener('pointermove', (e) => { if (last) { this.pan(e.clientX - last[0], e.clientY - last[1]); last = [e.clientX, e.clientY]; } }, o);
    for (const t of ['pointerup', 'pointercancel'] as const) c.addEventListener(t, () => { last = null; }, o);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(e.clientX, e.clientY, Math.exp(-Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * this.cfg.wheelZoom)); }, { ...o, passive: false });
    this.root.querySelector('nav')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button'), [w, h] = this.size;
      if (!b) return;
      b.blur(); // so Space and Enter go back to the game
      const f = this.cfg.buttonZoom, act: Record<string, () => void> = { in: () => this.zoom(w / 2, h / 2, f), out: () => this.zoom(w / 2, h / 2, 1 / f), me: () => this.findMe(), all: () => this.set(fitView(this.bounds, this.size, this.cfg.margin)), close: () => this.close() };
      act[b.dataset.do!]?.();
    }, o);
    window.addEventListener('resize', () => { if (this.isOpen) this.set(this.view); }, o);
  }

  private redraw(): void { if (this.isOpen && !this.queued) this.queued = requestAnimationFrame(() => { this.queued = 0; if (this.isOpen) this.draw(); }); }

  private draw(): void {
    const c = this.ctx, size = this.size, [w, h] = size, v = this.view, b = this.bounds, dpr = Math.min(2, window.devicePixelRatio || 1), k = v.scale;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) { this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#12161b';
    c.fillRect(0, 0, w, h);
    c.save();
    c.setTransform(dpr * k, 0, 0, dpr * k, dpr * (w / 2 - v.x * k), dpr * (h / 2 - v.z * k)); // metres from here on
    c.beginPath(); c.rect(b.x0, b.z0, b.width, b.depth); c.clip();
    c.fillStyle = LAND; c.fillRect(b.x0, b.z0, b.width, b.depth);
    if (this.green) c.drawImage(this.green, b.x0, b.z0, b.width, b.depth);
    c.fillStyle = WATER; c.fill(this.water, 'evenodd');
    if (this.buildings) { c.fillStyle = BUILDING; c.fill(this.buildings, 'evenodd'); }
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = RAIL; c.lineWidth = Math.max(2, 1.2 / k); c.setLineDash([10, 6]); c.lineCap = 'butt'; c.stroke(this.rail); c.setLineDash([]); c.lineCap = 'round';
    for (const r of RANKS) {
      if (r === 'foot' && k < this.cfg.footpathScale) continue;
      c.strokeStyle = ROAD[r].colour;
      for (const [width, path] of this.roads[r]) { c.lineWidth = Math.max(ROAD[r].min / k, width * (r === 'foot' ? 0.5 : 0.85)); c.stroke(path); }
    }
    c.fillStyle = LANDMARK; c.fill(this.special, 'evenodd');
    c.strokeStyle = EDGE; c.lineWidth = 3 / k; c.strokeRect(b.x0, b.z0, b.width, b.depth);
    c.restore();
    this.label(c, size);
    this.overlay(size);
  }

  /** Landmarks first, then streets by importance; a name that would overlap another is left out. */
  private label(c: CanvasRenderingContext2D, size: Size): void {
    const v = this.view, k = v.scale, [w, h] = size, taken: [number, number, number, number][] = [];
    const free = (x0: number, y0: number, x1: number, y1: number): boolean => {
      if (x0 < 4 || y0 < 4 || x1 > w - 4 || y1 > h - 4 || taken.some((t) => x0 < t[2] && x1 > t[0] && y0 < t[3] && y1 > t[1])) return false;
      taken.push([x0, y0, x1, y1]);
      return true;
    };
    const width = (font: string, text: string): number => { const id = font + text; let n = this.widths.get(id); if (n === undefined) { c.font = font; this.widths.set(id, (n = c.measureText(text).width)); } return n; };
    const write = (text: string, colour: string): void => { c.lineWidth = 3.5; c.strokeStyle = 'rgba(18,22,27,.85)'; c.strokeText(text, 0, 0); c.fillStyle = colour; c.fillText(text, 0, 0); };
    c.lineJoin = 'round'; c.textBaseline = 'middle';
    // Keep names clear of the marker, the title and the buttons.
    const [mx, my] = toScreen(v, size, this.marker.x, this.marker.z);
    taken.push([mx - 22, my - 22, mx + 22, my + 40]);
    for (const q of ['header', 'nav', 'footer']) { const r = this.root.querySelector(q)!.getBoundingClientRect(); taken.push([r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]); }
    c.textAlign = 'left';
    for (const p of this.places) {
      if (k < this.cfg.placeScales[p.tier]!) continue;
      const [x, y] = toScreen(v, size, p.x, p.z), font = `${p.tier ? '500 12px' : '600 13px'} system-ui, sans-serif`, n = width(font, p.name);
      if (x < 0 || y < 0 || x > w || y > h) continue;
      const right = free(x - 5, y - 8, x + 9 + n, y + 8);
      if (!right && !free(x - 9 - n, y - 8, x + 5, y + 8)) continue;
      const colour = p.tier ? '#dfe6ec' : '#ffe2a3';
      c.fillStyle = colour; c.strokeStyle = '#12161b'; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, p.tier ? 3 : 4, 0, 7); c.fill(); c.stroke();
      c.save(); c.translate(right ? x + 8 : x - 8 - n, y); c.font = font; write(p.name, colour); c.restore();
    }
    c.textAlign = 'center';
    for (const s of this.streets) {
      if (k < this.cfg.streetScales[s.rank === 'major' ? 0 : s.rank === 'middle' ? 1 : 2]) continue;
      const font = `500 ${s.rank === 'major' ? 12 : 11}px system-ui, sans-serif`, n = width(font, s.name), done: [number, number][] = [];
      for (const line of s.lines) for (const p of labelSpots(line, (n + 8) / k, 5 / k, this.cfg.labelGap / k)) {
        const [x, y] = toScreen(v, size, p.x, p.z), cos = Math.abs(Math.cos(p.angle)), sin = Math.abs(Math.sin(p.angle));
        // One name per stretch, even where a street is mapped as two carriageways.
        if (x < 0 || y < 0 || x > w || y > h || done.some((q) => Math.hypot(q[0] - x, q[1] - y) < this.cfg.labelGap * 0.6)) continue;
        const hw = (n * cos + 13 * sin) / 2, hh = (n * sin + 13 * cos) / 2;
        if (!free(x - hw, y - hh, x + hw, y + hh)) continue;
        done.push([x, y]);
        c.save(); c.translate(x, y); c.rotate(p.angle); c.font = font; write(s.name, '#ffffff'); c.restore();
      }
    }
  }

  private overlay(size: Size): void {
    const m = this.marker, [x, y] = toScreen(this.view, size, m.x, m.z), bar = scaleBar(this.view.scale, 160);
    this.pin.style.transform = `translate(${x}px, ${y}px)`;
    this.pin.style.setProperty('--turn', `${-m.yaw}rad`);
    this.root.querySelector<HTMLElement>('.bar i')!.style.width = `${bar.px}px`;
    this.root.querySelector('.bar span')!.textContent = bar.metres >= 1000 ? `${bar.metres / 1000} km` : `${bar.metres} m`;
  }

  dispose(): void { this.off.abort(); cancelAnimationFrame(this.queued); document.body.classList.remove('map-open'); this.root.remove(); }
}
