# Handoff: the 3D replay view

For the agent taking over the 3D replay view on DOTA EDGE (d2edge.com). Everything described here is on `main`.
Read this first, then `web/src/components/View3D.tsx`.

## What it is

The replay page (`/match/<id>`) has a 2D map and a 3D view (the `2D | 3D` switch on the map). The 3D view is meant to
be watched like a match: HUD, auto camera, animated models, spell and attack effects, sound, full screen on phones.

| Piece | File | What it does |
|---|---|---|
| Replay engine | `web/src/lib/engine.ts` | Turns the parsed match into the state of every unit at any time: smooth hero paths (blinks and teleports stay jumps), facing, action (idle, run, attack, cast, dead), the ability being cast, invisibility, last hits matched to the creep that died, creep facing and targets. Built once per match; `at(t)` allocates nothing. |
| Director | `web/src/lib/director.ts` | Where the auto camera looks each second: kills (arrives early), Roshan, buildings, the Ancient, otherwise the busiest hero. |
| Scene | `web/src/components/View3D.tsx` | three.js scene: terrain from the map picture on real ground heights, water, trees that fall and regrow, models, shots, sparks, cast icons, gold and damage numbers, camera. Draws only what the engine reports and skips frames when nothing changes. |
| Hero lock | `View3D.tsx` (`lock`), button in `Hud3D.tsx` | Camera stays on one hero; dragging does not break it. Tap a portrait to switch hero. With no hero picked it takes the one the director is watching. While the hero is dead it watches the action until the respawn. Unpicking the hero, the minimap or Auto ends it. |
| Signature spells | `web/src/lib/signature.ts`, drawn in `View3D.tsx` | About 90 well-known spells get an effect at their real radius and duration: standing domes (Chronosphere, Black Hole), shockwaves (Ravage, Echo Slam), channelled storms (Freezing Field, Epicenter), beams (Laguna Blade, Finger), Thundergod's Wrath on every enemy. Add a spell by adding one line to the table. Radii and durations were written from memory of the game, not read from game files: check any that look wrong. |
| Look and feel | `View3D.tsx` | Closer camera (about 3500 x 2000 of the map on screen), lit ground with tree shade baked into a canvas, sun shadows that follow the camera, a rim light on models, round broadleaf trees (Radiant) and red-brown autumn trees (Dire, side read from the map picture), glowing ring/beam/dome textures, bloom and a vignette. Desktops get shadows and bloom; phones do not; a desktop under ~35 fps drops bloom, then shadows. `?gfx=high` / `?gfx=low` force a tier, `?debug3d` puts the scene on `window.__v3d`. Animation time is replay time, so 2x/4x replays keep legs in step. |
| Atmosphere | `View3D.tsx` | Level-up flash with a chime, fireflies on the Radiant half and embers on the Dire half, day and night changing over ten seconds with the lights turning blue. |
| Trees | `View3D.tsx` (`treeKinds`), `fetch_units.py` (`tree_*`) | The game's own tree models (oaks and a pine for the Radiant half, three bare trees for the Dire half), instanced. Until `tree_*` appears in `models.json` the view falls back to drawn crowns with a painted leaf pattern. **Publishing them needs one more run of the Build 3D models job** (heroes box: `largo`, which also publishes Largo). |
| HUD | `web/src/components/Hud3D.tsx` | Top bar (teams, score, clock, net worth lead, respawn timers), kill feed, banners, selected hero panel, minimap, play controls. Styles are at the end of `web/src/app/globals.css`. |
| Sound | `web/src/lib/sfx.ts` | Effects synthesised in the browser. No game audio is used. |
| World | `web/src/lib/world.ts`, `web/public/maps/7.42/world.json` | Ground heights, trees, line-of-sight vision. Only patch 7.42 is measured; other patches get no 3D switch. |

## Models

The models are Valve's art, taken from a public export of the game files (`Sqls1/dota2-models` on Hugging Face). They
are **never committed to git**. They are built on demand and stored in Vercel Blob; the site reads
`web/public/data/models.json` (`{base, heroes[], units[]}`) to know what exists. Without that file the view shows
plain stand-in shapes, which is what the live site shows until the job below has run.

- Build scripts: `mobile/scripts/build-all.sh` (entry point), `fetch_models.py` (heroes), `fetch_units.py` (creeps,
  couriers, Roshan, buildings), `build-heroes.mjs` (shrinks, merges item parts, picks animation clips).
- Each model is a gzipped glTF (`<name>.glbz`), facing +Z, with clips named `idle`, `run`, `attack`, `die`, `cast`, and
  `cast1`..`cast6` (one per ability slot, where the model has that animation).
- `web/public/data/unit-models.json` is the game's own unit table (`npc_units.txt`) cut down to neutral creeps and
  the Tormentor: `units` maps a unit name to `[model key, ModelScale]`, `models` maps a model key to its path in the
  dataset. `fetch_units.py` builds from `models`; the viewer picks a model from `units` by the creep's unit name and
  fetches it the first time one comes near the camera. Regenerate it when a patch adds or changes neutral creeps.
- `web/public/data/cast-slots.json` maps an ability name to its slot (1..6), generated from the public
  `odota/dotaconstants` `hero_abilities.json`. Regenerate it when a patch adds or moves abilities:
  for each hero, `slot = index in abilities + 1`, skipping `generic_hidden`, first six only.
- Publishing: GitHub → Actions → **Build 3D models** → Run workflow on `main`, heroes box empty for all. It uploads to
  Blob (`models/v1/`) with the repo's `BLOB_READ_WRITE_TOKEN` secret, commits the manifest to `main`, and that commit
  deploys the site. A run with hero names adds to what is already published.

### What a full build produces (checked locally, not yet published)

Built end to end in a scratch directory: 126 of 127 heroes and 67 units (6 lane creeps, 51 neutral creep models,
2 flying couriers, Roshan, the Tormentor, 2 towers, 2 barracks, 2 Ancients), about 20 MB gzipped in total.

- Clips per hero: `idle` 126, `run` / `attack` / `die` 125, `cast1` 103, `cast2` 86, `cast3` 73, `cast4` 97,
  `cast5` 51, `cast6` 23. Where a slot has no clip the viewer falls back to `cast`, then to the first numbered one.
- **Largo** is filed as `bard` (`bard_frog_base`); mapped in `fetch_models.py`. **Phoenix** has only `idle` in the dataset, so it glides without moving its wings.
- Gyrocopter, Razor and Undying name their spell animations their own way; `pickClips` in `build-heroes.mjs` has a
  fallback for that, so they have one `cast` each.
- Two bugs that would have failed the GitHub job were fixed here: the report file was named after every hero (too
  long for a file name), and Ancient Apparition was filed under buildings because its name starts with "ancient".


### Testing models locally (never commit these)

```
WORK=/tmp/w mobile/scripts/build-all.sh web/public/models-dev treant lycan     # or no names for everything
cd web && python3 -c "import json;m=json.load(open('public/models-dev/manifest.json'));json.dump({'base':'/models-dev/','heroes':m['heroes'],'units':m['units']},open('public/data/models.json','w'))"
npm run build && npx next start -p 8765      # then open /match/<id> and switch to 3D
rm public/data/models.json                   # REQUIRED before committing: this file must only come from the workflow
```

`web/public/models-dev/` is git-ignored. Headless Chromium needs
`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` to render WebGL.

## Checks

```
cd web && npx tsc --noEmit -p .
cd web && npm run check:engine -- 60       # engine over 60 replays: bad positions, slides, spins, stuck actions, last-hit match rate
cd web && npm run check:explain            # the "Why?" cards (unrelated to 3D, but shares the data)
cd parser && go vet ./... && go test ./...
```

## What the data gives, and what is inferred

Recorded in the replay and shown exactly: hero positions once a second, health, mana, level, items, kills, ability
casts with where they were aimed (newer parses), invisibility and smoke intervals, trees cut and regrown, wards,
building deaths, creep positions every 2 seconds with unit names, last-hit and deny counts.

Inferred, so treat as approximate: which creep a last hit killed (nearest creep that vanished beside the hero in that
second; about 86% are matched), attack swings (a hero is shown attacking when something in reach is losing health),
what a tower shoots at (nearest enemy), exact timing of anything between samples.

## Open work, in the order that would help most

1. **Run the models job** (above) if `web/public/data/models.json` is not on `main` yet, then look at a few matches on
   the live site, on a real phone too. Nothing has been checked on a real device, and the sound has never been heard:
   the test browser has no audio.
2. **Couriers.** The parser now records couriers (`CDOTA_Unit_Courier`, unit name `npc_dota_courier`, with team) in
   the creep layer, the 2D map draws them as small diamonds and the 3D view has courier models. Replays ingested
   before this change have no couriers: they appear as matches are re-parsed or newly ingested. If you want them
   everywhere, re-run the ingest for the existing index. Couriers always use the winged model (the replay data does
   not say when a courier starts flying, and they fly for nearly the whole match). Not yet seen in the 3D view on
   a real match: the parser output and the models were each checked on their own.
3. **Neutral creeps and the Tormentor** have models (see `unit-models.json` above). Lycan's wolves and other
   summoned units are still drawn as lane creeps of their team.
4. **Spell effects** outside the signature table are still generic (a shot, a ring, a pillar and sparks coloured by the
   ability's name). The signature effects are built from rings, domes, pillars and sparks; none uses the game's own
   particle art.
5. **Largo** is in the dataset as `models/heroes/bard/bard_frog_base` (plus lute and clothes as separate parts); `fetch_models.py` now maps it. Run the models job with `largo` once this is on `main` to publish it.
6. **Destroyed buildings** leave plain flat rubble. **Lane waves** clump at the default zoom. **Map edge:** pale slabs
   on the border cliffs. These came from an outside review and were not fixed.
7. **Tree cuts:** about a quarter of cut trees are not matched to a tree on the map (the id mapping `id − 180` covers
   ids 180..2573 only).
8. **Other patches:** `world.json` exists only for 7.42. A new map needs new ground heights and tree positions.

## Rules that must keep holding

- No Valve models, textures or audio in git. Models go to Blob through the workflow only.
- No Steam ids, account ids or player names in published data.
- `web/public/data/models.json` on `main` is written only by the workflow.
- The daily ingest and the stats pages belong to the data pipeline (`pipeline/`, `docs/DATASET.md`,
  `docs/HANDOFF-opendota.md`); this view only reads what they publish.
