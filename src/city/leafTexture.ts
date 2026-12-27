import * as THREE from 'three';
import { rng } from './buildings/facadeLayout';

/** A spray of leaves on a transparent card, drawn at load time. */
export function createLeafTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!, r = rng('leaves');
  c.translate(size / 2, size / 2);
  for (let i = 0; i < 210; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.62) * size * 0.41, l = size * (0.045 + r() * 0.04), v = Math.round(150 + (i / 210) * 80 + r() * 25);
    c.save();
    c.translate(Math.cos(a) * d, Math.sin(a) * d);
    c.rotate(a + (r() - 0.5) * 2.2);
    c.fillStyle = `rgb(${v},${v},${Math.round(v * 0.86)})`;
    c.beginPath();
    c.moveTo(-l, 0);
    c.quadraticCurveTo(-l * 0.1, -l * 0.75, l, 0);
    c.quadraticCurveTo(-l * 0.1, l * 0.75, -l, 0);
    c.fill();
    c.restore();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}
