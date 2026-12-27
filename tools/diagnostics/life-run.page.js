// Page script for tools/bench/bench.mjs (--eval @tools/diagnostics/life-run.page.js). Compare --query life=off and life=medium.
//
// The player runs three busy routes, steered along the walking network, while the interval between displayed frames is
// recorded. Also reports how close people came, to show the streets were not empty.
(async () => {
  const T = window.__tyne, P = T.player, nav = T.city.life.people.nav, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = (t, code, k = code) => dispatchEvent(new KeyboardEvent(t, { code, key: k }));
  const edge = (x, z) => nav.near(x, z, 40).filter((e) => e.kind !== 'x' && e.kind !== 'm').sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
  key('keydown', 'KeyF', 'f'); key('keyup', 'KeyF', 'f');
  await wait(1000);
  const out = {};
  for (const [name, ax, az, bx, bz] of [['northumberland', -40, -430, -10, -250], ['grey', 14, 60, 70, 260], ['quayside', 540, 510, 700, 460], ['millennium', 862, 520, 850, 380]]) {
    const a = edge(ax, az), b = edge(bx, bz), path = nav.route(a.i, a.length / 2, b.i, b.length / 2, undefined, 40000), q = { x: 0, z: 0, h: 0, c: 0, kind: 'p', deck: false };
    if (!path) { out[name] = 'no route'; continue; }
    path.at(0, q);
    const x0 = q.x, z0 = q.z;
    path.at(4, q);
    P.spawn(x0, z0, Math.atan2(-(q.x - x0), -(q.z - z0)));
    P.pitch = -0.08;
    await wait(3500);
    key('keydown', 'ShiftLeft'); key('keydown', 'KeyW');
    const d = [], start = performance.now(), t = T.city.life.people;
    let last = start, s = 0, seen = 0, dist = 0, lx = P.position.x, lz = P.position.z;
    await new Promise((done) => {
      const f = () => {
        const now = performance.now(), p = P.position;
        d.push(now - last); last = now;
        dist += Math.hypot(p.x - lx, p.z - lz); lx = p.x; lz = p.z;
        for (let k = 0; k < 6; k++) { path.at(Math.min(path.length, s + 5), q); if (Math.hypot(q.x - p.x, q.z - p.z) < 5) s += 0.5; else break; }
        P.yaw = Math.atan2(-(q.x - p.x), -(q.z - p.z));
        let n = 0;
        for (const g of t.parties.values()) for (const m of g.members) if (Math.hypot(m.x - p.x, m.z - p.z) < 40) n++;
        seen += n;
        if (now - start > 11000 || s >= path.length) done(); else requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    key('keyup', 'KeyW'); key('keyup', 'ShiftLeft');
    d.shift(); d.sort((u, v) => u - v);
    out[name] = { metres: Math.round(dist), avg: +(d.reduce((u, v) => u + v) / d.length).toFixed(2), p95: +d[Math.floor(d.length * 0.95)].toFixed(1), worst: +d[d.length - 1].toFixed(1), over33: d.filter((v) => v > 33.4).length, peopleWithin40m: Math.round(seen / d.length) };
  }
  return out;
})()
