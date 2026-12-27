# 0009: Ambient life choices

Date: 27 December 2026. Status: implemented, awaiting owner review.

- **People walk on lines, not on a navigation mesh.** The map pipeline turns the existing OSM ways and drawn surfaces into a compact network (`pedestrian.json`). It also stores how much clear paving there is each side of every line, so people can spread out and dodge without leaving it.
- **Skinned instancing instead of `SkeletonUtils.clone`.** All clips are baked once into a texture, and each figure picks its own clip, frame and blend. This keeps animation separate for every person while drawing each model once. Cloned skeletons would need a draw call and a bone update per person.
- **People are not physics bodies.** Replaced the same day by [0010](0010-solid-people.md): people and dogs near the player are now solid.
- **The same residents, moved along.** Who uses each stretch of street is fixed by a seed. Where they are along it changes every ten minutes, so reloading soon gives the same scene and a later visit a different one. `?lifeseed=1` fixes both.
- **Nobody appears close by in view.** People enter out of sight or at the edge of the populated area and walk in. After a jump of more than 60 m the new place is filled at once.
- **Only real benches seat people.** 287 of the 363 mapped benches can be reached; the others stay empty.
- **Densities are planning choices.** They follow street type and the brief, not footfall counts.
- **Shadows of people are a cheap projected shape**, because the city's shadow map is only redrawn when the viewer moves on.
- **No new dependencies.** Map origin, scale and boundary are unchanged.
