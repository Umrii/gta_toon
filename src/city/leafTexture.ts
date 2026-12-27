import * as THREE from 'three';
import { rng } from './buildings/facadeLayout';

/** Alpha test used by the leaf material; the mip levels are built to keep their coverage at this value. */
export const LEAF_ALPHA_TEST = 0.42;

export interface LeafLevel { readonly data: Uint8ClampedArray<ArrayBuffer>; readonly width: number; readonly height: number }

/** Share of texels that pass the alpha test. */
export function coverage(l: LeafLevel, scale = 1): number {
  let n = 0;
  for (let i = 3; i < l.data.length; i += 4) if (l.data[i]! * scale >= LEAF_ALPHA_TEST * 255) n++;
  return n / (l.data.length / 4);
}

/**
 * Halve an image repeatedly. Colours are averaged by alpha, so no background bleeds into leaf edges, and each
 * level's alpha is scaled until as many texels pass the alpha test as at full size. Plain mipmaps lose the thin
 * parts, which makes trees go bald with distance.
 */
export function leafMips(base: LeafLevel): LeafLevel[] {
  const target = coverage(base), out = [base];
  for (let last = base; last.width > 1;) {
    const w = last.width >> 1, h = last.height >> 1, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const i = ((2 * y + dy) * last.width + 2 * x + dx) * 4, k = last.data[i + 3]! + 0.01;
        r += last.data[i]! * k; g += last.data[i + 1]! * k; b += last.data[i + 2]! * k; a += k;
      }
      data.set([r / a, g / a, b / a, a / 4], (y * w + x) * 4);
    }
    last = { data, width: w, height: h };
    out.push(last);
  }
  for (const l of out.slice(1)) {
    let lo = 0.25, hi = 6;
    for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (coverage(l, m) < target) lo = m; else hi = m; }
    for (let i = 3; i < l.data.length; i += 4) l.data[i] = l.data[i]! * hi;
  }
  return out;
}

/** A leafy twig on a transparent card, drawn at load time: side shoots off a bent stem, with real gaps between the leaves. */
export function createLeafTexture(size = 256): THREE.DataTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d', { willReadFrequently: true })!, r = rng('leaves'), S = size;
  const leaf = (x: number, y: number, a: number, l: number, v: number): void => {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = `rgb(${v},${v},${Math.round(v * 0.84)})`;
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(l * 0.15, -l * 0.46, l * 0.7, -l * 0.42, l, 0);
    c.bezierCurveTo(l * 0.7, l * 0.42, l * 0.15, l * 0.46, 0, 0);
    c.fill();
    c.strokeStyle = `rgba(${v - 45},${v - 40},${Math.round(v * 0.62)},0.8)`; // midrib
    c.lineWidth = S * 0.004;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(l * 0.9, 0); c.stroke();
    c.restore();
  };
  // Seven shoots fan out from the middle; back leaves dark, front leaves light.
  for (const layer of [0, 1, 2]) for (let k = 0; k < 7; k++) {
    const a0 = (k / 7) * Math.PI * 2 + layer * 0.31 + (r() - 0.5) * 0.35, reach = S * (0.33 + r() * 0.13) * (1 - layer * 0.12), bend = (r() - 0.5) * 0.9;
    let x = S / 2, y = S / 2;
    const n = 6;
    for (let i = 1; i <= n; i++) {
      const a = a0 + (bend * i) / n, px = x, py = y;
      x += (Math.cos(a) * reach) / n; y += (Math.sin(a) * reach) / n;
      c.strokeStyle = 'rgb(120,108,84)';
      c.lineWidth = S * 0.007 * (1.3 - i / n);
      c.beginPath(); c.moveTo(px, py); c.lineTo(x, y); c.stroke();
      const v = Math.round(128 + layer * 38 + r() * 30), l = S * (0.075 + r() * 0.045) * (1.12 - 0.35 * (i / n));
      for (const s of [-1, 1]) if (r() > 0.1) leaf(x, y, a + s * (0.6 + r() * 0.5), l, v);
      if (i === n) leaf(x, y, a, l * 1.05, v + 10);
    }
  }
  c.fillStyle = 'rgb(226,226,214)'; // solid middle, also used by the bark
  c.beginPath(); c.ellipse(S / 2, S / 2, S * 0.03, S * 0.022, 0.6, 0, Math.PI * 2); c.fill();
  const img = c.getImageData(0, 0, S, S), d = img.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]! < 8) { d[i] = d[i + 1] = 165; d[i + 2] = 140; } // leaf colour under the gaps, so edges never fringe
  const mips = leafMips({ data: d as Uint8ClampedArray<ArrayBuffer>, width: S, height: S });
  const t = new THREE.DataTexture(mips[0]!.data, S, S, THREE.RGBAFormat);
  t.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
