import type { WayRecord } from '../city/types';

export interface HudState {
  readonly fps: number;
  readonly street: string | null;
  readonly status: string;
  readonly heading: string;
  readonly debug: string | null;
  readonly x: number;
  readonly z: number;
  /** Camera yaw; the minimap turns so up is forward. */
  readonly yaw: number;
}

const MAP_PX = 168, METRES = 260;

/** Minimal game HUD: frame rate, street, status, compass, minimap, pause and controls. */
export class Hud {
  private readonly el: Record<'fps' | 'street' | 'status' | 'debug' | 'map' | 'pause' | 'keys' | 'notice', HTMLElement>;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly chart: HTMLCanvasElement;
  private last = '';

  constructor(parent: HTMLElement, ground: { url: string; x0: number; z0: number; width: number; depth: number }, ways: readonly WayRecord[], controls: string) {
    const root = document.createElement('div');
    root.id = 'hud';
    root.innerHTML = '<div class="fps"></div><div class="debug"></div><div class="keys"></div><canvas class="map"></canvas><div class="where"><span class="street"></span><span class="status"></span></div><div class="notice"></div><div class="pause" hidden><b>Paused</b><p></p></div>';
    parent.appendChild(root);
    const q = (c: string): HTMLElement => root.querySelector(`.${c}`)!;
    this.el = { fps: q('fps'), street: q('street'), status: q('status'), debug: q('debug'), map: q('map'), pause: q('pause'), keys: q('keys'), notice: q('notice') };
    this.el.keys.innerHTML = controls;
    this.el.pause.querySelector('p')!.innerHTML = `${controls}<br>Press <kbd>P</kbd> to resume`;
    const canvas = this.el.map as HTMLCanvasElement;
    canvas.width = canvas.height = MAP_PX;
    this.ctx = canvas.getContext('2d');
    // Whole-city chart drawn once: ground cover plus streets, one pixel per 1.5 m.
    const m = 1.5, chart = (this.chart = document.createElement('canvas'));
    chart.width = Math.ceil(ground.width / m);
    chart.height = Math.ceil(ground.depth / m);
    const c = chart.getContext('2d')!, img = new Image();
    this.origin = [ground.x0, ground.z0, m];
    img.onload = () => {
      c.fillStyle = '#2c5566';
      c.fillRect(0, 0, chart.width, chart.height);
      c.filter = 'saturate(0.7) brightness(0.62)';
      c.drawImage(img, 0, 0, chart.width, chart.height);
      c.filter = 'none';
      c.lineCap = 'round';
      const major = /^(motorway|trunk|primary|secondary)/;
      for (const pass of [0, 1]) for (const w of ways) {
        if (w.kind !== 'road' || /footway|path|steps|cycleway|service/.test(w.c) || Number(major.test(w.c)) !== pass) continue;
        c.strokeStyle = pass ? '#f3d58a' : '#d7dade';
        c.lineWidth = Math.max(2, w.w / m);
        c.beginPath();
        for (let i = 0; i + 1 < w.p.length; i += 2) c.lineTo((w.p[i]! - ground.x0) / m, (w.p[i + 1]! - ground.z0) / m);
        c.stroke();
      }
    };
    img.src = ground.url;
  }

  private readonly origin: [number, number, number];

  update(s: HudState): void {
    const text = `${s.fps}|${s.street}|${s.status}|${s.heading}|${s.debug}`;
    if (text !== this.last) {
      this.last = text;
      this.el.fps.textContent = `${s.fps} fps`;
      this.el.street.textContent = s.street ?? 'Newcastle upon Tyne';
      this.el.status.textContent = `${s.status} · ${s.heading}`;
      this.el.debug.textContent = s.debug ?? '';
    }
    const c = this.ctx;
    if (!c) return;
    const h = MAP_PX / 2, k = MAP_PX / METRES, [x0, z0, m] = this.origin;
    c.save();
    c.clearRect(0, 0, MAP_PX, MAP_PX);
    c.beginPath(); c.arc(h, h, h - 2, 0, 7); c.clip();
    c.fillStyle = '#20262d'; c.fillRect(0, 0, MAP_PX, MAP_PX);
    c.translate(h, h * 1.25); c.rotate(s.yaw); c.scale(k * m, k * m);
    c.drawImage(this.chart, -(s.x - x0) / m, -(s.z - z0) / m);
    c.restore();
    c.fillStyle = '#ffffff'; c.strokeStyle = '#1b2733'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(h, h * 1.25 - 9); c.lineTo(h + 6, h * 1.25 + 7); c.lineTo(h, h * 1.25 + 3); c.lineTo(h - 6, h * 1.25 + 7); c.closePath(); c.fill(); c.stroke();
  }

  /** A short message that fades by itself. */
  notice(text: string): void {
    this.el.notice.textContent = text;
    this.el.notice.classList.add('shown');
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.el.notice.classList.remove('shown'), 1800);
  }
  private noticeTimer = 0;

  setPaused(on: boolean): void { this.el.pause.hidden = !on; }
  setWalking(on: boolean): void { this.el.map.hidden = !on; this.el.keys.hidden = !on; this.el.street.parentElement!.hidden = !on; }
  hideKeys(): void { this.el.keys.style.opacity = '0'; }
}
