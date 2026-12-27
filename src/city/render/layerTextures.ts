import * as THREE from 'three';
import { hash01, rng } from '../buildings/facadeLayout';
import { LAYER_COUNT, Layer, SIGN_ROWS, TILE_M } from './layers';

type Ctx = CanvasRenderingContext2D;
type Painter = (c: Ctx, S: number, r: () => number, px: number) => void;

const grey = (v: number, a = 1): string => { const n = Math.round(255 * Math.min(1, Math.max(0, v))); return `rgba(${n},${n},${n},${a})`; };

/** Soft tileable blotches plus fine grain. */
function mottle(c: Ctx, S: number, r: () => number, blotch: number, grain: number, count = 46): void {
  for (let i = 0; i < count; i++) {
    const x = r() * S, y = r() * S, rad = S * (0.05 + r() * 0.16), dark = r() < 0.55;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (x + ox + rad < 0 || x + ox - rad > S || y + oy + rad < 0 || y + oy - rad > S) continue;
      const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      g.addColorStop(0, dark ? `rgba(40,34,28,${blotch})` : `rgba(255,252,244,${blotch})`);
      g.addColorStop(1, 'rgba(128,128,128,0)');
      c.fillStyle = g;
      c.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  const d = c.getImageData(0, 0, S, S);
  for (let i = 0; i < d.data.length; i += 4) {
    const n = (r() - 0.5) * 255 * grain;
    d.data[i]! += n; d.data[i + 1]! += n; d.data[i + 2]! += n;
  }
  c.putImageData(d, 0, 0);
}

function blocks(c: Ctx, S: number, r: () => number, rows: number, wMin: number, wMax: number, spread: number, joint: number, jointPx: number): void {
  const h = S / rows;
  for (let j = 0; j < rows; j++) {
    const cuts: number[] = [];
    for (let x = r() * S * 0.2; x < S - S * wMin * 0.5; x += S * (wMin + r() * (wMax - wMin))) cuts.push(x);
    cuts.forEach((x, i) => {
      const end = cuts[i + 1] ?? S + cuts[0]!;
      c.fillStyle = grey(1 - spread * r());
      c.fillRect(x, j * h, end - x, h);
      if (end > S) c.fillRect(x - S, j * h, end - x, h);
    });
    c.fillStyle = grey(joint);
    for (const x of cuts) c.fillRect(x, j * h, jointPx, h);
    c.fillRect(0, j * h, S, jointPx);
    c.fillStyle = 'rgba(255,255,255,0.22)'; // lit lower arris of the joint
    c.fillRect(0, j * h + jointPx, S, 1);
  }
}

/** Glass and joinery are drawn with alpha 0 and 0.5; masonry keeps alpha 1 (see layers.ts). */
const GLASS = 0.0, PAINT = 0.5;

/** Sprites need exact alpha, so they are drawn as opaque colour and a separate alpha mask. */
function sprite(draw: (rect: (x: number, y: number, w: number, h: number, colour: string, alpha: number) => void, c: Ctx, m: Ctx, S: number, r: () => number) => void) {
  return (c: Ctx, S: number, r: () => number): void => {
    const mask = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true }) as unknown as Ctx;
    mask.fillStyle = '#fff'; mask.fillRect(0, 0, S, S);
    draw((x, y, w, h, colour, alpha) => {
      c.fillStyle = colour; c.fillRect(x * S, y * S, w * S, h * S);
      mask.fillStyle = grey(alpha); mask.fillRect(x * S, y * S, w * S, h * S);
    }, c, mask, S, r);
    const a = c.getImageData(0, 0, S, S), b = mask.getImageData(0, 0, S, S);
    for (let i = 0; i < a.data.length; i += 4) a.data[i + 3] = b.data[i]!;
    // putImageData keeps rgb under zero alpha in the raw buffer we read back below.
    (c as unknown as { __raw?: ImageData }).__raw = a;
  };
}

type Rect = (x: number, y: number, w: number, h: number, colour: string, alpha: number) => void;
const WHITE = '#e9e6dc', SHADOW = '#8f8c84';

/** Sky-to-street gradient that reads as reflective, slightly dirty glass. */
function pane(rect: Rect, x: number, y: number, w: number, h: number, shade = 1): void {
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const v = (0.3 - 0.17 * t) * shade;
    rect(x, y + (h * i) / steps, w, h / steps + 0.002, `rgb(${Math.round(150 * v)},${Math.round(190 * v)},${Math.round(225 * v)})`, GLASS);
  }
}

function sash(cols: number, rows: number): Painter {
  return sprite((rect) => {
    rect(0, 0, 1, 1, SHADOW, PAINT);
    rect(0.02, 0.012, 0.96, 0.976, WHITE, PAINT);
    for (const [y0, y1] of [[0.045, 0.49], [0.515, 0.945]] as const) {
      const x0 = 0.1, w = 0.8, h = y1 - y0;
      rect(x0 - 0.012, y0 - 0.008, w + 0.024, h + 0.016, SHADOW, PAINT);
      pane(rect, x0, y0, w, h, y0 < 0.1 ? 1.1 : 0.85);
      // A drawn blind behind the upper sash in the texture would repeat on every window, so leave panes clear.
      for (let i = 1; i < cols; i++) rect(x0 + (w * i) / cols - 0.014, y0, 0.028, h, WHITE, PAINT);
      for (let j = 1; j < rows; j++) rect(x0, y0 + (h * j) / rows - 0.009, w, 0.018, WHITE, PAINT);
    }
    rect(0.1, 0.49, 0.8, 0.028, WHITE, PAINT);
    rect(0, 0, 1, 0.012, '#5f5c55', PAINT); // shadow under the head
  });
}

const PAINTERS: Painter[] = [];
PAINTERS[Layer.Plain] = (c, S, r) => mottle(c, S, r, 0.05, 0.03, 20);
PAINTERS[Layer.Ashlar] = (c, S, r) => { blocks(c, S, r, 10, 0.17, 0.32, 0.13, 0.7, 2); mottle(c, S, r, 0.1, 0.06); };
PAINTERS[Layer.Brick] = (c, S, r) => {
  const rows = 24, cols = 8, h = S / rows, w = S / cols;
  c.fillStyle = '#c9bfb0'; c.fillRect(0, 0, S, S);
  for (let j = 0; j < rows; j++) for (let i = -1; i <= cols; i++) {
    // Same shade at both ends of the row so the tile repeats.
    const v = 0.74 + 0.3 * hash01(`b${j}:${(i + cols) % cols}`);
    c.fillStyle = `rgb(${Math.min(255, 262 * v)},${246 * v},${236 * v})`;
    c.fillRect(i * w + (j % 2 ? w / 2 : 0) + 1.2, j * h + 1.2, w - 2.4, h - 2.4);
  }
  mottle(c, S, r, 0.09, 0.09);
};
PAINTERS[Layer.Render] = (c, S, r) => mottle(c, S, r, 0.07, 0.05, 70);
PAINTERS[Layer.Concrete] = (c, S, r) => {
  mottle(c, S, r, 0.1, 0.06);
  c.fillStyle = grey(0.6); for (let x = 0; x < S; x += S / 4) c.fillRect(x, 0, 1.5, S); for (let y = 0; y < S; y += S / 2) c.fillRect(0, y, S, 1.5);
};
PAINTERS[Layer.Trim] = (c, S, r) => mottle(c, S, r, 0.08, 0.07);
PAINTERS[Layer.Slate] = (c, S, r) => {
  const rows = 9, cols = 7, h = S / rows, w = S / cols;
  for (let j = 0; j < rows; j++) for (let i = -1; i <= cols; i++) {
    const v = 0.7 + 0.3 * hash01(`s${j}:${(i + cols) % cols}`), x = i * w + (j % 2 ? w / 2 : 0);
    c.fillStyle = grey(v); c.fillRect(x, j * h, w, h);
    c.fillStyle = grey(0.36); c.fillRect(x, j * h, 1.5, h);
    const g = c.createLinearGradient(0, j * h, 0, j * h + h * 0.3); g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(x, j * h, w, h * 0.3);
  }
  mottle(c, S, r, 0.09, 0.05);
};
PAINTERS[Layer.FlatRoof] = (c, S, r) => {
  mottle(c, S, r, 0.06, 0.08, 40);
  c.fillStyle = grey(0.78); for (let i = 0; i < 5; i++) c.fillRect((S * i) / 5, 0, 1.5, S);
};
PAINTERS[Layer.Metal] = (c, S, r) => {
  for (let i = 0; i < 24; i++) { c.fillStyle = grey(i % 2 ? 0.98 : 0.8); c.fillRect((S * i) / 24, 0, S / 24 - 1, S); }
  mottle(c, S, r, 0.06, 0.03);
};
PAINTERS[Layer.Asphalt] = (c, S, r) => {
  mottle(c, S, r, 0.12, 0.24, 60);
  c.strokeStyle = 'rgba(30,30,32,0.5)'; c.lineWidth = 1.4;
  for (let k = 0; k < 5; k++) { let x = S * (0.15 + 0.7 * r()), y = S * (0.15 + 0.7 * r()); c.beginPath(); c.moveTo(x, y); for (let i = 0; i < 9; i++) { x += (r() - 0.5) * 34; y += (r() - 0.5) * 34; c.lineTo(x, y); } c.stroke(); }
};
PAINTERS[Layer.Paving] = (c, S, r) => { blocks(c, S, r, 4, 0.25, 0.38, 0.16, 0.5, 2); mottle(c, S, r, 0.1, 0.08); };
PAINTERS[Layer.Setts] = (c, S, r) => { blocks(c, S, r, 14, 0.09, 0.14, 0.3, 0.42, 2); mottle(c, S, r, 0.1, 0.08); };
PAINTERS[Layer.Kerb] = (c, S, r) => { mottle(c, S, r, 0.08, 0.14); c.fillStyle = grey(0.5); c.fillRect(0, 0, 3, S); c.fillRect(S / 2, 0, 3, S); };
PAINTERS[Layer.Path] = (c, S, r) => mottle(c, S, r, 0.14, 0.2, 60);
PAINTERS[Layer.Grass] = (c, S, r) => {
  mottle(c, S, r, 0.06, 0.16, 50);
  for (let i = 0; i < 2600; i++) { c.fillStyle = r() < 0.5 ? 'rgba(20,40,10,.25)' : 'rgba(240,255,200,.2)'; c.fillRect(r() * S, r() * S, 1.5, 3 + r() * 4); }
};
// Loose stone only. The texture is laid out by map position, so painted sleepers would ignore the direction of the track.
PAINTERS[Layer.Ballast] = (c, S, r) => {
  mottle(c, S, r, 0.1, 0.42);
  for (let i = 0; i < 1400; i++) { const v = Math.round(105 + r() * 95), d = S * (0.004 + r() * 0.007); c.fillStyle = `rgba(${v},${Math.round(v * 0.95)},${Math.round(v * 0.87)},.6)`; c.fillRect(r() * S, r() * S, d, d * (0.6 + r() * 0.6)); }
};
PAINTERS[Layer.Sash66] = sash(3, 2);
PAINTERS[Layer.Sash22] = sash(2, 1);
PAINTERS[Layer.Sash11] = sash(1, 1);
PAINTERS[Layer.Casement] = sprite((rect) => { rect(0, 0, 1, 1, '#4a4e52', PAINT); pane(rect, 0.05, 0.05, 0.58, 0.9); pane(rect, 0.68, 0.05, 0.27, 0.9, 0.85); });
PAINTERS[Layer.Curtain] = sprite((rect, _c, _m, _S, r) => {
  rect(0, 0, 1, 1, '#565c62', PAINT);
  for (let i = 0; i < 4; i++) pane(rect, i / 4 + 0.012, 0.02, 0.226, 0.96, 0.85 + 0.35 * r());
});
PAINTERS[Layer.ShopWindow] = sprite((rect, c, _m, S, r) => {
  // A dim lit interior with goods in silhouette.
  rect(0, 0, 1, 1, '#141312', GLASS);
  const g = c.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, '#5a4a34'); g.addColorStop(0.3, '#3a3126'); g.addColorStop(1, '#1b1815');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  for (let i = 0; i < 5; i++) { c.fillStyle = 'rgba(255,226,170,.75)'; c.fillRect(S * (0.08 + i * 0.2), S * 0.05, S * 0.07, S * 0.012); }
  // Back wall shelves, a display plinth and a couple of dressed figures.
  const goods = ['#8a6248', '#4f6a74', '#93845f', '#5d4a60', '#9a9384', '#6f7f5a', '#a0573f'];
  for (let k = 0; k < 3; k++) {
    const y = 0.34 + k * 0.17;
    c.fillStyle = '#6a553c'; c.fillRect(S * 0.03, S * y, S * 0.94, S * 0.012);
    for (let x = 0.05; x < 0.94;) {
      const w = 0.018 + r() * 0.05, h = 0.04 + r() * 0.085;
      if (r() > 0.22) { c.globalAlpha = 0.72; c.fillStyle = goods[Math.floor(r() * goods.length)]!; c.fillRect(S * x, S * (y - h), S * w, S * h); c.globalAlpha = 1; }
      x += w + 0.008 + r() * 0.02;
    }
  }
  c.fillStyle = '#7d705b'; c.fillRect(0, S * 0.9, S, S * 0.1);
  for (const [x, tone] of [[0.2, '#b9ab93'], [0.72, '#4d5b68']] as const) {
    c.fillStyle = tone;
    c.beginPath(); c.moveTo(S * (x - 0.05), S * 0.52); c.lineTo(S * (x + 0.05), S * 0.52); c.lineTo(S * (x + 0.035), S * 0.66); c.lineTo(S * (x + 0.055), S * 0.8); c.lineTo(S * (x - 0.055), S * 0.8); c.lineTo(S * (x - 0.035), S * 0.66); c.fill();
    c.fillRect(S * (x - 0.012), S * 0.48, S * 0.024, S * 0.05); c.beginPath(); c.ellipse(S * x, S * 0.455, S * 0.02, S * 0.03, 0, 0, 7); c.fill();
    c.fillRect(S * (x - 0.004), S * 0.8, S * 0.008, S * 0.1);
  }
  // Boxes and stock along the front of the display.
  for (let x = 0.32; x < 0.6;) { const w = 0.05 + r() * 0.05, h = 0.05 + r() * 0.12; c.fillStyle = goods[Math.floor(r() * goods.length)]!; c.fillRect(S * x, S * (0.9 - h), S * w, S * h); x += w + 0.01; }
});
PAINTERS[Layer.PanelDoor] = sprite((rect) => {
  rect(0, 0, 1, 1, '#ffffff', 1);
  pane(rect, 0.08, 0.02, 0.84, 0.13);
  rect(0.48, 0.02, 0.04, 0.13, WHITE, PAINT); rect(0, 0.15, 1, 0.02, WHITE, PAINT);
  for (const [x, y, h] of [[0.12, 0.23, 0.3], [0.56, 0.23, 0.3], [0.12, 0.6, 0.32], [0.56, 0.6, 0.32]] as const) {
    rect(x, y, 0.32, h, '#7d7d7d', 1); rect(x + 0.02, y + 0.012, 0.3, h - 0.012, '#d9d9d9', 1);
  }
  rect(0.84, 0.55, 0.05, 0.02, '#caa95a', PAINT); rect(0.42, 0.56, 0.16, 0.015, '#caa95a', PAINT);
});
PAINTERS[Layer.ShopDoor] = sprite((rect) => {
  rect(0, 0, 1, 1, '#ffffff', 1); pane(rect, 0.12, 0.02, 0.76, 0.14); pane(rect, 0.12, 0.2, 0.76, 0.6, 0.8);
  rect(0.78, 0.45, 0.04, 0.16, '#c9ccd0', PAINT);
});
PAINTERS[Layer.ChurchWindow] = sprite((rect, c, m, S) => {
  rect(0, 0, 1, 1, '#ffffff', 1);
  const arch = (k: Ctx, fill: string, inset: number): void => {
    k.fillStyle = fill; k.beginPath();
    const x0 = S * inset, x1 = S * (1 - inset), y = S * 0.36;
    k.moveTo(x0, S * (1 - inset * 0.6)); k.lineTo(x0, y); k.quadraticCurveTo(x0, S * 0.13, S / 2, S * inset * 0.5); k.quadraticCurveTo(x1, S * 0.13, x1, y);
    k.lineTo(x1, S * (1 - inset * 0.6)); k.closePath(); k.fill();
  };
  arch(c, '#33414a', 0.1); arch(m, grey(GLASS), 0.1);
  c.save(); arch(c, '#33414a', 0.1); c.clip();
  for (let i = 0; i < 60; i++) { c.fillStyle = ['#5a3336', '#334c66', '#3c5a44', '#6b5c36', '#3a4650'][i % 5]!; c.fillRect(S * hash01(`cw${i}`), S * hash01(`ch${i}`), S * 0.09, S * 0.07); }
  c.restore();
  for (const x of [0.36, 0.62]) rect(x, 0.2, 0.03, 0.74, '#d8d0be', 1);
});
PAINTERS[Layer.Shutter] = (c, S, r) => { for (let i = 0; i < 28; i++) { c.fillStyle = grey(i % 2 ? 1 : 0.72); c.fillRect(0, (S * i) / 28, S, S / 28); } mottle(c, S, r, 0.08, 0.03); };

/** A single glazing unit or cladding sheet: joint round the edge, slight fall-off inside. */
const sheet = (joint: number, line: number, top: number, bottom: number): Painter => (c, S, r) => {
  const g = c.createLinearGradient(0, 0, S * 0.25, S); g.addColorStop(0, grey(top)); g.addColorStop(1, grey(bottom));
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  mottle(c, S, r, 0.03, 0.01, 12);
  c.fillStyle = grey(line); const w = S * joint;
  c.fillRect(0, 0, S, w); c.fillRect(0, S - w, S, w); c.fillRect(0, 0, w, S); c.fillRect(S - w, 0, w, S);
};
PAINTERS[Layer.Glass] = sheet(0.022, 0.42, 1, 0.8);
PAINTERS[Layer.Panel] = sheet(0.012, 0.55, 1, 0.94);

/** One bay by one storey, matching what the nearer levels build as geometry. */
function farBay(kind: 'classic' | 'brick' | 'modern'): Painter {
  return sprite((rect, c, _m, S, r) => {
    rect(0, 0, 1, 1, '#ffffff', 1);
    if (kind === 'modern') { mottle(c, S, r, 0.05, 0.04); rect(0.05, 0.24, 0.9, 0.5, '#8b9196', PAINT); for (let i = 0; i < 2; i++) pane(rect, 0.07 + i * 0.44, 0.26, 0.42, 0.46, 1.25); return; }
    mottle(c, S, r, 0.06, 0.05);
    const w = kind === 'classic' ? 0.38 : 0.36, x = 0.5 - w / 2;
    rect(x - 0.05, 0.14, w + 0.1, 0.68, kind === 'classic' ? '#ffffff' : '#fff6e2', kind === 'classic' ? 1 : PAINT);
    rect(x, 0.18, w, 0.6, WHITE, PAINT); pane(rect, x + 0.03, 0.2, w - 0.06, 0.27); pane(rect, x + 0.03, 0.49, w - 0.06, 0.27, 0.85);
    rect(x - 0.05, 0.82, w + 0.1, 0.03, '#77726a', 1);
    if (kind === 'classic') rect(0, 0.96, 1, 0.04, '#cfcabd', 1);
  });
}
PAINTERS[Layer.FarClassic] = farBay('classic');
PAINTERS[Layer.FarBrick] = farBay('brick');
PAINTERS[Layer.FarModern] = farBay('modern');
PAINTERS[Layer.FarBlank] = (c, S, r) => mottle(c, S, r, 0.08, 0.05);
PAINTERS[Layer.Paint] = (c, S, r) => { mottle(c, S, r, 0.12, 0.12); for (let i = 0; i < 500; i++) { c.fillStyle = 'rgba(70,70,72,.4)'; c.fillRect(r() * S, r() * S, 1 + r() * 4, 1 + r() * 3); } };

/** Invented trading names; no real businesses. */
export const SIGN_NAMES = ['HADRIAN & SONS', 'KEELMAN COFFEE', 'NORTH STAR BOOKS', 'THE BRASS LAMP', 'WALLSEND TAILORS', 'PILGRIM BAKERY', 'OUSEBURN RECORDS',
  'GREYFRIAR OPTICS', 'FENHAM FLOWERS', 'TYNE & THREAD', 'THE COPPER KETTLE', 'BYKER BICYCLES', 'SILVER STREET', 'MERIDIAN TRAVEL', 'CASTLE KEYS', 'BLACK DIAMOND TEA'] as const;
PAINTERS[Layer.Signs] = sprite((rect, c, m, S) => {
  rect(0, 0, 1, 1, '#ffffff', 1);
  const h = S / SIGN_ROWS;
  SIGN_NAMES.forEach((name, i) => {
    for (const [k, fill] of [[c, '#f2e8cf'], [m, grey(PAINT)]] as const) {
      k.font = `600 ${h * 0.74}px ${i % 3 === 0 ? 'Georgia, serif' : i % 3 === 1 ? 'Arial, sans-serif' : '"Times New Roman", serif'}`;
      k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillStyle = fill;
      k.fillText(name, S / 2, (i + 0.54) * h, S * 0.9);
    }
  });
});

export function createLayerTexture(size: number, anisotropy: number): THREE.DataArrayTexture {
  const data = new Uint8Array(size * size * 4 * LAYER_COUNT);
  for (let layer = 0; layer < LAYER_COUNT; layer++) {
    const c = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true }) as unknown as Ctx;
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, size, size);
    PAINTERS[layer]?.(c, size, rng(`layer:${layer}`), size / (TILE_M[layer] ?? 1));
    const image = (c as unknown as { __raw?: ImageData }).__raw ?? c.getImageData(0, 0, size, size);
    // Canvas rows run top to bottom; texture v runs bottom to top.
    const base = layer * size * size * 4, stride = size * 4;
    for (let y = 0; y < size; y++) data.set(image.data.subarray((size - 1 - y) * stride, (size - y) * stride), base + y * stride);
  }
  const t = new THREE.DataArrayTexture(data, size, size, LAYER_COUNT);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
