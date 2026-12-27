// Helpers for checking solid people and dogs in the running game (development build). Evaluate this once in the page,
// then call e.g. `await solidCheck.walkAt((q) => q.m, 4)`. Distances come from the shapes inside the physics engine.
(async () => {
  const S = await import('/src/city/ambient/Solid.ts'), T = window.__tyne, P = T.player, life = () => T.city.life;
  const frame = () => new Promise((r) => requestAnimationFrame(r)), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = (type, code, k) => window.dispatchEvent(new KeyboardEvent(type, { code, key: k }));
  const tap = (k) => key('keydown', '', k);
  const parties = () => [...life().people.parties.values()];
  const everyone = () => parties().flatMap((p) => p.members.map((m, i) => ({ p, m, i })));
  const d = (m) => Math.hypot(m.x - P.position.x, m.z - P.position.z);
  const shapes = () => T.physics.shapes();
  /** Free distance from the player's body to the nearest solid person or dog, metres. */
  const gap = () => Math.min(9, ...shapes().filter((q) => q.kind === 'person' || q.kind === 'dog').map((q) => {
    const h = 2 * Math.atan2(q.q.y, q.q.w), [hx, hy, hz] = q.half;
    return S.gapTo({ h, x: q.x, z: q.z, hx, hy, hz, round: q.round }, P.position.x, P.position.z, 0.3, {}).d;
  }));
  const face = (x, z) => { P.yaw = Math.atan2(-(x - P.position.x), -(z - P.position.z)); };
  /** Drop the player `r` metres from somebody, on the first side with clear paving, and look at them. */
  const near = async (m, r, side = 0) => {
    for (let k = 0; k < 16; k++) {
      const a = m.h + side + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4, x = m.x - Math.sin(a) * r, z = m.z - Math.cos(a) * r;
      const open = [0.3, 0.6, 1].every((u) => { const px = m.x + (x - m.x) * u, pz = m.z + (z - m.z) * u, y = T.city.terrain.sample(px, pz); return T.physics.fits(px, y + 0.35, pz); });
      if (open || k === 15) { P.spawn(x, z); face(m.x, m.z); break; }
    }
    await wait(900);
  };
  /** Hold W towards a moving target, sampling every drawn frame. */
  const walkAt = async (target, seconds, opt = {}) => {
    const out = { least: 9, from: null, moved: 0, blocked: 0, frames: 0, closest: 9, people: 0, lag: 0 }, x0 = P.position.x, z0 = P.position.z, t0 = performance.now();
    if (opt.run) key('keydown', 'ShiftLeft', 'Shift');
    key('keydown', 'KeyW', 'w');
    let lx = x0, lz = z0;
    while (performance.now() - t0 < seconds * 1000) {
      const q = target();
      if (q && !opt.straight) face(q.x, q.z);
      await frame();
      out.least = Math.min(out.least, gap()); out.frames++;
      if (q) out.closest = Math.min(out.closest, d(q));
      out.people = Math.max(out.people, T.physics.ambientCount);
      if (Math.hypot(P.position.x - lx, P.position.z - lz) < 0.004) out.blocked++;
      lx = P.position.x; lz = P.position.z;
      if (opt.until?.()) break;
    }
    if (!opt.hold) key('keyup', 'KeyW', 'w');
    key('keyup', 'ShiftLeft', 'Shift');
    out.moved = Math.hypot(lx - x0, lz - z0);
    for (const k of ['least', 'closest', 'moved']) out[k] = +out[k].toFixed(3);
    delete out.from; delete out.lag;
    return out;
  };
  const stop = () => key('keyup', 'KeyW', 'w');
  /** Move the player from place to place until somebody matches. */
  const hunt = async (test, places) => {
    for (const [x, z] of places) {
      P.spawn(x, z); await wait(2500);
      const got = everyone().filter(test).sort((a, b) => d(a.m) - d(b.m))[0];
      if (got) return got;
    }
    return null;
  };
  const places = [[-30, -390], [6, 28], [-8, 40], [60, 250], [150, 560], [-60, -200], [40, 120], [200, 580], [330, 560]];
  window.solidCheck = { frame, wait, tap, parties, everyone, d, shapes, gap, face, near, walkAt, stop, hunt, places, life, P, T };
  return 'ready';
})();
