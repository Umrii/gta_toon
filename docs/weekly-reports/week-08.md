# Progress report: 27 December 2026 (stage 3)

**Objective:** make the city look like Newcastle and Gateshead (visual reconstruction).

**Completed**
- Six priority landmarks rebuilt; High Level Bridge, cathedral and Castle Keep added.
- River, quays, trees, ground, roofs, façades, materials, character and lighting reworked.
- Research library, asset register and before/after screenshots.
- 60 fps kept in all six baseline views.
- City map on `M` with the player's position, street and landmark names, zoom and pan.

**Fixed:** invisible floor at the river edge; reset loop when dropped over the river; a building through the High Level Bridge.

**Open:** classification evidence, Quayside and Northumberland Street buildings, slower loading. See `docs/reviews/stage-3-visual-reconstruction.md`. Time spent: not measured.

**Next:** owner review.

## Stage 3.1, same day: world quality

**Objective:** correct geometry, façade, road and tree defects in the existing city.

**Completed**
- Millennium Bridge pit fixed at its cause; three bridges walked in both directions.
- Buildings with façade defects down from 1,331 to 31.
- No drawn road or path is without a surface; tunnel mouths and archways added.
- Five new tree shapes.
- 16 new game tests, and new Python tests for streets, decks and shoreline.

**Cost:** 60 fps kept; loading about 1.5 s slower.

**Open:** listed in `docs/reviews/stage-3-1-world-quality-audit.md`. Time spent: not measured.
