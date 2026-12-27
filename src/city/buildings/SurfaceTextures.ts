import * as THREE from 'three';
import { rng } from './facadeLayout';
import type { WallMaterial } from './profiles';

/**
 * Procedural wall-surface textures for the building generator (no windows painted in: openings are
 * real geometry). Near-white greyscale, multiplied by per-building vertex colours. Original work,
 * drawn on a canvas at start-up; deterministic seeds keep them identical across reloads.
 *
 * Geometry UVs are in metres (u along the façade perimeter, v = height), so `repeat` = 1 / tile size.
 */
export const TILE_M: Record<WallMaterial | 'trim', number> = { stone: 3.2, brick: 1.8, render: 4, concrete: 4.8, trim: 2.4 };

const SIZE = 512;

export function createSurfaceTexture(kind: WallMaterial | 'trim', anisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const random = rng(`surface:${kind}`);
  const pxPerM = SIZE / TILE_M[kind];
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SIZE, SIZE);
  if (kind === 'stone') paintAshlar(ctx, pxPerM, random, 0.42, 0.16);
  else if (kind === 'trim') paintAshlar(ctx, pxPerM, random, 0.6, 0.07);
  else if (kind === 'brick') paintBrick(ctx, pxPerM, random);
  else if (kind === 'render') paintNoise(ctx, random, 0.06, 2600);
  else paintConcrete(ctx, pxPerM, random);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / TILE_M[kind], 1 / TILE_M[kind]);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function shade(v: number): string {
  const c = Math.max(0, Math.min(255, Math.round(255 * v)));
  return `rgb(${c},${c},${c})`;
}

/** Coursed sandstone ashlar: staggered blocks with fine joints and per-block tone variation. */
function paintAshlar(ctx: CanvasRenderingContext2D, pxPerM: number, random: () => number, courseM: number, variation: number): void {
  const course = courseM * pxPerM;
  const rows = Math.round(SIZE / course);
  const h = SIZE / rows;
  for (let r = 0; r < rows; r++) {
    let x = -random() * h * 2;
    while (x < SIZE) {
      const w = h * (1.6 + random() * 1.6);
      ctx.fillStyle = shade(1 - variation * random());
      ctx.fillRect(x, r * h, w, h);
      // Wrap blocks that cross the right edge so the tile repeats seamlessly.
      if (x + w > SIZE) ctx.fillRect(x - SIZE, r * h, w, h);
      ctx.fillStyle = shade(0.72);
      ctx.fillRect(x, r * h, 1.5, h);
      x += w;
    }
    ctx.fillStyle = shade(0.7);
    ctx.fillRect(0, r * h, SIZE, 1.5);
  }
  paintNoise(ctx, random, 0.05, 3500);
}

/** Stretcher-bond brick with mortar joints. Brick 215 x 65 mm + 10 mm joints. */
function paintBrick(ctx: CanvasRenderingContext2D, pxPerM: number, random: () => number): void {
  const rows = Math.round(SIZE / (0.075 * pxPerM));
  const h = SIZE / rows;
  const cols = Math.round(SIZE / (0.225 * pxPerM));
  const w = SIZE / cols;
  ctx.fillStyle = shade(0.86);
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let r = 0; r < rows; r++) {
    const offset = r % 2 ? w / 2 : 0;
    for (let c = -1; c <= cols; c++) {
      ctx.fillStyle = shade(0.78 + random() * 0.22);
      ctx.fillRect(c * w + offset + 1, r * h + 1, w - 2, h - 2);
    }
  }
  paintNoise(ctx, random, 0.05, 2000);
}

function paintConcrete(ctx: CanvasRenderingContext2D, pxPerM: number, random: () => number): void {
  paintNoise(ctx, random, 0.07, 4000);
  // Panel joints every 1.2 m horizontally and 2.4 m vertically.
  ctx.fillStyle = shade(0.75);
  for (let x = 0; x < SIZE; x += 1.2 * pxPerM) ctx.fillRect(x, 0, 1.5, SIZE);
  for (let y = 0; y < SIZE; y += 2.4 * pxPerM) ctx.fillRect(0, y, SIZE, 1.5);
}

function paintNoise(ctx: CanvasRenderingContext2D, random: () => number, strength: number, dots: number): void {
  for (let i = 0; i < dots; i++) {
    ctx.fillStyle = `rgba(0,0,0,${(random() * strength).toFixed(3)})`;
    const s = 1 + random() * 3;
    ctx.fillRect(random() * SIZE, random() * SIZE, s, s);
  }
}
