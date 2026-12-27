// Page script: node tools/bench/bench.mjs --views 1 --seconds 1 --out DIR --label life-cost --query "life=medium&lifeseed=1" --eval @tools/diagnostics/life-cost.page.js
//
// What people and animals add to a frame. The same moment is drawn with and without them in turn, waiting for the GPU
// each time, so slow drift affects both alike. Reports medians in milliseconds, plus the measured simulation cost.
(async () => {
  const T = window.__tyne, gl = T.renderer.webgl.getContext(), px = new Uint8Array(4), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1], out = {};
  const views = { monument: [3, 1.7, 30, -16, 1, -16], grey: [14, 1.7, 72, -10, 4, 240], northumberland: [-35.4, 1.7, -413, -25.5, 2, -369], quayside: [560, 1.9, 505, 600, 1, 490], millennium: [870, 1.7, 515, 858, 1, 498] };
  dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
  for (const [name, [x, h, z, tx, th, tz]] of Object.entries(views)) {
    const g = (a, b) => T.city.terrain.sample(a, b);
    T.controls.target.set(tx, g(tx, tz) + th, tz); T.camera.position.set(x, g(x, z) + h, z); T.controls.update();
    await wait(4500);
    const life = T.city.life, on = [], off = [];
    let calls = 0, tris = 0;
    for (let i = 0; i < 80; i++) {
      const show = i % 2 === 0, t = performance.now();
      life.group.visible = show;
      T.renderer.webgl.info.reset();
      T.renderer.webgl.render(T.scene ?? T.city.scene, T.camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (i > 7) (show ? on : off).push(performance.now() - t);
      const n = T.renderer.webgl.info.render;
      if (i === 78) { calls = n.calls; tris = n.triangles; } else if (i === 79) { calls -= n.calls; tris -= n.triangles; }
    }
    life.group.visible = true;
    const a = mid(on), b = mid(off), s = life.stats;
    out[name] = { without: +b.toFixed(2), with: +a.toFixed(2), added: +(a - b).toFixed(2), addedCalls: calls, addedTriangles: tris, people: s.people, drawn: s.drawn, stepMs: s.stepMs, frameMs: s.frameMs };
  }
  return out;
})()
