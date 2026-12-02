# Mobile replay viewer (2D + 3D)

A phone-first player for real Dota 2 replays. It plays like a video (play/pause, scrubber, 1–16×, jump to the
next fight) and everything on screen can be tapped: heroes, fights, kills, casts. One tap switches the whole
match between the top-down map and a 3D view with the heroes' own models.

Personal tool. Map art, hero models and icons are © Valve; they are not in this repo (see below).

## What it shows
- Heroes at 3 samples/s (position, facing, HP, mana, level, net worth), interpolated between samples.
- Every ability and item cast from the combat log: a ring sized to the spell's radius, a label, and a line to
  the target hero. Ultimates are highlighted in the feed and on the map.
- Kills, towers/barracks/ancients, Roshan, Aegis, Tormentor, wards, lane creeps and neutrals.
- Fights: kills chained within 25 s and 3000 units. "Next fight" skips straight to them.
- Fog of war per team (optional), **approximate**: vision radius by hero (day/night), wards, buildings and lane
  creeps, blocked only by higher ground. Trees, smoke, invisibility and spell vision are not modelled.
- 3D: the 2D backdrop draped over the map's elevation grid, trees as instanced cones, buildings and creeps as
  simple shapes, heroes as real models with idle/run/attack/cast/die. Which animation plays is a guess from
  movement, casts, deaths and nearby enemies; the replay has no attack-frame data here.

## Size (match 9112853441)
- First load (2D): ~0.9 MB: 12 KB JS, 3 KB CSS, 685 KB match file, 174 KB map, 32 KB hero icons.
- 3D on first open: three.js chunk 171 KB, 10 hero models 81–124 KB each (1.03 MB), sharper map 614 KB.
- Everything under `/a/` and `/assets/` is immutable and cached by a service worker after the first view.

## Adding a replay
```
cd mobile
scripts/add-match.sh <match_id> [your steam id64]   # OpenDota lookup -> replay -> manta -> match file, icons, models
scripts/deploy.sh                                   # build and publish
```
Then open `/?m=<match_id>` or pick it on the Board tab. Valve keeps replays for about 1–2 weeks; if OpenDota
has not parsed the match yet the script asks it to and exits, run it again a few minutes later.

The heavy files live in `public/$VITE_ASSET_BASE` (git-ignored, path set in `.env.local`).

## Pipeline
- `parser/cmd/extract` (manta) with `-hero-every 10 -facing` for 3 Hz samples plus facing.
- `scripts/build_match.py` adds display names, spell radius, OpenDota player names and K/D/A, and fights.
- `scripts/bake_icons.py` turns the ability/item/hero pictures the match uses into small WebPs.
- `scripts/fetch_models.py` downloads hero glTFs from the public `Sqls1/dota2-models` dataset (exported with
  ValveResourceFormat) and picks the default item parts.
- `scripts/build-heroes.mjs` (glTF-Transform + meshoptimizer): merges body and parts onto one skeleton, keeps
  5 clips (idle, run, attack, cast, die) at 15 fps, drops morph targets/normal maps, simplifies to ~3k
  triangles, 256 px WebP colour textures, quantizes, meshopt-compresses, then gzip.
