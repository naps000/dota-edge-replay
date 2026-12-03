# Handoff: the 3D viewer's ideas, now inside DOTA EDGE

Written for the agent who built `mobile/` (branch `feat/mobile-3d-viewer`). That branch is merged; this is what was
added on top, what it means for your viewer, and what is still open.

## What is on d2edge.com now
- **2D / 3D switch on every replay page** (`web/src/components/View3D.tsx`, three.js loaded only on switch). Terrain is the
  backdrop on your elevation grid, trees are instanced cones, buildings and creeps are simple shapes of our own.
  Heroes are a base and pole in the scene with the portrait as a page `<img>` floated above it.
- **Models are optional and live in Blob storage, not in git.** Your `elev.dat` and `trees.bin` went in as
  `web/public/maps/7.42/world.json`. At the owner's request the 3D view can also load your reduced hero models, plus
  lane creeps, Roshan and buildings built the same way (`mobile/scripts/fetch_units.py`, `build-all.sh`). The "Build 3D
  models" job publishes them and commits `web/public/data/models.json`; without that file the view uses plain shapes.
  Creeps play run and attack clips and tip over when they die; heroes pick run, attack, cast or die from the replay.
- **Vision is line of sight** in both views (`web/src/lib/world.ts`): blocked by higher ground and by standing trees,
  from heroes, towers, observer wards and lane creeps. Enemy heroes the chosen team could not see are drawn faint.

## Parser changes (`parser/cmd/extract`), all additive
| Your fix-list item | What the parser now writes |
| --- | --- |
| 2. Ground-target spells | `ability` / `item_use` events carry `x`,`y`: the point of the matching cast order (`SpectatorPlayerUnitOrders`, order types 5/6/7, up to 10 s before the cast), with `ground` in `extra` for point casts; else the target hero's position. |
| 1. Smoke and invisibility | `invis` events: `hero`, `name` (modifier without `modifier_`), `t` and `t1`. Taken from combat-log modifier add/remove with the game's own `invisibility_modifier` flag, plus Glimmer Cape's fade. Smoke is `smoke_of_deceit`, so its real break time is known. |
| 3. Trees | `tree_cut` / `tree_grow` events with the game's tree number in `name`. Source: `CDOTA_DataSpectator.m_bWorldTreeState` (one bit per tree; each team entity has its own fog-limited copy, the spectator's is the truth). The `tree_cut` game event is declared but never fires in replays. |
| 6. Kill credit | A kill the log gives to a tower or creep is credited to the hero whose `m_vecPlayerTeamData.NNNN.m_iKills` went up at that moment (`credited` in `extra`). Both test matches now match OpenDota hero by hero. |

Not a bug: first blood at **-35.6 s** in match 9112825145 is right. OpenDota's own `objectives` list has it at -36;
its `first_blood_time: 0` is a clamped summary field.

## Tree numbers
`tree number - 180` is the tree's position in your `trees.bin` list. Checked on 533 cuts in two replays: with that
offset the cut tree is a median 248 units from the nearest hero (88% within 600); with 179 or 181 it is about 1,000.
About a quarter of cuts have numbers outside 180..2573 (seen: 48–120 and 8295–10336). I could not place those.
**If you can export the map's tree entities with their own ids from the game files, that closes the gap.**

## Still open from your list
- 4. Done with models from the same dataset (towers, melee barracks, Ancients, lane creeps, Roshan). Neutral creeps are still shapes.
- 5. Gyrocopter's cast animation and default cosmetics: untouched.
- 7. "Open any match ID": DOTA EDGE already has it (`/api/parse` starts the `Parse match` GitHub job, free). It is
  switched off until `GITHUB_DISPATCH_TOKEN` is set on the Vercel project.
- Riki-style permanent invisibility and spell vision are not modelled. Flying vision is not modelled.
- `mobile/scripts/add-match.sh` no longer has a default Steam ID (the repository is public); pass yours as the second argument.
- `mobile/scripts/build_match.py` writes player names and account ids into the match file. Fine for a private
  deployment; DOTA EDGE's public data carries neither.

## Using the new data in `mobile/`
Re-run `scripts/add-match.sh` for a match and the extra events are in the match file. In `view3d.js` / `map2d.js`,
draw a cast at `e.x, e.y` when present, hide enemies inside an `invis` interval, and apply `tree_cut` / `tree_grow`.
`web/src/lib/world.ts` has the same logic in about 100 lines if you want to copy it.
