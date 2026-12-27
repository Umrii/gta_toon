# 0004: Procedural building generator (Stage 1 visual prototype)

**Date:** 18 November 2026
**Status:** Proposed. Prototype area only, awaiting owner review.

## Context

The Phase 1 preview extrudes every OSM footprint and paints windows onto a canvas texture. Up close it
reads as boxes. The owner supplied two gameplay recordings as the visual target:
- **Recording 2026-11-18 052830.mp4** (Fog City)
- **Recording 2026-11-18 052945.mp4** (Fog City)

From those recordings, the target is real façade depth:
- recessed windows with painted frames;
- sills and lintels;
- string courses and cornices;
- framed doors;
- per-building colour.

The architecture must stay recognisably Newcastle.

## Decision

1. **New module `src/city/buildings/`.** It contains a reusable generator that takes the existing
   runtime records. Those records already carry:
   - the OSM footprint rings;
   - height and its source and confidence;
   - level count, type, material and shop flag;
   - the roof spec.

   The map data is not regenerated.
2. **Façades are built along each original footprint edge.**
   - Openings are real holes in the wall. Each has reveals as deep as the wall's thickness, with glass
     or a door leaf at the back.
   - All relief projects outward from the footprint line: architraves, sills, cornices, fascias and
     pilasters. The most it projects is a cornice depth (0.55 m).
   - Unit tests check that wall geometry stays on or inside the footprint and that façade normals face
     outward.
3. **Storeys are fitted to the recorded height.**
   - The level count is used when it gives a storey height of 2.6–5.2 m; otherwise the profile's
     typical storey height is used.
   - The ground floor starts at street level, sampled from the terrain 1.5 m in front of each frontage
     unit, so doors follow the slope of Grey Street.
   - Heights and their provenance are unchanged.
4. **Frontage units.** OSM maps most Grainger Town blocks as one outline, so each façade edge is
   divided into units of 3–6 bays (deterministic). Each unit varies:
   - stone tint and joinery colour;
   - pilasters and balustrade;
   - pedimented first-floor windows;
   - shop versus entrance.

   Pilaster strips mark the unit boundaries. This is a visual heuristic, not a survey of plot
   boundaries.
5. **Party walls.** An edge is a party wall when probes just outside it fall inside another building.
   It gets a blank wall: no openings and no cornice.
6. **Four architectural profiles** (`profiles.ts`) are chosen from metadata in a fixed order:
   1. glass, concrete or metal material, or height over 40 m → Modern Infill;
   2. `building=retail`, `commercial` and similar types → Retail Shopfront (the upper floors keep the
      recorded material);
   3. brick → Victorian Brick;
   4. stone → Grainger Classical.

   The reason for each choice is reported per building. A development-only override
   (`?profile=<id>`) exists for visual QA.
7. **Rendering:**
   - **Merged geometry:** walls with openings, trim, doors, shopfronts and roofs are merged into one
     buffer per material: four wall materials, trim, paint, glass, metal and roof.
   - **Instanced windows:** windows are instanced kits (stone surround, painted sash with glazing bars,
     glass) with per-instance colour.
   - **Shared materials:** one palette is shared.
   - **Textures:** wall textures are small procedural canvases with no windows painted in.
   - **Determinism:** all variation is seeded from the OSM id.
8. **Roofs:**
   - OSM-tagged pitched roofs reuse the Phase 1 roof code, now exported as `emitPitchedRoof`.
   - Untagged buildings get a flat roof behind a parapet, with coping and chimney stacks.
   - No roof shape is invented.
9. **Scope:** only buildings whose footprint centroid lies in `config.map.procedural.area` use the
   generator. That area is Grey's Monument, upper Grey Street, Blackett Street and the Pilgrim Street
   corner: 13 OSM buildings. Everything else keeps the Phase 1 extrusion.

## Consequences

- **Cost:** the prototype adds about 255k triangles (70k merged and 185k instanced) and 25 draw calls
  with shadows. Frame time rises by about 3–5 ms on Intel Iris Xe.
  - Instancing keeps window memory to about 0.4 MB; merging the same windows would be about 31 MB.
  - Extending the generator city-wide will need distance LOD and spatial chunking, because merged
    meshes and instanced batches are not culled per building today.
- **Provenance:** profile, wall material and detailing are heuristic and labelled as such. They are not
  facts about individual buildings.
- **Roof code:** the Phase 1 builder's roof code moved to exported functions with unchanged behaviour.
  The existing tests still pass.
