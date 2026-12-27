# Stage 4.1: solid people and dogs

27 December 2026. Decision: [0010](../decisions/0010-solid-people.md).

## Result

The player can no longer walk through people or dogs. Each one near the player has a collision body that moves, turns, sits and stands with the model. People step aside for the player where there is room, and turn back where there is not.

| Before (colliders switched off) | After |
|---|---|
| ![before](../assets/stage-4-1/01-before-colliders-off.jpg) | ![after](../assets/stage-4-1/02-after-blocked.jpg) |

## Collision bodies

Measured on the posed models at scale 1, with arms, tail and lead left out. Each body scales with its model.

| Who | Shape | Size |
|---|---|---|
| Standing or walking adult | Vertical capsule | Radius 0.27 m, 1.8 m tall (half-height 0.63 m plus the round ends) |
| Seated adult | Rounded box over seat and knees | 0.50 m wide, 0.74 m front to back, 1.45 m tall |
| Labrador | Rounded box along its heading | 0.32 × 0.94 m, 0.8 m tall |
| Spaniel, terrier | The same, smaller | At least 0.62 m tall, so the player cannot step over them |
| Birds | None | Pigeons walk or fly away, as before |

Sitting down and getting up blends from one shape to the other over the 1.3 s of the animation.

## How people react

- Somebody walking passes on the nearer side with room, about 0.78 m away, or 0.64 m where it is tight.
- With no room they wait 3.5 s, then turn round and go another way.
- Somebody standing about steps off the player's line, then returns.
- A sitter waits to get up while the player stands against their knees.
- A dog moves out of the player's way. Its owner waits if it cannot get past.
- Nobody steps into a wall or street furniture to make way.

## Defects found and fixed on the way

| Defect | Fix |
|---|---|
| People passing dragged the player along, and the player could not step back from somebody they touched | Fixed bodies placed each step, see 0010 |
| Pushing against a lamp post slowly sank the player into the ground, by up to 25 cm. This was there before stage 4.1 | The floor under the player is now a limit |
| Somebody who met the player at the start of their route froze there | They sidestep or take another route |
| People turned back on footways where they could pass | Tighter passing distance |

## Browser checks

In the running game (development build, Chrome), reading distances from the physics engine. "Closest" is the free space between the two bodies; below zero would be an overlap.

| Situation | Result |
|---|---|
| 1. Walk into somebody standing | Blocked. Closest 3 cm. Can step back at once |
| 2. Somebody walking towards the player | 5 of 5 meetings blocked at 3 cm |
| 3. Walk into somebody seated | Blocked at the knees. Closest 3 cm. Can step back at once |
| 4. Walk into a dog | Blocked. Closest 4.5 cm |
| 5. Beside a dog walker for 20 s | Never closer than 74 cm; the dog walked and sniffed |
| 6. Through a group of three | Went round them. Closest 13 cm |
| 7. Narrow footway on Grey Street (1.9 m) | Walked its 38 m. Closest 17 cm |
| 8. Go 500 m away and return, three times | No body left behind, none doubled |

City view removes every body. Pausing leaves them exactly where they are. The production build loads and runs without errors, but contact was not tested in it.

![Seated](../assets/stage-4-1/04-seated-colliders.jpg)
![Dog and owner](../assets/stage-4-1/05-dog-and-owner-colliders.jpg)

## Automated tests

`npm test`: 138 passed, 35 of them new, in `tests/unit/collision.test.ts`. They use the real physics engine and the real walkers in the same order as the game. With the colliders switched off, 19 of the 30 tests written by then failed, so they do detect the fault. `npm run build` passes.

A separate simulation had a player stand still in streets from 1.0 to 3.0 m wide, for 469 meetings. No body overlapped the player, the player moved at most 2 cm, and nobody was stuck. The longest stay beside the player was 10 s, in streets under 1.5 m wide.

## Performance

Running four busy routes, medium quality, i7-1185G7. Two runs each; 95th percentile frame time in ms.

| Route | Colliders on | Colliders off |
|---|---|---|
| Northumberland Street | 18.9, 18.7 | 18.7, 19.1 |
| Grey Street | 18.8, 18.3 | 18.5, 18.6 |
| Quayside | 21.9, 23.3 | 23.3, 22.0 |
| Millennium Bridge | 20.3, 19.6 | 19.8, 20.5 |

The difference is within the variation between runs. No frame took longer than 33 ms. Direct cost with four bodies nearby: about 0.2 ms per fixed step.

## Debug view

`C` in the development build now also shows the player (cyan), people (pink), dogs (lime) and street furniture (white), read back from the physics engine. Nothing is created until it is first opened.

`tools/diagnostics/solid-people.page.js` holds the helpers used for the browser checks.

## Known limits

- **Jumping onto a dog or person:** the player does not stand on them. The two overlap briefly (14 cm at most in the checks) and then move apart.
- **Hands, feet, tails and leads are not solid**, so a swinging hand can touch the player. The player can step across a lead.
- **People and dogs are solid to the player only.** They still avoid each other by steering, as in stage 4.
- **A narrow gap can be blocked for a few seconds** until the other person turns back.
