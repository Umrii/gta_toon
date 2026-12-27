# 0005: Blender asset pipeline (proof of concept)

**Date:** 19 November 2026
**Status:** Proposed, awaiting owner review.

## Context

The procedural generator (decision 0004) covers every OSM footprint, but its detail is limited to what
can be built per edge at runtime. Hero landmarks and especially convincing frontages need hand-directed
modelling. The owner asked for Blender to be introduced as an offline tool, without changing the
engine or replacing the generator.

## Decision

1. **Blender 4.5 LTS**, installed with winget (approved by the owner on 19 November 2026), run headless
   through `npm run assets:blender`. Assets are Python scripts, not hand-edited `.blend` files, so they
   are reviewable, diffable and byte-for-byte reproducible.
2. **Scripts and outputs:**
   - The library and asset scripts live in `tools/blender/`.
   - Generated intermediates go to `tools/blender/build/` (ignored by Git).
   - Game assets go to `public/assets/blender/*.glb` (committed: original work, small).
   - Evidence goes to `docs/assets/blender/<asset>/`.
3. **GLB, plainly encoded:** JPEG textures (albedo, normal, ORM) and no Draco or meshopt compression.
   The existing `GLTFLoader` needs no decoders, and the first asset is 1.2 MB. Compression can be added
   later behind `DRACOLoader` if asset sizes grow.
4. **Asset conventions:**
   - metres, origin at the pavement-level centre of the front façade;
   - front facing +Z in Three.js;
   - one mesh per material;
   - identity transforms;
   - provenance in glTF `extras`.
5. **Integration without touching map data:**
   - `src/city/assets/GltfAsset.ts` loads the assets.
   - `?scene=assets` compares the asset with the generator and the Phase 1 extrusion under identical
     lighting. It reuses `NewcastleScene` with synthetic flat data, so no rendering code was duplicated
     or refactored.
   - `?asset=grainger` stages the asset at one configured open site in the city, for inspection only.

## Consequences

- **Roles:** Blender assets are fixed designs. They do not adapt to OSM footprints, so they suit hero
  landmarks and reusable kit parts, not the bulk of the city. The generator remains the default.
- **Cost:** one asset costs 9 draw calls (18 with shadows), 13.6k triangles and about 2.6–3.8 ms per
  frame at close range on Iris Xe, versus about 2.2 ms for the generator's version of the same unit.
  GPU texture memory is about 29 MB: three 1024² and nine 512² textures, RGBA8 with mipmaps. This is
  the main scaling concern. KTX2/Basis compression (Three's `KTX2Loader` is available) would be the
  first step if more assets follow.
- **New dependency:** a developer machine needs Blender 4.5 to regenerate assets. The committed GLB
  means the game itself does not.
- **Next step:** reuse the same library to export kit parts from Blender (sash windows, capitals,
  balusters) for the generator to instance. That would combine Blender detail with footprint-driven
  placement.
