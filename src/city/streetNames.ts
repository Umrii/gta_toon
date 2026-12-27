import type { WayRecord } from './types';

const CELL = 64;
/** Spelling slips in the map data, corrected for display only. */
const DISPLAY: Record<string, string> = { 'Millenium Bridge': 'Gateshead Millennium Bridge' };
export const displayName = (n: string): string => DISPLAY[n] ?? n;
const IGNORED = new Set(['steps', 'corridor']);

/** Finds the named street nearest to a point. Bridges overhead or underfoot are ignored. Walked ways count only when nothing better is close. */
export class StreetNames {
  private readonly cells = new Map<number, { readonly n: string; readonly foot: boolean; readonly deck: number | null; readonly s: readonly [number, number, number, number] }[]>();

  constructor(ways: readonly WayRecord[]) {
    for (const w of ways) {
      if (!w.n || w.kind !== 'road' || IGNORED.has(w.c)) continue;
      const deck = w.b && w.y?.length ? w.y.reduce((t, v) => t + v, 0) / w.y.length : null;
      for (let i = 0; i + 3 < w.p.length; i += 2) {
        const s = [w.p[i]!, w.p[i + 1]!, w.p[i + 2]!, w.p[i + 3]!] as const;
        for (let a = Math.floor(Math.min(s[0], s[2]) / CELL); a <= Math.floor(Math.max(s[0], s[2]) / CELL); a++) {
          for (let b = Math.floor(Math.min(s[1], s[3]) / CELL); b <= Math.floor(Math.max(s[1], s[3]) / CELL); b++) {
            const k = a * 4096 + b, list = this.cells.get(k), e = { n: displayName(w.n), foot: w.c === 'footway' || w.c === 'path' || w.c === 'cycleway', deck, s };
            if (list) list.push(e); else this.cells.set(k, [e]);
          }
        }
      }
    }
  }

  nearest(x: number, y: number, z: number, reach = 45): string | null {
    let best: string | null = null, score = reach;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cz - 1; b <= cz + 1; b++) for (const e of this.cells.get(a * 4096 + b) ?? []) {
      if (e.deck !== null && Math.abs(e.deck - y) > 6) continue;
      const [x0, z0, x1, z1] = e.s, dx = x1 - x0, dz = z1 - z0, t = Math.min(1, Math.max(0, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - x0 - dx * t, z - z0 - dz * t) + (e.foot ? 15 : 0);
      if (d < score) { score = d; best = e.n; }
    }
    return best;
  }
}
