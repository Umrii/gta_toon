# 0006: Streamed city, LiDAR-first heights and Blender landmarks

Date: 27 December 2026. Status: implemented, awaiting owner review.

## Heights
Phase 1 used OSM storeys x an assumed storey height ahead of LiDAR. That is now reversed where both exist
(`massing.heights.prefer_lidar_when_levels_agree`), because a storey count times an assumption is weaker
evidence than a measured surface. Order: OSM `height` tag, LiDAR, storeys, building-type default. Exceptions:
storeys win under bridges (LiDAR sees the deck) and where they far exceed LiDAR (probably built after the
2000-2022 surveys). Every building stores its source, confidence and reason.
LiDAR heights are interpreted per building and are not surveyed heights.

## Origin
The origin is **unchanged**. It is the configured point (E 424878.42, N 564410.20), labelled Grey's Monument,
but it is not the monument itself:

| Source | Local x, z (m) |
|---|---|
| Origin | 0, 0 |
| OSM monument outline | -16.0, -15.8 (22.4 m away) |
| Historic England list entry 1329931 | -17.4, -14.8 |

Two independent sources agree, so the monument model stands at the mapped position. Moving the origin would shift
every coordinate for no visible gain.

## Rendering
- 128 m chunks with near, mid and far levels; geometry is built in web workers and cached.
- One shared material with a texture array for the whole city, so a view takes 14 to 41 draw calls.
- Shadows are cached and redrawn only when needed. The player has a cheap projected shadow.
- Low, medium and high quality set the distances. Medium is the default.

## Landmarks
Eight Blender models replace the generic volumes listed in `data/configs/landmarks.json`. They are placed from OSM
geometry. Published dimensions are used where known; the rest is interpretation. They are not measured surveys.

## Physics
Rapier 0.19.3 with fixed trimesh colliders for chunks near the player, and a capsule character controller.

## Consequences
- Several earlier modules are superseded but still on disk, excluded from the build in `tsconfig.json`, pending the
  owner's decision to delete them.
- `?asset=grainger` city staging was dropped; the asset is in the gallery (`?scene=assets`, key `g`).
