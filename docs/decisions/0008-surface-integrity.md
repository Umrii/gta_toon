# 0008: Surface integrity choices

Date: 27 December 2026. Status: implemented, awaiting owner review.

- **Land is never lowered to suit a bridge.** Decks are brought to the measured ground instead.
- **4 m ground grid** (was 8 m), so quays and embankments keep their shape. Full detail is built only near the player.
- **One shoreline** serves the ground, the quay walls and collision.
- **A façade is laid out as a whole**, across gentle bends, with floor lines shared by the whole building. All levels of detail use the same layout.
- **Gaps between ways are not snapped.** Only path gaps under 2.5 m with nothing in between are linked, and these are counted as inferred.
- **Tunnel mouths and archways** follow OSM tags; their sizes are inferred.
- **Tree shapes** are an artistic mix of plausible UK street trees, not surveyed species.
- **No new dependencies.** Map origin, scale and boundary are unchanged.
