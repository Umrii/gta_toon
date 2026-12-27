// Page script: node tools/bench/bench.mjs --views 1 --seconds 1 --out DIR --label traversal --eval @tools/bench/traverse.page.js
//
// Drives the real player (real input, physics and streamed collision) over each bridge in both directions and at several
// offsets across the deck, then checks the floor on a 1 m grid round every landing. Nothing here changes the game.
(async () => {
  const T = window.__tyne, p = T.player, ways = T.city.data.ways, only = window.__routes;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code }));
  const points = (id) => { const w = ways.find((q) => q.id === id); if (!w) throw new Error(`No way ${id}`); return w.y.map((y, i) => [w.p[2 * i], w.p[2 * i + 1], y]); };
  const at = (l, t) => { let d = 0; const n = l.slice(1).map((b, i) => Math.hypot(b[0] - l[i][0], b[1] - l[i][1])), L = n.reduce((a, b) => a + b, 0) * t; for (let i = 0; i < n.length; i++) { if (d + n[i] >= L || i === n.length - 1) { const u = (L - d) / n[i]; return [0, 1, 2].map((k) => l[i][k] + (l[i + 1][k] - l[i][k]) * u); } d += n[i]; } };
  const track = points('way/560206592'), path = points('way/560206593');
  const between = Array.from({ length: 41 }, (_, i) => { const a = at(track, i / 40), b = at(path, i / 40); return a.map((v, k) => (v + b[k]) / 2); });
  const tyne = ['way/2543097~6', 'way/28871632', 'way/754899657~0'].flatMap(points);
  // Offsets are metres to the side of the line; the line starts and ends in the public space beyond each landing.
  const ROUTES = {
    millennium: { line: [[803, 376, 4.6], [813, 381, 4.6], ...between.slice(1, -1), [864, 505, 4.6], [856, 514, 4.6]], offsets: [-1.8, 0, 1.8] },
    // On the bridge's own axis; the outer lanes are the two footways, 4.6 to 7.25 m out.
    swing: { line: [[269.1, 597.7, 6.6], [277.2, 608.6, 6], [295.2, 632.6, 6], [319.2, 664.6, 6], [337.2, 688.6, 6], [361.2, 720.7, 6], [385.2, 752.7, 6], [395.4, 766.3, 7.4]], offsets: [-6.4, -1.5, 1.5, 6.4] },
    tyne: { line: tyne, offsets: [-6.3, -3, 3, 6.3] },
  };
  key('keydown', 'KeyF'); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' })); // walking controls
  const settle = async (x, y, z) => {
    p.place(x, y, z, 0);
    for (let i = 0; i < 200 && !p.ready; i++) { p.stream(); await sleep(25); }
    p.place(x, y, z, 0);
    for (let i = 0; i < 60; i++) p.fixedUpdate(1 / 60);
  };
  const out = { runs: [], grids: [] };
  for (const [name, route] of Object.entries(ROUTES)) {
    if (only && !only.includes(name)) continue;
    for (const back of [false, true]) for (const off of route.offsets) {
      const line = back ? [...route.line].reverse() : route.line, side = back ? -off : off;
      const q = line.map((c, i) => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [c[0] - ((b[1] - a[1]) / l) * side, c[1] + ((b[0] - a[0]) / l) * side, c[2]]; });
      await settle(q[0][0], q[0][2] + 1.4, q[0][1]);
      const resets = p.resets;
      let i = 1, steps = 0, stuck = 0, drop = 0, air = 0, airMax = 0, last = p.position.y, unloaded = 0;
      key('keydown', 'KeyW'); key('keydown', 'ShiftLeft');
      while (i < q.length && steps < 14000 && stuck < 240) {
        const dx = q[i][0] - p.position.x, dz = q[i][1] - p.position.z;
        if (Math.hypot(dx, dz) < 1.2) { i++; continue; }
        p.yaw = Math.atan2(-dx, -dz);
        p.fixedUpdate(1 / 60);
        steps++;
        if (!p.ready) { unloaded++; await sleep(15); } else if (p.speed < 0.3) stuck++;
        air = T.physics.grounded ? 0 : air + 1;
        airMax = Math.max(airMax, air);
        drop = Math.max(drop, last - p.position.y);
        last = p.position.y;
        if (steps % 90 === 0) await sleep(0);
      }
      key('keyup', 'KeyW'); key('keyup', 'ShiftLeft');
      out.runs.push({ route: name, back, off, ok: i === q.length && p.resets === resets, reached: `${i}/${q.length}`, resets: p.resets - resets, stuck, airborneMax: airMax, largestDropPerStep: +drop.toFixed(2), waitedForCollision: unloaded, at: p.position.toArray().map((v) => +v.toFixed(1)) });
    }
    // Floor grid round each landing: ground everywhere on land, none over open water.
    const wet = (x, z) => T.city.data.water.some((w) => w.p.reduce((inside, r) => { let c = false; for (let a = 0, b = r.length - 2; a < r.length; b = a, a += 2) if (r[a + 1] > z !== r[b + 1] > z && x < ((r[b] - r[a]) * (z - r[a + 1])) / (r[b + 1] - r[a + 1]) + r[a]) c = !c; return inside !== c; }, false));
    for (const end of [route.line[1], route.line[route.line.length - 2]]) {
      await settle(end[0], end[2] + 1.4, end[1]);
      for (let i = 0; i < 30; i++) { p.stream(); await sleep(20); }
      let land = 0, holes = [], water = 0, floorOverWater = 0;
      for (let dx = -25; dx <= 25; dx++) for (let dz = -25; dz <= 25; dz++) {
        const x = end[0] + dx + 0.37, z = end[1] + dz + 0.41, ground = T.city.terrain.sample(x, z), d = T.physics.floorBelow(x, ground + 1, z, 200), sky = T.physics.floorBelow(x, 150, z, 400);
        if (wet(x, z)) { water++; if (sky !== null && 150 - sky < 1) floorOverWater++; } else { land++; if ((d === null || d > 1.3) && (sky === null || 150 - sky < ground - 0.3)) holes.push([+x.toFixed(1), +z.toFixed(1)]); }
      }
      out.grids.push({ route: name, at: end.slice(0, 2).map((v) => +v.toFixed(1)), land, holes: holes.length, first: holes.slice(0, 5), water, floorBelowWaterLevel: floorOverWater });
    }
  }
  return out;
})()
