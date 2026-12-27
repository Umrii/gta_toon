// Page script: node tools/bench/bench.mjs --views 1 --seconds 1 --out DIR --label floors --eval @tools/diagnostics/bridge-floors.page.js
//
// Height of the walking surface along the footways of the landmark-model bridges, from the game's own collision. The
// results are recorded in data/configs/ambient-life.json (model_footways), which the pedestrian network uses.
(async () => {
  const T = window.__tyne, p = T.player, ways = T.city.data.ways, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pts = (id) => { const w = ways.find((q) => q.id === id); return w.y.map((y, i) => [w.p[2 * i], w.p[2 * i + 1], y]); };
  const resample = (l, step) => { const out = []; for (let i = 0; i + 1 < l.length; i++) { const L = Math.hypot(l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]), n = Math.max(1, Math.round(L / step)); for (let k = 0; k < n; k++) out.push([0, 1, 2].map((c) => l[i][c] + (l[i + 1][c] - l[i][c]) * k / n)); } out.push(l[l.length - 1]); return out; };
  const at = (l, t) => { const i = Math.min(l.length - 2, Math.floor(t * (l.length - 1))), u = t * (l.length - 1) - i; return l[i].map((v, k) => v + (l[i + 1][k] - v) * u); };
  const a = resample(pts('way/560206592'), 0.5), b = resample(pts('way/560206593'), 0.5);
  const lanes = {
    millennium: [Array.from({ length: 41 }, (_, i) => { const u = at(a, i / 40), v = at(b, i / 40); return u.map((q, k) => (q + v[k]) / 2); }), [-3.2, -2.4, -1.6, -0.8, 0, 0.8, 1.6, 2.4, 3.2]],
    swing: [resample([[269.1, 597.7, 6.6], [277.2, 608.6, 7], [337.2, 688.6, 7.6], [385.2, 752.7, 7.6], [395.4, 766.3, 7.4]], 6), [-5.9, 5.9]],
    tyne: [resample(['way/2543097~6', 'way/28871632', 'way/754899657~0'].flatMap(pts), 8), [-6.3, 6.3]],
  };
  const out = {}, only = window.__lanes;
  for (const [name, [line, offsets]] of Object.entries(lanes)) if (!only || only.includes(name)) for (const off of offsets) {
    const row = [];
    for (let i = 0; i < line.length; i++) {
      const q = line[Math.max(0, i - 1)], r = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1;
      const x = line[i][0] - ((r[1] - q[1]) / l) * off, z = line[i][1] + ((r[0] - q[0]) / l) * off;
      if (i % 5 === 0) { p.place(x, line[i][2] + 2, z, 0); for (let k = 0; k < 150 && !p.ready; k++) { p.stream(); await sleep(20); } for (let k = 0; k < 6; k++) { p.stream(); await sleep(20); } }
      const up = name === 'millennium' ? 9 : 2.2, d = T.physics.floorBelow(x, line[i][2] + up, z, 16);
      row.push([+x.toFixed(2), +z.toFixed(2), d === null ? null : +(line[i][2] + up - d).toFixed(2), +T.city.terrain.sample(x, z).toFixed(2)]);
    }
    out[`${name}:${off}`] = row;
  }
  return out;
})()
