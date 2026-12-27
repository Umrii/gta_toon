import type { EdgeKind, Ground, PedestrianFile } from './AmbientTypes';

export interface NavEdge {
  readonly i: number;
  readonly a: number;
  readonly b: number;
  readonly kind: EdgeKind;
  readonly people: number;
  readonly dogs: number;
  readonly river: boolean;
  readonly length: number;
  readonly pts: readonly number[];
  /** Distance along the edge at each point. */
  readonly at: readonly number[];
  readonly x: number;
  readonly z: number;
  /** Narrowest free half-width. */
  readonly tight: number;
}

export interface PathPoint { x: number; z: number; h: number; c: number; dx: number; dz: number; deck: boolean; kind: EdgeKind }
export const pathPoint = (): PathPoint => ({ x: 0, z: 0, h: 0, c: 0, dx: 1, dz: 0, deck: false, kind: 'p' });

/** One continuous line through several edges, measured in metres from its start. */
export class WalkPath {
  private readonly p: number[] = [];
  private readonly s: number[] = [];
  private readonly k: EdgeKind[] = [];
  /** Where the path ends. */
  endEdge = -1;
  endAt = 0;
  /** Direction of travel along the last edge. */
  endForward = true;
  private startEdge = -1;
  private startAt = 0;
  private startForward = true;

  get length(): number { return this.s[this.s.length - 1] ?? 0; }

  /** Append part of an edge, walked from `t0` to `t1`. */
  add(e: NavEdge, t0: number, t1: number): void {
    const fwd = t1 >= t0, order: number[] = [];
    if (!this.s.length) { this.startEdge = e.i; this.startAt = t0; this.startForward = fwd; }
    for (let i = 0; i < e.at.length; i++) if (e.at[i]! > Math.min(t0, t1) + 1e-3 && e.at[i]! < Math.max(t0, t1) - 1e-3) order.push(i);
    if (!fwd) order.reverse();
    this.push(sampleEdge(e, t0), e.kind);
    for (const i of order) this.push(e.pts.slice(i * 4, i * 4 + 4), e.kind);
    this.push(sampleEdge(e, t1), e.kind);
    this.endEdge = e.i;
    this.endAt = t1;
    this.endForward = fwd;
  }

  /** The way back to the start from `s` metres along. */
  reversed(s: number): WalkPath {
    const r = new WalkPath(), q = this.at(s, pathPoint());
    r.push([q.x, q.z, q.h, q.c], q.kind);
    for (let i = this.s.length - 1; i >= 0; i--) if (this.s[i]! < s) r.push(this.p.slice(i * 4, i * 4 + 4), this.k[i]!);
    r.endEdge = r.startEdge = this.startEdge; r.endAt = r.startAt = this.startAt; r.endForward = r.startForward = !this.startForward;
    return r;
  }

  private push(q: readonly number[], kind: EdgeKind): void {
    const n = this.s.length, d = n ? Math.hypot(q[0]! - this.p[n * 4 - 4]!, q[1]! - this.p[n * 4 - 3]!) : 0;
    // Where ground meets deck both points are kept, because their heights mean different things.
    if (n && d < 0.02 && (kind === 'd') === (this.k[n - 1] === 'd')) return;
    this.p.push(q[0]!, q[1]!, q[2]!, q[3]!);
    this.s.push(n ? this.s[n - 1]! + d : 0);
    this.k.push(kind);
  }

  at(s: number, out: PathPoint): PathPoint {
    const n = this.s.length;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.s[m]! <= s) lo = m; else hi = m; }
    const i = Math.max(0, lo), j = Math.min(n - 1, i + 1), a = i * 4, b = j * 4, p = this.p, len = this.s[j]! - this.s[i]!, u = len > 0 ? Math.min(1, Math.max(0, (s - this.s[i]!) / len)) : 0;
    const mix = (k: number): number => p[a + k]! + (p[b + k]! - p[a + k]!) * u;
    out.kind = this.k[j]!;
    const db = out.kind === 'd', da = i === j ? db : this.k[i] === 'd';
    out.deck = db;
    out.x = mix(0); out.z = mix(1); out.c = mix(3);
    out.h = da === db ? mix(2) : p[b + 2]!;
    if (len > 0) { out.dx = (p[b]! - p[a]!) / len; out.dz = (p[b + 1]! - p[a + 1]!) / len; }
    return out;
  }

  /** Distance along the path of the point nearest (x, z), looking a little either side of `s`. */
  project(x: number, z: number, s: number): number {
    let best = s, bd = Infinity;
    for (let i = 0; i + 1 < this.s.length; i++) {
      if (this.s[i + 1]! < s - 1) continue;
      if (this.s[i]! > s + 2) break;
      const p = this.p, a = i * 4, vx = p[a + 4]! - p[a]!, vz = p[a + 5]! - p[a + 1]!, l = this.s[i + 1]! - this.s[i]!;
      const u = Math.min(1, Math.max(0, ((x - p[a]!) * vx + (z - p[a + 1]!) * vz) / (l * l))), d = Math.hypot(p[a]! + vx * u - x, p[a + 1]! + vz * u - z);
      if (d < bd) { bd = d; best = this.s[i]! + l * u; }
    }
    return best;
  }
}

/** x, z, height, half-width at a distance along an edge. */
export function sampleEdge(e: NavEdge, t: number): [number, number, number, number] {
  let i = 0;
  while (i + 2 < e.at.length && e.at[i + 1]! < t) i++;
  const l = e.at[i + 1]! - e.at[i]!, u = l > 0 ? Math.min(1, Math.max(0, (t - e.at[i]!) / l)) : 0, q = (k: number): number => e.pts[i * 4 + k]! + (e.pts[i * 4 + 4 + k]! - e.pts[i * 4 + k]!) * u;
  return [q(0), q(1), q(2), q(3)];
}

const CELL = 40;
const COST: Partial<Record<EdgeKind, number>> = { x: 1.2, m: 1.15, s: 0.85 };

/** The walking network: which edges are nearby, and the way between two places on it. */
export class PedestrianNavigation {
  readonly edges: readonly NavEdge[];
  private readonly links: number[][];
  /** Connected part each node belongs to. */
  readonly part: Int32Array;
  private readonly cells = new Map<string, NavEdge[]>();
  private readonly nodes: readonly number[];
  private readonly cost: Float64Array;
  private readonly via: Int32Array;
  private readonly seen: Int32Array;
  private stamp = 0;

  constructor(readonly file: PedestrianFile, readonly ground: Ground) {
    this.nodes = file.nodes;
    const count = file.nodes.length / 2;
    this.edges = file.edges.map((e, i): NavEdge => {
      const at = [0];
      let tight = Infinity;
      for (let k = 0; k * 4 < e.p.length; k++) {
        tight = Math.min(tight, e.p[k * 4 + 3]!);
        if (k) at.push(at[k - 1]! + Math.hypot(e.p[k * 4]! - e.p[k * 4 - 4]!, e.p[k * 4 + 1]! - e.p[k * 4 - 3]!));
      }
      const length = at[at.length - 1]!, m = Math.floor(at.length / 2);
      return { i, a: e.a, b: e.b, kind: e.k, people: e.w, dogs: e.g, river: !!e.v, length, pts: e.p, at, x: (e.p[0]! + e.p[m * 4]! + e.p[e.p.length - 4]!) / 3, z: (e.p[1]! + e.p[m * 4 + 1]! + e.p[e.p.length - 3]!) / 3, tight };
    });
    this.links = Array.from({ length: count }, () => []);
    for (const e of this.edges) { this.links[e.a]!.push(e.i); if (e.b !== e.a) this.links[e.b]!.push(e.i); }
    this.part = new Int32Array(count).fill(-1);
    for (let n = 0, p = 0; n < count; n++) {
      if (this.part[n] !== -1) continue;
      const todo = [n];
      this.part[n] = p;
      while (todo.length) { const q = todo.pop()!; for (const l of this.links[q]!) for (const o of [this.edges[l]!.a, this.edges[l]!.b]) if (this.part[o] === -1) { this.part[o] = p; todo.push(o); } }
      p++;
    }
    for (const e of this.edges) {
      const keys = new Set<string>();
      for (let k = 0; k < e.pts.length; k += 4) keys.add(`${Math.floor(e.pts[k]! / CELL)}_${Math.floor(e.pts[k + 1]! / CELL)}`);
      for (const k of keys) { const c = this.cells.get(k); if (c) c.push(e); else this.cells.set(k, [e]); }
    }
    this.cost = new Float64Array(count);
    this.via = new Int32Array(count);
    this.seen = new Int32Array(count);
  }

  /** Edges passing within about `r` metres. */
  near(x: number, z: number, r: number): NavEdge[] {
    const out = new Set<NavEdge>();
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) for (const e of this.cells.get(`${i}_${j}`) ?? []) out.add(e);
    return [...out];
  }

  /**
   * Shortest walk between two places given as edge and metres along it; null when they are not connected.
   * `forward` is the way the walker already faces along the first edge: turning straight back is discouraged.
   */
  route(from: number, t0: number, to: number, t1: number, forward?: boolean, limit = 6000): WalkPath | null {
    const e0 = this.edges[from]!, e1 = this.edges[to]!, path = new WalkPath();
    if (this.part[e0.a] !== this.part[e1.a]) return null;
    if (from === to && (forward === undefined || t1 >= t0 === forward || Math.abs(t1 - t0) < 6)) { path.add(e0, t0, t1); return path; }
    const stamp = ++this.stamp, [gx, gz] = sampleEdge(e1, t1), heap: [number, number][] = [];
    const guess = (n: number): number => Math.hypot(this.nodes[n * 2]! - gx, this.nodes[n * 2 + 1]! - gz) * 0.85;
    const push = (f: number, n: number): void => { let i = heap.push([f, n]) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p]![0] <= heap[i]![0]) break; [heap[p], heap[i]] = [heap[i]!, heap[p]!]; i = p; } };
    const pop = (): [number, number] => {
      const top = heap[0]!, last = heap.pop()!;
      if (heap.length) { heap[0] = last; for (let i = 0; ;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++; if (heap[i]![0] <= heap[c]![0]) break; [heap[c], heap[i]] = [heap[i]!, heap[c]!]; i = c; } }
      return top;
    };
    const reach = (n: number, cost: number, via: number): void => { if (this.seen[n] === stamp && this.cost[n]! <= cost) return; this.seen[n] = stamp; this.cost[n] = cost; this.via[n] = via; push(cost + guess(n), n); };
    const back = forward === undefined ? 0 : 45;
    reach(e0.a, t0 + (forward ? back : 0), -1);
    reach(e0.b, e0.length - t0 + (forward === false ? back : 0), -1);
    let best = Infinity, end = -1;
    for (let k = 0; heap.length && k < limit; k++) {
      const [f, n] = pop(), g = this.cost[n]!;
      if (f >= best) break;
      if (n === e1.a && g + t1 < best) { best = g + t1; end = n; }
      if (n === e1.b && g + e1.length - t1 < best) { best = g + e1.length - t1; end = n; }
      for (const l of this.links[n]!) { const e = this.edges[l]!; reach(e.a === n ? e.b : e.a, g + e.length * (COST[e.kind] ?? 1) * (e.tight < 0.4 ? 1.35 : 1), l); }
    }
    if (end < 0) return null;
    const legs: [NavEdge, boolean][] = [];
    let n = end;
    while (this.via[n]! >= 0) { const e = this.edges[this.via[n]!]!, fwd = e.b === n; legs.push([e, fwd]); n = fwd ? e.a : e.b; }
    path.add(e0, t0, n === e0.a && !(e0.a === e0.b && t0 > e0.length / 2) ? 0 : e0.length);
    for (const [e, fwd] of legs.reverse()) path.add(e, fwd ? 0 : e.length, fwd ? e.length : 0);
    path.add(e1, end === e1.a && !(e1.a === e1.b && t1 > e1.length / 2) ? 0 : e1.length, t1);
    return path;
  }
}
