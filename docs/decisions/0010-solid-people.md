# 0010: Solid people and dogs

Date: 27 December 2026. Status: implemented, awaiting owner review. Replaces "People are not physics bodies" in 0009.

- **One shape per person or dog, apart from the model.** Standing adults are vertical capsules. Seated people and dogs are upright boxes with rounded edges, because a capsule around either would be far too wide.
- **Their own registry in `Physics`**, keyed by an id that is never reused. Street furniture is thrown away and remade as the player moves; people are not touched by that.
- **Fixed bodies, placed again every fixed step, instead of kinematic ones.** Kinematic bodies were built and tested first. Rapier's character controller treats them as moving floors: people walking past dragged the player along, and the player could not step back from somebody they touched.
- **Life, then colliders, then the player, 60 times a second.** People are simulated 20 times a second and drawn in between, so their colliders use the drawn position, not the simulated one.
- **The world steps before the player's query, not after.** Rapier's queries only see bodies where the last step left them. There is still one step per update.
- **Nobody may move into the player.** The controller only stops the player's own movement, so whoever would walk into them is held at 3 cm.
- **The camera and the ground probe ignore people**, so the view does not jump when somebody walks behind.
- **Solid from 12 m, until 15 m.** At a run towards a jogger that is more than a second's notice.
