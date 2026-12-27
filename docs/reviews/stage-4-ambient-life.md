# Stage 4: ambient life

27 December 2026. Branch `feature/phase-1-newcastle-map-data`, on top of `a50070e`. Nothing committed. Awaiting owner review.

## Result

- **People, dogs, pigeons and gulls** now live in the city: walking, chatting, sitting on real benches, walking dogs, watching the river.
- **Adults only.** There are no children, traders, performers or stalls, and no selling of any kind.
- **Speed:** 60 fps in all six fixed views. Drawing life adds 0.2 to 1.0 ms to a frame in busy places. Running through crowds, the slowest 5% of frames take 2 to 3 ms longer than before.
- **`N`** changes how busy the city is: off, low, medium or high. The choice is remembered.

## Pictures

All from the running game. Several cameras were chosen by a script to have people in view, so they show busier moments than average.

| Place | Picture |
|---|---|
| Monument, pigeons | [01](../assets/stage-4/01-monument.jpg) |
| Grey Street | [02](../assets/stage-4/02-grey-street.jpg) |
| Northumberland Street | [03](../assets/stage-4/03-northumberland-street.jpg) |
| Quayside, seated adult and gulls | [04](../assets/stage-4/04-quayside.jpg) |
| Adult on a bench | [05](../assets/stage-4/05-bench.jpg) |
| Dog walker with lead | [06](../assets/stage-4/06-dog-walker.jpg) |
| Millennium Bridge | [07](../assets/stage-4/07-millennium-bridge.jpg) |
| BALTIC; gull by the Glasshouse | [08a](../assets/stage-4/08a-baltic.jpg), [08b](../assets/stage-4/08b-gull-glasshouse.jpg) |
| From the air | [09](../assets/stage-4/09-aerial.jpg) |
| Central Station, Haymarket, park, BALTIC dog walker | [10](../assets/stage-4/10-central-station.jpg), [11](../assets/stage-4/11-haymarket.jpg), [12](../assets/stage-4/12-park.jpg), [13](../assets/stage-4/13-baltic-dog.jpg) |
| Recording, about 40 seconds | [gameplay.mp4](../assets/stage-4/gameplay.mp4) |

In the recording, the person on the bench was told to stand up on cue. Left alone, people get up after a rest.

## How it works

| Part | Where | What it does |
|---|---|---|
| Walking network | `scripts/map-pipeline/pedestrian.py`, `ambient_anchors.py` | Turns the existing map into walking lines, bench places, river views, pigeon spots, gull routes and perches |
| Simulation | `src/city/ambient/` | Runs 20 times a second around the viewer; frames are smoothed between steps |
| Drawing | `BakedRig.ts`, `Crowd.ts` | Each model is drawn once for everybody who uses it, but each person has their own movement |
| Settings | `config.life`, `data/configs/ambient-life.json` | Limits per level; how busy each street is |

It stops with the pause menu and the city map, and is not simulated from the high overview. Decision record: [0009](../decisions/0009-ambient-life.md).

### Models and movement

| | Models | Detail levels (triangles) | Clips |
|---|---|---|---|
| Adults | 10 (5 men, 5 women), 100 outfits | 2,330–2,942 near; 1,133–1,414 middle; 461 or 616 far | idle, walk, jog, walk with phone, walk with lead, hold lead, talk, listen, look, phone, photo, lean on rail, sit, sit with phone, sit and talk, sit down, stand up |
| Dogs | 3 (labrador, terrier, spaniel), 7 coats | 1,344–1,420; 390–430 | idle, walk, trot, sniff, sit |
| Birds | pigeon (4 colourings), gull (3) | 736 and 632; 256 | idle, walk, peck, flap, glide |

All are original Blender models built by script. No outside assets were used. See the [asset register](../ASSET_REGISTER.md).

### Walking network

- 12,733 lines and 328 km, from OSM ways and the surfaces already drawn. Every line stores the clear paving on each side.
- People use the road only at crossings, side-street mouths and where a mapped footway crosses.
- The three river footways (Millennium, Swing, Tyne) are joined to both banks.
- 96% of the length is one connected piece. The other 15 pieces are separate areas, not used to cross the city.
- [Validation report](pedestrian-validation.json): 0 errors in 14 checks against the vector map. 1,850 dead ends are listed as warnings; people turn round there.

### Density

People per 100 m of walking line at normal density: high 4.2, medium 3.6, low 1.2, quiet 0.35. Wide streets count for up to three times as much. These are planning choices, not footfall counts.

| Setting | People | Dogs | Pigeons | Gulls | Radius |
|---|---:|---:|---:|---:|---:|
| Low | 30 | 3 | 14 | 6 | 100 m |
| Medium | 84 | 8 | 36 | 18 | 125 m |
| High | 130 | 12 | 60 | 24 | 160 m |

These are upper limits. While running, 11 to 27 people were within 40 m on four busy routes.

### Benches, dogs and birds

- **Benches:** 287 of the 363 mapped benches can be reached and used. Each has two seats, reserved by one person at a time. Seat height and direction come from the bench itself.
- **Dogs:** every dog has an adult owner. The lead is drawn each frame from the owner's hand to the harness. When the dog sniffs, the owner waits.
- **Pigeons:** 101 paved spots, none in a road. They walk, peck, step away from people and fly off if you run at them.
- **Gulls:** eight flight routes and 240 perches on rails, lamps and roofs.

## Speed

1280×960, medium quality, visible Chrome, Intel Iris Xe. Data: [`bench/`](../assets/stage-4/bench/).

| | Stage 3.1 | Life off | Life medium |
|---|---|---|---|
| Six fixed views | 60 fps, p95 16.8–17.2 ms | 60 fps, p95 16.8–17.0 ms | 60 fps, p95 16.8–16.9 ms |
| Draw calls | 18–44 | 18–44 | 18–51 |
| Triangles | 0.62–0.85 M | 0.62–0.85 M | 0.66–0.90 M |
| Memory (JS heap) | 163–194 MB | 184–207 MB | 191–219 MB |
| Production load | about 5.9 s | not measured | 4.6 and 5.8 s |

Running along busy streets, 11 seconds each:

| Route | p95 off → medium | Average off → medium | People within 40 m |
|---|---|---|---:|
| Northumberland Street | 18.0 → 20.8 ms | 16.7 → 17.2 ms | 23 |
| Grey Street | 18.4 → 20.0 ms | 16.7 → 17.2 ms | 27 |
| Quayside | 19.0 → 22.2 ms | 16.7 → 17.4 ms | 11 |
| Millennium Bridge | 18.4 → 20.4 ms | 16.7 → 16.7 ms | 19 |

Extra time per frame, drawing the same moment with and without life in turn and waiting for the graphics chip:

| Place | Without → with | Extra draw calls | Extra triangles |
|---|---|---:|---:|
| Monument | 9.8 → 10.2 ms | 14 | 34,000 |
| Grey Street | 11.9 → 12.1 ms | 9 | 35,000 |
| Northumberland Street | 12.2 → 13.2 ms | 16 | 49,000 |
| Quayside | 11.2 → 11.7 ms | 13 | 19,000 |
| Millennium Bridge | 12.8 → 13.7 ms | 12 | 29,000 |

On top of this, placing everybody takes 0.2 to 0.3 ms a frame, and the simulation 0.5 to 1.0 ms about every third frame.

- The Stage 3.1 running route on Grey Street was not reused, because it ends facing a doorway with nobody in view.
- Runs with the frame cap off varied too much between views to compare, so they are not reported. The paired measurement above replaces them.
- The fixed views and running routes were measured before gulls went from 14 to 18. The paired measurement was repeated afterwards.

## Checks

| Check | Result |
|---|---|
| `npm run build` | Passes |
| `npm test` | 103 passed (28 new) |
| Python tests | 44 passed (6 new) |
| Map validator | 0 errors, 1 warning (as before) |
| Walking network validator | 0 errors |
| Full map rebuild, in a separate folder | Identical to the live map except the time stamp |
| Gull routes against buildings and landmark models | No contact |
| Pause, map and `N` in the browser | People stop and resume; all four levels work |
| Production build in Chrome | Runs, no errors; the existing physics-library warning |

## Corrections made along the way

- Heights jumped on the first stretch of a bridge deck. Found by a test, fixed.
- 234 duplicate lines and lines at the map's edge were removed after the validator found them.
- A man in an overcoat was jogging. Joggers now always wear suitable clothes.
- No gulls were visible from the quay. The nearest routes now fill first.

## Limits

- **Distant gulls are drawn larger than life**, up to twice the size at 100 m. At true size they are only a few pixels.
- **Shadows of people** are a simple flat shape, and still show where a building already shades the ground.
- **No physics bodies:** fixed in [stage 4.1](stage-4-1-ambient-collision.md). People and dogs near the player are now solid.
- **Groups of three or four** sometimes bunch up on narrow pavements.
- **Pavement edges are estimates**, because the map's road widths are. A few lines run close to a kerb.
- **Nobody waits for traffic**, as there is none. People do not enter buildings; they come and go at the edge of the populated area.
- **No sound.**
