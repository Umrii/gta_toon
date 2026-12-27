/** Pure maths behind the full-screen map: the view transform and where street names fit. North is up. */

export interface Bounds { readonly x0: number; readonly z0: number; readonly width: number; readonly depth: number }
/** Screen point = (world - centre) * scale + half the screen. */
export interface MapView { readonly x: number; readonly z: number; readonly scale: number }
export type Size = readonly [number, number];

/** The whole area, centred. */
export function fitView(b: Bounds, [w, h]: Size, margin: number): MapView {
  return { x: b.x0 + b.width / 2, z: b.z0 + b.depth / 2, scale: Math.max(0.01, Math.min((w - 2 * margin) / b.width, (h - 2 * margin) / b.depth)) };
}

export const toScreen = (v: MapView, [w, h]: Size, x: number, z: number): [number, number] => [(x - v.x) * v.scale + w / 2, (z - v.z) * v.scale + h / 2];
export const toWorld = (v: MapView, [w, h]: Size, sx: number, sy: number): [number, number] => [(sx - w / 2) / v.scale + v.x, (sy - h / 2) / v.scale + v.z];

/** Keep the zoom between the whole city and `max`, and the centre inside the area. */
export function clampView(v: MapView, b: Bounds, size: Size, margin: number, max: number): MapView {
  const fit = fitView(b, size, margin), scale = Math.min(Math.max(max, fit.scale), Math.max(fit.scale, v.scale));
  const axis = (c: number, lo: number, length: number, screen: number, m: number): number => {
    const half = (screen / 2 - m) / scale;
    return length <= 2 * half ? lo + length / 2 : Math.min(lo + length - half, Math.max(lo + half, c));
  };
  return { x: axis(v.x, b.x0, b.width, size[0], margin), z: axis(v.z, b.z0, b.depth, size[1], margin), scale };
}

/** Zoom by a factor, keeping the world point under the pointer still. */
export function zoomAt(v: MapView, size: Size, sx: number, sy: number, factor: number): MapView {
  const [wx, wz] = toWorld(v, size, sx, sy), scale = v.scale * factor;
  return { x: wx - (sx - size[0] / 2) / scale, z: wz - (sy - size[1] / 2) / scale, scale };
}

/** Join flat [x, z, ...] lines that share an end, so one street split into many ways gets one long label path. */
export function joinLines(lines: readonly (readonly number[])[]): number[][] {
  const rest = lines.filter((l) => l.length >= 4).map((l) => [...l]), out: number[][] = [];
  const flip = (l: number[]): number[] => { const r: number[] = []; for (let i = l.length - 2; i >= 0; i -= 2) r.push(l[i]!, l[i + 1]!); return r; };
  const same = (a: number[], i: number, b: number[], j: number): boolean => Math.abs(a[i]! - b[j]!) < 0.2 && Math.abs(a[i + 1]! - b[j + 1]!) < 0.2;
  while (rest.length) {
    let line = rest.pop()!;
    for (let grown = true; grown;) {
      grown = false;
      for (let i = 0; i < rest.length; i++) {
        const r = rest[i]!, e = line.length - 2, f = r.length - 2;
        const next = same(line, e, r, 0) ? [...line, ...r.slice(2)] : same(line, e, r, f) ? [...line, ...flip(r).slice(2)]
          : same(line, 0, r, f) ? [...r, ...line.slice(2)] : same(line, 0, r, 0) ? [...flip(r), ...line.slice(2)] : null;
        if (next) { line = next; rest.splice(i, 1); grown = true; break; }
      }
    }
    out.push(line);
  }
  return out;
}

export interface LabelSpot { readonly x: number; readonly z: number; /** Never upside down. */ readonly angle: number }

/** Places along a line where `length` metres are straight to within `bend` metres, at least `gap` metres apart. */
export function labelSpots(line: readonly number[], length: number, bend: number, gap: number): LabelSpot[] {
  const at: number[] = [0];
  for (let i = 2; i < line.length; i += 2) at.push(at[at.length - 1]! + Math.hypot(line[i]! - line[i - 2]!, line[i + 1]! - line[i - 1]!));
  const total = at[at.length - 1]!;
  if (total < length) return [];
  const point = (d: number): [number, number] => {
    let i = 1;
    while (i < at.length - 1 && at[i]! < d) i++;
    const t = (d - at[i - 1]!) / (at[i]! - at[i - 1]! || 1), a = 2 * i - 2;
    return [line[a]! + (line[a + 2]! - line[a]!) * t, line[a + 1]! + (line[a + 3]! - line[a + 1]!) * t];
  };
  const spots: LabelSpot[] = [], n = Math.max(1, Math.floor(total / gap)), step = total / n;
  for (let k = 0; k < n; k++) {
    // Try the middle of each stretch first, then either side of it.
    for (const shift of [0, -0.2, 0.2, -0.38, 0.38]) {
      const c = (k + 0.5 + shift) * step, d0 = c - length / 2;
      if (d0 < 0 || c + length / 2 > total) continue;
      const a = point(d0), b = point(d0 + length), dx = b[0] - a[0], dz = b[1] - a[1], chord = Math.hypot(dx, dz);
      if (chord < length * 0.9) continue;
      if ([0.2, 0.35, 0.5, 0.65, 0.8].some((t) => { const p = point(d0 + length * t); return Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / chord > bend; })) continue;
      let angle = Math.atan2(dz, dx);
      if (angle > Math.PI / 2) angle -= Math.PI; else if (angle <= -Math.PI / 2) angle += Math.PI;
      spots.push({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, angle });
      break;
    }
  }
  return spots;
}

/** Round distance whose bar is at most `maxPx` wide. */
export function scaleBar(scale: number, maxPx: number): { metres: number; px: number } {
  const most = maxPx / scale, base = 10 ** Math.floor(Math.log10(most)), metres = [5, 2, 1].map((k) => k * base).find((m) => m <= most)!;
  return { metres, px: metres * scale };
}
