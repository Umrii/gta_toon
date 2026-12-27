#!/usr/bin/env node
// Fixed façade test cameras: for every architectural profile, the longest flagged walls of the "before" run, seen from the street.
// Reads the tables written by facades.mjs; prints "x,h,z>x,h,z" camera specs, one per line with the building id.
import { readFileSync } from 'node:fs';
const per = Number(process.argv[2] ?? 2), root = 'public/maps/newcastle-core/';
const { walls } = JSON.parse(readFileSync('data/processed/facade-walls-before.json', 'utf8'));
const flagged = new Set(JSON.parse(readFileSync('docs/assets/stage-3-1/diagnostics/facades-before.json', 'utf8')).flagged);
const recs = new Map(JSON.parse(readFileSync(root + 'buildings.json', 'utf8')).map((r) => [r.id, r])), all = [...recs.values()];
const inside = (ring, x, z) => { let c = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if ((ring[i + 1] > z) !== (ring[j + 1] > z) && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) c = !c; return c; };
const blocked = (x, z) => all.some((r) => inside(r.p[0], x, z));
const picked = {};
for (const w of walls.filter((q) => flagged.has(q[0]) && !q[7] && !q[9] && q[3] > 9 && q[3] < 45).sort((a, b) => Math.hypot(recs.get(a[0]).p[0][0], recs.get(a[0]).p[0][1]) - Math.hypot(recs.get(b[0]).p[0][0], recs.get(b[0]).p[0][1]))) {
  const list = (picked[w[1]] ??= []);
  if (list.length >= per || list.some((q) => q.id === w[0])) continue;
  const r = recs.get(w[0]), [ring, e] = w[2].split(':').map(Number), p = r.p[ring], n = p.length / 2, a = [p[2 * e], p[2 * e + 1]], b = [p[(2 * e + 2) % (2 * n)], p[(2 * e + 3) % (2 * n)]];
  const h = (w[4] * Math.PI) / 180, nx = Math.sin(h), nz = -Math.cos(h), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, d = Math.max(14, w[3] * 0.75), tx = (b[0] - a[0]) / w[3], tz = (b[1] - a[1]) / w[3];
  const cx = mx + nx * d + tx * w[3] * 0.35, cz = mz + nz * d + tz * w[3] * 0.35;
  if ([0.2, 0.4, 0.6, 0.8, 1].some((t) => blocked(mx + (cx - mx) * t, mz + (cz - mz) * t))) continue;
  list.push({ id: w[0], spec: `${cx.toFixed(1)},1.7,${cz.toFixed(1)}>${mx.toFixed(1)},${(r.h * 0.42).toFixed(1)},${mz.toFixed(1)}` });
}
for (const [k, l] of Object.entries(picked)) for (const q of l) console.log(`${q.spec} ${k} ${q.id}`);
