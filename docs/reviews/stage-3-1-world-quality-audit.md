# Stage 3.1: world quality audit

27 December 2026. Branch `feature/phase-1-newcastle-map-data`, commits `4c9973f` to `7bb1a16` on top of `556b8f4`. Awaiting owner review.

## Result

- **Millennium Bridge pit:** fixed at its cause. The player crosses all three lanes in both directions, and there are no holes in the ground at either landing.
- **Façades:** flagged buildings fell from 1,331 to 31.
- **Roads and paths:** 526.5 m of drawn way had no surface under it; now 0 m.
- **Trees:** five new shapes, each with near, middle and distant forms.
- **Cost:** still 60 fps in every test. Loading is about 1.5 s slower and memory use is about 20–30 MB higher.

"Before" is the committed Stage 3 build with its own map, run beside the new one with the same cameras.

## Before and after

| Category | Pictures |
|---|---|
| Millennium Bridge (reported spot) | [pit](../assets/stage-3-1/pairs/millennium-pit.jpg), [support](../assets/stage-3-1/pairs/millennium-support.jpg), [Gateshead landing](../assets/stage-3-1/pairs/millennium-gateshead.jpg), [Newcastle landing](../assets/stage-3-1/pairs/millennium-newcastle.jpg) |
| Façades | [Grainger Town block](../assets/stage-3-1/pairs/grainger-block.jpg) and `facade-1` to `facade-11`, one per building profile |
| Roads and ground | [Swing Bridge ramp](../assets/stage-3-1/pairs/swing-ramp.jpg), [ground through roofs](../assets/stage-3-1/pairs/roof-ground.jpg) |
| Trees | [cathedral](../assets/stage-3-1/pairs/trees-cathedral.jpg), [woodland](../assets/stage-3-1/pairs/trees-leazes.jpg), [parkland](../assets/stage-3-1/pairs/trees-park.jpg) |
| Other places in the brief | the rest of [`pairs/`](../assets/stage-3-1/pairs/) |

The screenshot mentioned in the brief did not arrive. The pit was reproduced from its description.

## Defect register

| # | Severity | Defect | Cause | State |
|---|---|---|---|---|
| 1 | Critical | Pit at the Millennium Bridge landing | Quays were lowered under decks and the 8 m ground grid smoothed them, leaving the deck end about 1 m up with open sides | Fixed |
| 2 | High | Bridges not meeting streets: 154 of 230 joints more than 0.3 m off | Deck ends took a height from one LiDAR pixel | 22 of 239 remain, 7 of them over 1 m |
| 3 | High | Uneven, missing or stretched windows | Each wall edge was laid out alone, with its own floor heights | 31 buildings remain |
| 4 | High | Ways with no surface | Pedestrian areas cut away by green space; pontoons not drawn | Fixed |
| 5 | High | Wall across the Swing Bridge footway | The mapped approach drew a parapet inside the model's ramp | Fixed |
| 6 | Medium | Ground rising through flat roofs | Coarse ground mesh on buildings cut into slopes | Fixed where no mapped path crosses the building |
| 7 | Medium | Roads ending at a bank or shop window | Tunnels and archways were not drawn | 35 tunnel mouths and 268 archways added |
| 8 | Medium | Ball-shaped trees | One card layout, three shapes | Fixed |
| 9 | Medium | Street furniture in the road | Carriageway widths are estimated | 102 items on a carriageway or in a building, and 18 cars in buildings, before; 18 items and no cars now |
| 10 | Low | Zebra stripes on railways | Sleepers painted in map direction, not track direction | Fixed with plain ballast |
| 11 | Low | Daylight under buildings on slopes | Walls stopped at the recorded base | Walls now reach the lowest ground beside them |

## Millennium Bridge and collision

- The bridge has not moved, and no hidden plane or filler was added. The ground grid is now 4 m, quays keep their LiDAR height, and the deck has proper ends and abutments.
- Water edges now come from one exact shoreline, used for drawing and collision alike.
- Falling is still caught by the recovery check, but no test run needed it.
- `C` shows the collision shapes in development builds.

| Bridge | Lanes walked (both directions) | Completed | Resets | Holes on land at the landings |
|---|---:|---:|---:|---:|
| Millennium | 6 | 6 | 0 | 0 |
| Swing | 8 | 8 | 0 | 0 |
| Tyne | 8 | 8 | 0 | 0 |

- **Swing Bridge route changed.** The first route was 2.2 m off centre, so one lane ran outside the parapet. It now follows the bridge's axis and covers both footways. The corrected route is what exposed defect 5.
- On one Swing footway the walker brushed an obstacle for under a second and carried on.
- 62 probes over water at the Millennium Bridge hit something below water level. These are believed to be the bridge's foundations; they were not checked one by one.

Repeat with `tools/bench/traverse.page.js`.

## Façades

All 4,758 building volumes go through the real generator (`tools/diagnostics/facades.mjs`). Heat maps: [before](../assets/stage-3-1/diagnostics/facades-before.svg), [after](../assets/stage-3-1/diagnostics/facades-after.svg).

| | Before | After |
|---|---:|---:|
| Eligible buildings | 4,259 | 4,396 |
| Flagged buildings | 1,331 | 31 |
| Uneven storeys | 935 | 11 |
| Missing window row | 320 | 7 |
| Window behind a neighbour | 148 | 3 |
| Long blank stretch | 84 | 8 |
| Stretched windows | 36 | 0 |
| Blank walls with no explanation | 741 | 4 |

A building counts as eligible only if it has openings, so the total rose as blank buildings gained windows. A building can have more than one issue. The diagnostic checks geometry, not whether the windows match the real building: façades remain inferred.

## Roads and paths

From the original OSM lines (`road_topology.py`). Maps: [before](../assets/stage-3-1/diagnostics/roads-before.png), [after](../assets/stage-3-1/diagnostics/roads-after.png).

| | Before | After |
|---|---:|---:|
| Drawn way with no surface | 526.5 m in 8 places | 0 |
| Ends that stop short of another way | 37 | 27 |
| Chunk edges whose surfaces differ by over 0.35 m | 379 of 10,392 | 345 of 10,448 |
| Largest such difference | 42.5 m | 9.75 m |

- 196 crossings on different levels were found and none is joined. No same-level crossing lacks a junction.
- Ends that stop short are left alone unless the gap is under 2.5 m and nothing stands between.

## Trees

- **Shapes:** plane, lime, ornamental cherry, upright hornbeam and birch. These are an artistic mix, not surveyed species.
- **Placement:** wide crowns are kept away from walls, and no two trees share a spot. Positions are from OSM or marked `inferred`.
- **Leaves:** new texture with gaps and leaf veins; crowns no longer thin out with distance.
- Everything is still drawn with instancing.

## Performance

1280×960, medium quality, visible Chrome, Intel Iris Xe.

| | Before | After |
|---|---|---|
| Six fixed views | 60 fps, p95 16.9–17.1 ms | 60 fps, p95 16.8–17.2 ms |
| Draw calls | 18–44 | 18–44 |
| Triangles | 0.52–0.74 M | 0.62–0.85 M |
| Memory (JS heap) | 144–176 MB | 163–194 MB |
| Running, Grey Street: p95 / worst | 18.2–20.1 / 24.7 ms | 18.6–19.5 / 27.2 ms |
| Running, Quayside: p95 / worst | 19.5–20.0 / 58.6 ms | 20.8–21.2 / 44.8 ms |
| Running, Millennium: p95 / worst | 18.9–19.7 / 30.5 ms | 19.0–19.4 / 27.9 ms |
| Production load time | about 4.4 s | about 5.9 s |

- With the frame cap off, results vary between runs. One Gateshead view is about 5 ms slower per frame (13 to 18 ms); the others are level or faster.
- Full-detail ground is now built only near the player. Without that, the finer grid had added 34 MB.
- The extra load time is mostly the façade layout for distant buildings and the larger bridge collision mesh.

## Checks

| Check | Result |
|---|---|
| `npm run build` | Passes, with the existing warning about a large bundle |
| `npm test` | 75 passed (16 new) |
| Python tests | 38 passed |
| Map validator | 4,758 volumes, 0 errors, 1 warning (two overlapping building parts) |
| Blender export | 0 degenerate faces in the three rebuilt files |
| Production build in visible Chrome | Loads and draws Grey Street, no errors; one deprecation warning from the physics library |

Two existing tests were changed because the design changed:

- **`test_banks.py`** expected ground to be lowered under decks. That behaviour caused the pit, so the test now requires quays to keep their height.
- **The prop model list** expected separate leaf models. Leaves are now part of each tree.

## Limits and open defects

- **Bridge joints:** 22 are still more than 0.3 m off. The largest is a service ramp near (-161, -247), 18 m out; next is a railway deck near (448, 145), 7.6 m out.
- **Tunnels and archways are not enterable.** They end in a dark recess.
- **Furniture:** 13 signals, 2 bins and 1 shelter still stand on a carriageway and 2 signals inside a building. 102 bollards are on roads on purpose, as OSM maps them there.
- **Low buildings on slopes:** 17 have ground at or near roof level on most sides, often because the recorded volume is a podium.
- **Chunk edges:** most of the 345 differences are thin kerb slivers. None was seen as a gap in the views inspected, but not every one was visited.
- **Railway viaduct near local position (440, 170):** the broken-up decks still look untidy.
- **Gateshead bank:** path edges on the steep slope are still ragged.
- **Coverage:** the diagnostics cover the whole city. The visual inspection covers the places in the brief, one example of each façade type and a sample of tunnel mouths and archways.
