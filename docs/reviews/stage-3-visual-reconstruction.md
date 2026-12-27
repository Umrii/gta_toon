# Stage 3 review: visual reconstruction

27 December 2026. Committed after this review was written, on `feature/phase-1-newcastle-map-data`. The state before this stage is backed up in `data/processed/backups/2026-12-27-before-stage-3/`.

## Result

The six priority landmarks are rebuilt from published dimensions, LiDAR and photographs. The High Level Bridge, cathedral and Castle Keep have models for the first time. The river, quays, trees, roofs, façades, character and lighting are reworked. All six standard views still run at 60 fps.

The city is a coherent stylised likeness, not a survey. Ordinary buildings follow the right type and period but are not portraits of the real ones.

## Landmarks

Sources, dimensions and confidence: [reference library](../visual-research/landmark-reference-library.md). Files, sizes and versions: [asset register](../ASSET_REGISTER.md).

| Landmark | Stage 2 | Now | Before and after |
|---|---|---|---|
| Millennium Bridge | Plain arch and deck | Tapered leaning arch, curved two-level deck, cables, glazed caissons | [Gateshead side](../assets/stage-3/pairs/millennium-gateshead.jpg) |
| Swing Bridge | **No model**, only a flat deck | Girders, cabin and dome, pivot, jetty, piers, approach arch | [waterfront](../assets/stage-3/pairs/swing-waterfront.jpg) |
| Tyne Bridge | Single flat truss, wrong towers | Paired braced ribs, portals, hangers, deck beams, lamps, granite towers | [Quayside](../assets/stage-3/pairs/tyne-quayside.jpg) |
| BALTIC | Brick box with lettering | Ribbed walls, four towers, glazed west front, viewing box | [across the river](../assets/stage-3/pairs/baltic-opposite.jpg) |
| The Glasshouse | One striped ellipsoid | Three swells from LiDAR, stepped glazing, open arches | [river](../assets/stage-3/pairs/glasshouse-quayside.jpg), [elevated](../assets/stage-3/pairs/glasshouse-elevated.jpg) |
| Grey's Monument | Smooth column | Fluted Doric column, panelled pedestal, robed statue facing south | [street](../assets/stage-3/pairs/monument-street.jpg) |

Each was inspected in the running game from several sides, and walked on where that applies.

## Required screenshots

| View | File |
|---|---|
| Millennium Bridge from the Newcastle Quayside | [image](../assets/stage-3/final/millennium-newcastle.jpg) |
| Millennium Bridge from Gateshead | [image](../assets/stage-3/final/millennium-gateshead.jpg) |
| Swing Bridge from the waterfront | [image](../assets/stage-3/final/swing-waterfront.jpg) |
| Tyne Bridge from below and from the deck | [below](../assets/stage-3/final/tyne-below.jpg), [deck](../assets/stage-3/final/tyne-deck.jpg) |
| BALTIC from across the river | [image](../assets/stage-3/final/baltic-across-river.jpg) |
| The Glasshouse | [Quayside](../assets/stage-3/final/glasshouse-quayside.jpg), [BALTIC side](../assets/stage-3/final/glasshouse-baltic-side.jpg), [elevated](../assets/stage-3/final/glasshouse-elevated.jpg) |
| Grey's Monument at street level | [image](../assets/stage-3/final/monument-street.jpg) |
| Grey Street towards the Monument | [image](../assets/stage-3/final/grey-street-to-monument.jpg) |
| Quayside along the river | [image](../assets/stage-3/final/quayside-along.jpg) |
| Aerial and skyline | [aerial](../assets/stage-3/final/aerial.jpg), [skyline](../assets/stage-3/final/skyline.jpg) |
| Street-level gameplay | [image](../assets/stage-3/final/street-gameplay.jpg) |

## Ordinary buildings and streets

- **Roofs:** historic blocks without measured roof planes get slate slopes behind the parapet, with dormers on some. This is inferred from type. Outlines too narrow or intricate stay flat. Flat modern roofs get plant, lift housings and rooflights.
- **Grainger Market:** street ranges around rows of pitched hall roofs, as LiDAR shows. The bay width is estimated.
- **Frontages:** neighbours in one block now differ in tone, parapet height and downpipes. Modern blocks have frames, sunshades, fins or balconies.
- **Materials:** close-up relief on stone and brick, rain streaking, less orange masonry, windows that reflect the sky, new shop interiors.
- **Trees:** three shapes with leaf cards replace one blobby model.
- **Planting and street furniture:** 1,400 shrubs, 39 mooring bollards and 11 Grey Street planters. Positions are inferred.
- **Ground:** unmapped land is now quay paving, yards or rough grass instead of dark mottling.

## Riverfront

- Moving ripples, silty colour that lightens at the banks, and a real reflection of the city. Low quality turns the reflection off.
- Quay walls carry a dark tidal band.
- **Invisible floor fixed:** the walkable ground now ends at the quay wall. In four tests running at the river, the player never stood over water.

## Character and camera

New jacket, rucksack, face and shoulders. The camera sits slightly further back and widens a little when running. The sun is lower and stronger, and shadows reach further.

## Bugs found and fixed while testing

1. A building rose through the High Level Bridge deck, because LiDAR had measured the bridge above it. It now has a documented 12 m estimate in `building-overrides.json`.
2. Pressing F over the river trapped the player in a reset loop. They now start on the nearest bank.

## Performance

Visible Chrome, 1280 × 960, Intel Iris Xe, medium quality, same views as Stage 2.

| View | Stage 2: ms, p95, calls, triangles | Stage 3: ms, p95, calls, triangles |
|---|---|---|
| 7 Grey Street, walking | 16.7, 16.8, 39, 0.56M | 16.7, 16.8, 41, 0.74M |
| 8 Blackett Street | 16.7, 16.9, 41, 0.48M | 16.7, 16.9, 44, 0.71M |
| 9 Grainger Town | 16.7, 16.9, 41, 0.53M | 16.7, 16.9, 42, 0.69M |
| 1 Monument | 16.7, 16.9, 34, 0.36M | 16.7, 16.9, 36, 0.53M |
| 2 Grey Street | 16.7, 16.9, 35, 0.56M | 16.7, 16.8, 34, 0.72M |
| 6 Overview | 16.7, 16.9, 14, 0.33M | 16.7, 16.8, 18, 0.52M |

- **Riverside with reflections:** still 60 fps on average, but less even: p95 is 18 to 21 ms, up to about 78 draw calls and 1.3M triangles on frames that redraw the reflection.
- **Running 125 m down Grey Street:** 16.7 ms average, 18.3 p95, 28.1 worst.
- **Running 67 m along the Quayside:** 16.8 ms average, 20.6 p95, 45.2 worst (one frame over 33 ms).
- **Memory:** 139 to 175 MB, up from 127 to 158 MB.
- **Load time: slower.** 3.7 to 5.8 s over five runs, against 3.9 s in Stage 2.

Raw data: `docs/assets/stage-3/final/final.json`.

## Checks run

- Production build passes and was walked in Chrome: 60 fps, no error shown.
- 52 TypeScript tests and 26 Python tests pass. Three TypeScript tests failed during the work. One was a real 2 cm overhang, now fixed. Two had expectations that no longer fitted (landmark list and triangle limit, now 50,000; window count on a reversed outline) and were updated.
- Map validator: 0 errors, 1 known warning.
- The player crossed the Millennium, Swing, Tyne and High Level bridges end to end.
- One console warning remains: a deprecation notice from the physics library.

## Not done, or only partly

- **Building classification is unchanged.** Still 58 of 4,758 high confidence. No new evidence was gathered.
- **Seven saved views per landmark, each compared with photographs:** only partly met. Landmarks were checked from several angles, but there is no full seven-view set.
- **Landmark levels of detail** were not added; the frame rate did not need them.
- **Not refined:** Guildhall, Law Courts and other Quayside buildings, Northumberland Street, rear walls of the Theatre Royal and Central Station. Priorities are in the reference library.
- **Public art** was not added, for lack of references.
- **Historic England listing texts** could not be read, because the site refused access.

## Known visual defects

- Path edges look ragged on the steep Gateshead bank.
- The Glasshouse panel pattern is coarser than the real roof.
- Ripples can show a regular pattern at mid-distance.
- Façade types repeat noticeably from the air.

## Brief against repository

- The brief lists the Swing Bridge among models to rebuild; none existed.
- The brief's boundary is unchanged. BALTIC and the Glasshouse were already inside it.
- The map origin is 22 m from the real monument (decision 0006). It was not moved.
