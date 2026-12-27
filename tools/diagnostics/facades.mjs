#!/usr/bin/env node
// Façade diagnostic: lays out every building volume with the real generator and explains every wall.
//
//   node tools/diagnostics/facades.mjs --label after [--src data/processed/old-src/city]
//
// Writes docs/assets/stage-3-1/diagnostics/facades-<label>.json (totals and the flagged walls) and a heat map (svg).
// The full per-wall table goes to data/processed/ (ignored by git) because it is large.
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const label = process.argv[process.argv.indexOf('--label') + 1] ?? 'run', root = 'public/maps/newcastle-core/', out = 'docs/assets/stage-3-1/diagnostics/';
const json = (f) => JSON.parse(readFileSync(root + f, 'utf8'));
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const src = process.argv.includes('--src') ? process.argv[process.argv.indexOf('--src') + 1] : 'src/city'; // another copy of the generator, for before/after runs
const load = (f) => vite.ssrLoadModule(`/${src}/${f}`);
const { ProceduralBuildingGenerator } = await load('buildings/ProceduralBuildingGenerator.ts');
const { NeighbourIndex } = await load('buildings/neighbours.ts');
const { PROFILES } = await load('buildings/profiles.ts');
const { Heightfield } = await load('Heightfield.ts');

const manifest = json('manifest.json'), records = json('buildings.json'), models = JSON.parse(readFileSync('public/assets/blender/landmarks.json', 'utf8')).models;
const raw = readFileSync(root + 'terrain.bin'), field = new Heightfield(manifest.terrain, new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)));
const hidden = new Set(models.flatMap((m) => m.replaces)), neighbours = new NeighbourIndex(records), byId = new Map(records.map((r) => [r.id, r]));

const passages = json('decks.json').passages ?? {};
const collect = (level) => {
  const edges = new Map(), g = new ProceduralBuildingGenerator(level, {
    groundAt: (x, z) => field.sample(x, z) + 0.12, neighbours, passages,
    onEdge: (e) => { const l = edges.get(e.id); if (l) l.push(e); else edges.set(e.id, [e]); },
  });
  let failed = 0;
  for (const r of records) if (!hidden.has(r.id.split('@')[0])) try { g.add(r); } catch (err) { failed++; console.error(r.id, err.message); }
  return { edges, failed, simple: g.buildings.filter((b) => b.reason === 'simple structure').length };
};
const near = collect('near'), mid = collect('mid');

const PUNCHED = new Set(['window', 'ribbon']), SPECIAL = new Set(['religious']);
const walls = [], flags = [], issues = {}, reasons = {}, buildings = {};
const count = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
/** Highest neighbour (m ODN) right in front of a point on the wall. */
const inFront = (e, u) => { const [x, z] = e.frame.xz(u, 0.35), n = neighbours.at(x, z, e.id); return n && n.bottom < e.bottom + 2.5 ? n.top : -Infinity; };

for (const [id, edges] of near.edges) {
  const r = byId.get(id), p = PROFILES[edges[0].profile], bad = new Set();
  let open = 0, openings = 0, openLength = 0;
  // Straight runs: neighbouring edges of one ring that turn by less than 12 degrees read as one wall.
  const runs = [];
  for (const e of edges) {
    const last = runs.at(-1)?.at(-1), turn = last && last.ring === e.ring ? Math.acos(Math.min(1, last.frame.tx * e.frame.tx + last.frame.tz * e.frame.tz)) * 57.3 : 180;
    if (turn < 12) runs.at(-1).push(e); else runs.push([e]);
  }
  for (const run of runs) {
    const clear = run.filter((e) => !e.party && !e.rear && e.zones.corniceBottom - field.sample(...e.frame.xz(e.frame.length / 2, 1.5)) >= 2.4), length = clear.reduce((t, e) => t + e.frame.length, 0), n = clear.reduce((t, e) => t + e.layout.openings.length, 0);
    const free = clear.reduce((t, e) => { let k = 0; for (let i = 0; i < 10; i++) if (inFront(e, e.frame.length * (i + 0.5) / 10) < (e.layout.units[0]?.floors.at(-1)?.y0 ?? 0) + 0.5) k++; return t + (e.frame.length * k) / 10; }, 0);
    if (length >= 3.5 && free >= 3.5 && !n && !SPECIAL.has(p.id) && clear[0].zones.corniceBottom - clear[0].bottom > 2.9) { bad.add('blank_run'); flags.push({ id, issue: 'blank_run', length: +length.toFixed(1), at: clear[0].frame.xz(0).map(Math.round) }); }
  }
  const levels = new Map(); // upper floor lines across the building
  for (const e of edges) {
    const L = e.frame.length, o = e.layout.openings, free = !e.party;
    const heading = Math.round((Math.atan2(e.frame.nx, -e.frame.nz) * 180 / Math.PI + 360) % 360);
    const bands = e.layout.units[0]?.floors.length ?? 0, expected = free ? Math.floor(L / p.bayWidth) * bands : 0;
    if (free && !e.rear) { open++; openLength += L; }
    openings += o.length;
    let reason = null;
    if (!o.length) {
      reason = e.layout.note === 'below_street' ? 'below_street' : e.party ? 'party_wall' : e.layout.note === 'neighbour_blocked' || e.blockedTop > e.zones.corniceBottom - 3 ? 'neighbour_blocked' : L < p.windowWidth + 0.9 ? 'too_short' : e.rear ? 'rear_or_courtyard' : p.id === 'industrial' ? 'industrial_blank' : SPECIAL.has(p.id) ? 'special_purpose'
        : !bands ? 'invalid_floor_band' : e.zones.corniceBottom - e.bottom < 2.9 ? 'no_suitable_opening' : e.layout.note ?? 'generator_failure';
      count(reasons, reason);
    }
    const hits = {};
    const flag = (issue, q) => { count(hits, issue); bad.add(issue); if ((issues[issue] ?? 0) + hits[issue] <= 40) flags.push({ id, edge: `${e.ring}:${e.edge}`, issue, at: e.frame.xz((q.u0 + q.u1) / 2).map((v) => +v.toFixed(1)), kind: q.kind, w: +(q.u1 - q.u0).toFixed(2), h: +(q.y1 - q.y0).toFixed(2) }); };
    for (const q of o) {
      const w = q.u1 - q.u0, h = q.y1 - q.y0;
      if (q.u0 < -0.01 || q.u1 > L + 0.01 || q.y0 < e.bottom - 1 || q.y1 > e.zones.corniceBottom + 0.01) flag('outside_wall', q);
      if (w <= 0.05 || h <= 0.05) flag('degenerate', q);
      if (q.kind === 'window') {
        if (w < 0.5) flag('too_narrow', q);
        if (w / h > 2.2 || h / w > 4.3) flag('stretched', q);
        if (h < 0.75) flag('squashed', q);
        if ((q.u0 < 0.18 || L - q.u1 < 0.18) && L > 3) flag('at_corner', q);
      }
      if (PUNCHED.has(q.kind)) for (const u of [q.u0 + 0.1, (q.u0 + q.u1) / 2, q.u1 - 0.1]) if (inFront(e, u) > q.y0 + 0.5) { flag('behind_neighbour', q); break; }
    }
    for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) if (Math.min(o[i].u1, o[j].u1) - Math.max(o[i].u0, o[j].u0) > 0.02 && Math.min(o[i].y1, o[j].y1) - Math.max(o[i].y0, o[j].y0) > 0.02) flag('overlap', o[i]);
    if (free && !e.rear) for (const u of e.layout.units) for (const b of u.floors.slice(1)) if (b.index === 1) levels.set(b.y0.toFixed(1), (levels.get(b.y0.toFixed(1)) ?? 0) + u.u1 - u.u0);
    // A frontage without a row of windows that its neighbours on the same wall have.
    if (free && !e.rear && p.id !== 'industrial') {
      const rows = [...new Set(o.filter((q) => q.floor > 0).map((q) => q.y0.toFixed(1)))].map(Number);
      for (const u of e.layout.units) if (u.u1 - u.u0 > p.bayWidth * 1.2) for (const y of rows) {
        if (o.some((q) => q.unit === u.index && Math.abs(q.y0 - y) < 1.6) || inFront(e, (u.u0 + u.u1) / 2) > y - 0.6
          // Up a steep street a frontage starts a storey higher; that row then falls inside its normal ground floor.
          || (u.floors[1] && y < u.floors[1].y0 && u.floors[1].y0 - u.floors[0].y0 < p.groundFloorHeight + 2.7) || field.sample(...e.frame.xz((u.u0 + u.u1) / 2, 1.5)) > y - 0.6) continue;
        flag('missing_row', { ...u, y0: y, y1: y + 1, kind: 'unit' }); break;
      }
    }
    // Wide gaps: more than 1.9 bays of open wall between neighbouring windows of one storey.
    if (free && !e.rear && p.id !== 'industrial') for (let fl = 1; fl < bands; fl++) {
      const row = o.filter((q) => q.floor === fl).sort((a, b) => a.u0 - b.u0);
      for (let i = 0; i + 1 < row.length; i++) if (row[i + 1].u0 - row[i].u1 > p.bayWidth * 1.9 && inFront(e, (row[i + 1].u0 + row[i].u1) / 2) < row[i].y0
        // Storeys are numbered from each frontage's own street level, so look for any window at this height.
        && !o.some((q) => q.u0 > row[i].u1 && q.u1 < row[i + 1].u0 && Math.abs(q.y0 - row[i].y0) < 1.6)) { flag('wide_gap', row[i]); break; }
    }
    for (const [k, v] of Object.entries(hits)) count(issues, k, v);
    walls.push([id, p.id, `${e.ring}:${e.edge}`, +L.toFixed(2), heading, bands, e.layout.units[0]?.floors.map((b) => +(b.y1 - b.y0).toFixed(2)) ?? [], e.party ? 1 : 0, e.blockedTop > -1e9 ? +e.blockedTop.toFixed(1) : null, e.rear ? 1 : 0, expected, o.length, o.map((q) => [q.kind[0], +q.u0.toFixed(2), +q.u1.toFixed(2), +q.y0.toFixed(2), +q.y1.toFixed(2)]), reason]);
  }
  // Rows of windows that step between units of one block, houses on a hill excepted.
  const ys = [...levels.keys()].map(Number).sort((a, b) => a - b);
  if (p.id !== 'tyneside_terrace' && ys.length > 1 && ys.at(-1) - ys[0] > 0.25 && ys.at(-1) - ys[0] < 2.2) bad.add('uneven_storeys');
  const eligible = open > 0 && edges.some((e) => !e.party && e.layout.note !== 'below_street') && openLength >= 3.5 && edges[0].zones.corniceBottom - edges[0].bottom > 2.9;
  if (eligible && !openings) bad.add('no_openings');
  // Near and mid must share one layout.
  const m = mid.edges.get(id) ?? [];
  if (JSON.stringify(m.map((e) => e.layout.openings)) !== JSON.stringify(edges.map((e) => e.layout.openings))) bad.add('lod_mismatch');
  buildings[id] = { eligible, bad: [...bad], x: r.p[0][0], z: r.p[0][1], openings };
}
const list = Object.entries(buildings), eligible = list.filter(([, b]) => b.eligible), flagged = eligible.filter(([, b]) => b.bad.length), byIssue = {}, byProfile = {};
for (const [id, b] of eligible) { const p = near.edges.get(id)[0].profile, q = (byProfile[p] ??= { eligible: 0, flagged: 0 }); q.eligible++; if (b.bad.length) q.flagged++; for (const k of b.bad) count(byIssue, k); }
const report = {
  label, volumes: records.length, replacedByModels: records.filter((r) => hidden.has(r.id.split('@')[0])).length, simpleStructures: near.simple, generatorFailures: near.failed, laidOut: list.length,
  walls: walls.length, openings: walls.reduce((t, w) => t + w[11], 0), wallsWithoutOpenings: reasons, eligibleBuildings: eligible.length, flaggedBuildings: flagged.length, buildingsByIssue: byIssue, openingsByIssue: issues, byProfile, examples: flags.slice(0, 400), flagged: flagged.map(([id]) => id),
};
writeFileSync(`${out}facades-${label}.json`, JSON.stringify(report, null, 1));
writeFileSync(`data/processed/facade-walls-${label}.json`, JSON.stringify({ columns: ['id', 'profile', 'ring:edge', 'length', 'heading', 'storeys', 'floorHeights', 'party', 'blockedTop', 'rear', 'expected', 'generated', 'openings[kind,u0,u1,y0,y1]', 'reason'], walls }));
// Heat map: flagged share of eligible buildings per 128 m cell, single hue.
const t = manifest.terrain, S = 128, W = (t.nx - 1) * t.spacing, H = (t.nz - 1) * t.spacing, cell = {};
for (const [, b] of eligible) { const k = `${Math.floor((b.x - t.x0) / S)}_${Math.floor((b.z - t.z0) / S)}`, c = (cell[k] ??= [0, 0]); c[0]++; if (b.bad.length) c[1]++; }
const ramp = ['#e8eef4', '#c3d5e6', '#93b7d6', '#5b93c1', '#2f6ea5', '#174a78'], pick = (v) => ramp[v === 0 ? 0 : Math.min(5, 1 + Math.floor(v * 5))];
const svg = Object.entries(cell).map(([k, [n, f]]) => { const [i, j] = k.split('_').map(Number); return `<rect x="${i * S}" y="${j * S}" width="${S - 6}" height="${S - 6}" fill="${pick(f / n)}"><title>${f} of ${n} flagged</title></rect>`; }).join('');
writeFileSync(`${out}facades-${label}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -170 ${W + 40} ${H + 190}" font-family="sans-serif"><rect x="-20" y="-170" width="100%" height="100%" fill="#fff"/><text x="0" y="-100" font-size="72" fill="#222">Buildings with a façade defect (${label}): ${flagged.length} of ${eligible.length}</text>${ramp.map((c, i) => `<rect x="${i * 330}" y="-70" width="50" height="50" fill="${c}"/><text x="${i * 330 + 62}" y="-30" font-size="44" fill="#333">${['none', '1–20%', '20–40%', '40–60%', '60–80%', '80–100%'][i]}</text>`).join('')}${svg}</svg>`);
const { examples, flagged: ids, ...shown } = report;
console.log(JSON.stringify(shown, null, 1));
await vite.close();
process.exit(0);
