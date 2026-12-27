# Asset register

Every Blender asset the game loads. Generated from `public/assets/blender/landmarks.json` on 27 December 2026.

- **Rebuild:** `npm run assets:blender -- --library NAME` writes the GLB, the index entry and `tools/blender/build/NAME.blend`.
- **`.blend` files** are kept locally and ignored by Git, because the Python source regenerates them.
- **Materials** use the shared city texture set (`<Layer>_<colour>`), so each landmark is one draw call.
- **Sources** for each landmark: [reference library](visual-research/landmark-reference-library.md).
- **Position** is local metres: x east, z south of the map origin; heading in radians.

| Asset | Version | Python source | Triangles | Materials | Size x × y × z (m) | Position x, z; heading | Known limits |
|---|---|---|---:|---:|---|---|---|
| `baltic` | 2.0.0 | `tools/blender/assets/quayside.py` | 7,316 | 25 | 105.0 × 42.1 × 55.7 | 987.9, 477.0; 2.872 | South wall left plain; banner abstract |
| `birds` | 1.0.0 | `tools/blender/assets/animals.py` | see below | 1 | 1.2 × 0.6 × 0.4 | placed per instance | Feathers are plain colour; wings bend at two joints |
| `castle_keep` | 2.0.0 | `tools/blender/assets/old_town.py` | 4,144 | 8 | 23.8 × 21.2 × 38.5 | 162.4, 539.6; -3.141 | Openings placed by eye |
| `cathedral` | 2.0.0 | `tools/blender/assets/old_town.py` | 17,252 | 9 | 79.4 × 42.1 × 62.1 | 109.6, 400.7; 2.849 | No text source read; tracery simplified |
| `central_station` | 1.0.0 | `tools/blender/assets/landmarks.py` | 18,896 | 20 | 289.8 × 132.4 × 18.9 | -275.1, 510.8; 2.828 | Rear walls plain; train shed simplified |
| `character` | 2.0.0 | `tools/blender/assets/character.py` | 2,572 | 1 | 0.6 × 0.5 × 1.8 | placed per instance | Original design; no facial animation |
| `civic_centre` | 1.0.0 | `tools/blender/assets/landmarks.py` | 9,630 | 9 | 139.8 × 137.3 × 67.4 | 121.3, -580.1; -1.604 | Council chamber and sculpture simplified |
| `dogs` | 1.0.0 | `tools/blender/assets/animals.py` | see below | 1 | 0.3 × 1.3 × 0.8 | placed per instance | Three breeds, simplified; no mouth movement |
| `glasshouse` | 2.0.0 | `tools/blender/assets/quayside.py` | 18,352 | 19 | 114.1 × 105.0 × 51.9 | 701.3, 661.5; -0.426 | Halls not modelled, so glass is opaque; panel pattern by eye |
| `greys_monument` | 2.0.0 | `tools/blender/assets/old_town.py` | 9,068 | 8 | 11.2 × 11.2 × 42.0 | -16.0, -15.8; 0.000 | Statue is a simplified figure; flute count assumed |
| `high_level_bridge` | 2.0.0 | `tools/blender/assets/bridges.py` | 44,208 | 12 | 409.2 × 16.4 × 40.6 | 273.6, 739.5; 0.925 | Road level from photo proportions; land spans simplified |
| `millennium_bridge` | 2.0.0 | `tools/blender/assets/bridges.py` | 8,180 | 7 | 134.1 × 76.4 × 53.5 | 842.5, 442.8; 1.196 | Fixed in the lowered position |
| `people` | 1.0.0 | `tools/blender/assets/people.py` | see below | 1 | 0.6 × 0.5 × 1.8 | placed per instance | Adults only; no fingers or facial animation |
| `props` | 2.0.0 | `tools/blender/assets/props.py` | 12,028 | 1 | 11.6 × 11.0 × 13.9 | placed per instance | Generic designs, not surveyed items; tree species are an artistic mix |
| `swing_bridge` | 2.0.0 | `tools/blender/assets/bridges.py` | 24,554 | 19 | 206.0 × 176.4 × 25.5 | 337.2, 688.6; -2.214 | Does not move; machinery simplified |
| `theatre_royal` | 1.0.0 | `tools/blender/assets/landmarks.py` | 5,754 | 10 | 37.9 × 76.5 × 22.1 | 39.5, 103.5; 1.268 | Rear and side walls plain |
| `tyne_bridge` | 2.0.0 | `tools/blender/assets/bridges.py` | 30,932 | 18 | 402.9 × 34.0 × 63.5 | 441.8, 636.1; 1.035 | Panel count and approach columns estimated |

## People and animals (stage 4)

Original models, built by `npm run assets:blender -- --library people dogs birds`. No outside assets. Origin at the ground between the feet; facing +Y in Blender, −Z in the game. Colours come from palettes in `src/city/ambient/looks.ts`.

| File | Models | Detail levels (triangles) | Bones | Clips |
|---|---|---|---:|---|
| `people.glb` (2.7 MB) | `man_jacket`, `man_coat`, `man_hoodie`, `man_stout`, `man_tee`, `woman_coat`, `woman_jacket`, `woman_skirt`, `woman_puffer`, `woman_wide` | near 2,330–2,942; `_mid` 1,133–1,414; `far_man` 461, `far_woman` 616 | 15 | 17: `idle` `walk` `jog` `walk_phone` `walk_lead` `lead` `talk` `listen` `look` `phone` `photo` `rail` `sit` `sit_phone` `sit_talk` `sit_down` `stand_up` |
| `dogs.glb` (0.5 MB) | `labrador`, `terrier`, `spaniel` | near 1,344–1,420; `_mid` 390–430 | 16 | 5: `idle` `walk` `trot` `sniff` `sit` |
| `birds.glb` (0.3 MB) | `pigeon`, `gull` | near 736 and 632; `_mid` 256 | 11 | 5: `idle` `walk` `peck` `flap` `glide` |

Every model in a file shares its skeleton, so any clip works on any model in that file. The player's `character` has its own skeleton and clips; they are not interchangeable.
