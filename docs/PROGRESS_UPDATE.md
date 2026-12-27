# TYNE CITY progress update

**27 December 2026**

You can open a browser and fly around central Newcastle, built at real scale from real map data. You can't walk or drive in it yet.

The biggest risk is that most of the recent work is not saved in Git. The map audit, the building generator and the Blender pipeline exist only on this computer, and nothing beyond the original `main` branch is on GitHub.

![Grey Street in the prototype area](assets/stage-1-buildings/01-street-level-walking-grey-street.jpg)

## Where each phase stands

| Phase in the spec | State | What is missing |
|---|---|---|
| 0. Foundation | Done, one gap | Linting and formatting are not set up |
| 1. Map extraction | Done, awaiting your review | Three corrections from the audit (below) |
| 2. City environment | Mostly done | Collision geometry, and the frame rate checked in a visible window |
| 3. Player and physics | Not started | Everything |
| 4 to 8. Vehicles, streaming, traffic, missions, demo | Not started | Everything |

In release terms, Release 0 (technical prototype) is complete. Release 1 is the first version a player can walk around, and it needs collision, a player, a camera and a simple HUD.

## What has been built

### The city map

- 4,191 buildings, 5,863 roads and paths, the railways, parks and the River Tyne, all from OpenStreetMap.
- Real terrain and most building heights from Environment Agency LiDAR.
- Every building records where its height came from. 84% are LiDAR estimates, and only 0.3% are heights recorded in OpenStreetMap.
- Simple stand-ins for the Tyne Bridge and Grey's Monument.

### The building generator

- 13 real buildings around Grey's Monument have proper windows, doors, shopfronts, cornices and chimneys instead of painted boxes.
- It works from any building outline, so it can be extended along more streets.
- The building styles are educated guesses. They have not been checked against photographs or listing records.

### The Blender pipeline

- One command builds a detailed Grey Street style building and exports it for the game (1.2 MB, 13,634 triangles).
- It looks better than the generator close up, but its footprint is fixed. It suits landmarks and reusable parts, not the whole city.

![Blender building](assets/blender/grainger_town_building/render-full.jpg)

## Checks run today

| Check | Result |
|---|---|
| Production build | Passes |
| TypeScript tests | 40 of 40 pass |
| Python tests | 10 of 10 pass |
| GitHub | Only `main` at `74b2cb3` |
| Local branch | `feature/phase-1-newcastle-map-data` at `9131fb3`, not pushed |

Speed was not measured again today. In November, drawing one frame took about 15 to 20 ms in the main city views at 1280×960 on this laptop's Intel Iris Xe graphics. The target of 60 fps needs under 16.7 ms, so it is borderline. The real on-screen frame rate has never been measured.

## Known problems

1. **Some large buildings are the wrong shape.** The Civic Centre is one 43 m block, and 26 pairs of buildings overlap because one sits inside another's outline.
2. **25 buildings have doubtful heights.** The BALTIC, for example, shows 29.7 m where LiDAR suggests 44.4 m.
3. **The map's centre point is 22 m from where OpenStreetMap puts Grey's Monument.** This gets harder to change once gameplay depends on it.
4. **Pressing `L` freezes the map labels** instead of hiding them.
5. **Most roofs are flat,** because the map data rarely records roof shape.
6. **Detail won't scale to the whole city yet.** Everything is drawn in every view, so it needs chunking and simpler distant buildings first.

## What to do next

I recommend getting to a walkable city before adding more visual detail. The visuals are well ahead of the gameplay, and walking around will show which streets need the detail.

| Step | Work | Finished when |
|---|---|---|
| 1 | Commit the audit, generator and Blender work, then push the branch | The work is backed up on GitHub |
| 2 | Fix problems 1 to 4 and save the map source records in Git | The audit re-runs clean and the tests pass |
| 3 | Add collision for the ground, buildings and bridges, using the Rapier physics library | Test objects land on the ground and stop at walls |
| 4 | Add a player who can walk, with a third-person camera and pause | You can walk from Grey's Monument down Grey Street without falling through or getting stuck |
| 5 | Split the city into chunks and simplify distant buildings | It holds 60 fps in a visible window on this laptop |
| 6 | Add the first drivable vehicle | You can get in, drive and get out |

Steps 3 and 4 complete Release 1, apart from a simple HUD. Extending the detailed buildings along Grey Street and modelling landmarks in Blender fit best after step 5.

## What I need from you

1. **Can I commit and push?** I suggest yes, today. One disk failure would lose the generator and the Blender work.
2. **Where should the map's centre be?** I suggest keeping the current point and recording the 22 m difference. The monument model already stands at its OpenStreetMap position, so nothing looks wrong.
3. **Do you agree to put walking before more visuals?**
4. **What frame rate do you see?** Run `npm run dev`, open http://localhost:5173 in Chrome or Edge, press `7` and `1`, and read the counter at the top left.

## More detail

- [Phase 1 quality audit](reviews/phase-1-quality-audit.md)
- [Building generator report](reviews/stage-1-procedural-buildings.md)
- [Blender report](reviews/blender-poc-grainger-town.md)
- [Blender guide](BLENDER_PIPELINE.md)
- [Project status](PROJECT_STATUS.md)
