import * as THREE from 'three';
import type { FacadeMaterial } from './types';

/**
 * Procedural facade textures drawn on canvas at runtime. Each texture is one
 * window bay wide and one storey tall, in light greyscale so the per-building
 * vertex colour supplies the wall tint. All artwork is original/generated.
 */
const SIZE = 128;

type Painter = (g: CanvasRenderingContext2D) => void;

function glass(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tone = 40): void {
  const grad = g.createLinearGradient(x, y, x + w * 0.4, y + h);
  grad.addColorStop(0, `rgb(${tone + 30},${tone + 38},${tone + 48})`);
  grad.addColorStop(1, `rgb(${tone},${tone + 6},${tone + 14})`);
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);
}

function noise(g: CanvasRenderingContext2D, amount: number, seed: number): void {
  const img = g.getImageData(0, 0, SIZE, SIZE);
  let s = seed;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const n = ((s >>> 24) / 255 - 0.5) * amount;
    img.data[i] = Math.max(0, Math.min(255, (img.data[i] ?? 0) + n));
    img.data[i + 1] = Math.max(0, Math.min(255, (img.data[i + 1] ?? 0) + n));
    img.data[i + 2] = Math.max(0, Math.min(255, (img.data[i + 2] ?? 0) + n));
  }
  g.putImageData(img, 0, 0);
}

const PAINTERS: Record<FacadeMaterial | 'shopfront', Painter> = {
  stone: (g) => {
    g.fillStyle = '#f2efe8';
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#d9d4ca'; // ashlar coursing
    for (let y = 8; y < SIZE; y += 16) g.fillRect(0, y, SIZE, 1);
    g.fillStyle = '#cfc9bd'; // cornice / string course
    g.fillRect(0, 0, SIZE, 7);
    glass(g, 40, 26, 48, 78, 34); // tall sash window
    g.fillStyle = '#e8e4da'; // glazing bars
    g.fillRect(63, 26, 2, 78);
    g.fillRect(40, 64, 48, 2);
    g.fillStyle = '#ddd7cb'; // sill and lintel
    g.fillRect(36, 104, 56, 5);
    g.fillRect(38, 20, 52, 6);
    noise(g, 14, 11);
  },
  brick: (g) => {
    g.fillStyle = '#ece6e2';
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#d6cdc8';
    for (let y = 0; y < SIZE; y += 6) {
      g.fillRect(0, y, SIZE, 1);
      for (let x = (y / 6) % 2 ? 0 : 8; x < SIZE; x += 16) g.fillRect(x, y, 1, 6);
    }
    glass(g, 38, 34, 52, 62, 36);
    g.fillStyle = '#f4f2ee'; // white frame
    g.fillRect(36, 32, 56, 3); g.fillRect(36, 95, 56, 3);
    g.fillRect(36, 32, 3, 66); g.fillRect(89, 32, 3, 66); g.fillRect(63, 34, 2, 62);
    noise(g, 18, 23);
  },
  render: (g) => {
    g.fillStyle = '#f3f1ec';
    g.fillRect(0, 0, SIZE, SIZE);
    glass(g, 38, 34, 52, 60, 38);
    g.fillStyle = '#fbfaf7';
    g.fillRect(36, 32, 56, 3); g.fillRect(36, 93, 56, 4); g.fillRect(63, 34, 2, 60);
    noise(g, 10, 37);
  },
  concrete: (g) => {
    g.fillStyle = '#ebe9e4';
    g.fillRect(0, 0, SIZE, SIZE);
    glass(g, 0, 40, SIZE, 56, 30); // ribbon window
    g.fillStyle = '#d0cdc6';
    for (let x = 0; x < SIZE; x += 32) g.fillRect(x, 40, 3, 56);
    g.fillRect(0, 96, SIZE, 3);
    noise(g, 16, 41);
  },
  glass: (g) => {
    glass(g, 0, 0, SIZE, SIZE, 70);
    g.fillStyle = 'rgba(255,255,255,0.10)';
    g.beginPath(); g.moveTo(0, SIZE); g.lineTo(SIZE * 0.6, 0); g.lineTo(SIZE, 0); g.lineTo(SIZE * 0.4, SIZE); g.fill();
    g.fillStyle = '#c9ced3'; // mullions and transoms
    g.fillRect(0, 0, 4, SIZE);
    g.fillRect(0, 0, SIZE, 6);
    g.fillRect(0, 100, SIZE, 3);
  },
  metal: (g) => {
    g.fillStyle = '#e6e8ea';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let x = 0; x < SIZE; x += 8) {
      g.fillStyle = x % 16 ? '#d2d6da' : '#f2f4f6';
      g.fillRect(x, 0, 4, SIZE);
    }
    g.fillStyle = '#c4c8cc';
    g.fillRect(0, 0, SIZE, 3);
  },
  wood: (g) => {
    g.fillStyle = '#ece4da';
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#d8ccbd';
    for (let y = 0; y < SIZE; y += 10) g.fillRect(0, y, SIZE, 2);
    glass(g, 42, 40, 44, 50, 40);
    noise(g, 14, 53);
  },
  shopfront: (g) => {
    g.fillStyle = '#d8d4cc';
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#3b3f46'; // fascia / sign band
    g.fillRect(0, 6, SIZE, 20);
    glass(g, 8, 32, 80, 90, 52); // display window
    g.fillStyle = 'rgba(255,240,210,0.18)'; // interior glow
    g.fillRect(10, 70, 76, 50);
    glass(g, 96, 32, 26, 96, 30); // door
    g.fillStyle = '#efece6';
    g.fillRect(6, 30, 116, 3); g.fillRect(92, 32, 4, 96);
    noise(g, 10, 67);
  },
};

export function createFacadeTexture(kind: FacadeMaterial | 'shopfront', anisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2D canvas unavailable for facade textures');
  // Painters draw top-down (canvas row 0 = ceiling). With flipY the bottom row maps to v=0, the floor line.
  PAINTERS[kind](g);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}
