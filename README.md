# DOTA EDGE Replay Studio

An open-source, **non-commercial** 2D replay engine for Dota 2. It turns Valve replay files into compact
per-match JSON and plays them back in the browser on an interactive map: hero movement, lane and neutral creeps,
Roshan and Tormentors, wards, inventories, net worth and XP graphs, and a kill/objective feed.

> **Not affiliated with Valve.** Dota 2, its map, hero and item art, and its trademarks are property of
> Valve Corporation. This is a fan project for learning and analysis. See [Legal & credits](#legal--credits).

## Features
- **Replay-accurate positions** for all 10 heroes (1 Hz, interpolated), lane/neutral/siege creeps, Roshan and Tormentors (0.5 Hz).
- **Map layers** you can toggle: map image, buildings & objectives, neutral camps, creeps, wards (obs/sentry with lifetimes), 15 s trails, kill markers, hero labels.
- **Synced net worth / XP advantage chart** under the timeline. Click it to seek.
- **Per-hero panel**: level, HP/mana, net worth, LH/DN, 6 item slots plus the neutral item, all at the current time.
- **Kill & objective feed** (kills, towers/barracks/ancient, Roshan, Aegis, Tormentor). Click an event to jump to 5 s before it.
- **Share links**: `?t=<seconds>` is kept in the URL while paused, and the "Share link" button copies it.
- Zoom (mouse wheel), pan (drag), reset (double-click), ←/→ to step ±5 s (Shift for ±30 s), Space to play/pause.

## Architecture
```
OpenDota API (cluster, replay_salt, patch) ──► Valve replay CDN (.dem, zstd or bzip2)
          │                                         │
          ▼                                         ▼
 pipeline/build_matches.py ──► parser/cmd/decompress ──► parser/cmd/extract (Go + dotabuff/manta)
                                                         │  entities: heroes, creeps, wards, buildings,
                                                         │  objectives, items, per-player gold/XP
                                                         │  combat log: kills, purchases, abilities, items,
                                                         │  Roshan/Tormentor, buildings; chat events: Aegis
                                                         ▼
                          web/public/data/matches/<id>.json.gz  +  web/public/data/index.json
                                                         │
                                                         ▼
                 web/ (Next.js, static export) ── canvas 2D renderer + chart, gunzipped in the browser
```

- **Parser** (`parser/`): Go 1.2x, `github.com/dotabuff/manta` v1.5.2. A full 40-minute 7.42 replay parses in about 1 to 3 s.
  - Coordinates: `world = cell*128 + vec − 16384` (CBodyComponent).
  - Time: `(tick − pausedTicks)/30 + offset − m_flGameStartTime`. The offset is the median calibration against combat-log timestamps.
  - Player ids: chat events and assist lists use compact ids (0–9), while entities carry `m_iPlayerID = 2×id` in current replays. The extractor detects this.
- **Data format** (schema 2, see `web/src/lib/types.ts`): columnar hero series (`x, y, hp, max_hp, mana, max_mana, level, alive, net_worth, gold, xp, lh, dn`).
  It also holds creep rows `[unit_type_idx, team, x, y, hp%]`, static map entities, wards, events and inventory change lists.
  A match is about 0.5–1.1 MB gzipped.
- **Web** (`web/`): Next.js 16 static export (`output: "export"`). Each match page is pre-rendered from `index.json`, and the JSON is fetched and gunzipped in the browser.

## Map handling (patch-versioned)
Positions never depend on a map image. They come straight from the replay. On top of that:
- **View bounds** come from the replay itself: `CDOTACameraBounds` ∪ observed unit extents ∪ static entities. There is no hard-coded ±8192.
  For 7.42 the camera bounds are x −8448…8448, y −9472…8448.
- **Static map entities** are read from each replay: towers, barracks, ancients, fountains, shops, outposts, watchers (lanterns), lotus pools,
  wisdom shrines, Twin Gates, neutral camps (spawners), neutral stashes, Roshan pits (`roshan_location_1/2`) and Tormentor spots (`miniboss_location_1/2`).
  Roshan's live position is sampled too, so the day/night pit switch shows up.
- **Backdrops** are configured per patch in `web/src/lib/maps.ts` (`BACKDROPS`, `PATCH_MAPS`). No 7.42 top-down render exists yet, so 7.42 uses
  the 7.40 render with a visible warning. 7.42 moved the Twin Gates to the map rims, moved the mid T1/T2 towers, reshaped the mid river and changed
  neutral camps. Replay markers stay correct where the image is stale.
- **Calibration check**: `python3 pipeline/check_map_alignment.py <match_id> [backdrop]` overlays replay coordinates on the image.
  On 7.42 data, base buildings and side-lane towers line up with the 7.40 render. The mid towers and Twin Gates are offset where 7.42 actually moved them.
- **Adding a new patch**: drop the render in `web/public/maps/<patch>/map.webp`, add a `BACKDROPS` entry with its world rectangle,
  point `PATCH_MAPS["<patch>"]` at it, and run the alignment check.
- **New unit types**: creep and neutral names come from the replay's `UnitNames` string table, so new camps need no code change.
  7.42 examples include Radigull, Eimermole, Odobenus and Ancient Ogre Seal.

## Pipeline usage
Requirements: Go ≥ 1.22, Python 3.10+, Node 20+ (Pillow only for the alignment check).
```bash
# build specific matches (marks the focus hero if --account is given; ids are NOT written to output)
python3 pipeline/build_matches.py 9111733545 9111693695 --account <steam32_account_id>

# or: N most recent ranked matches of an account on a patch
python3 pipeline/build_matches.py --account <steam32_account_id> --limit 5 --patch 7.42

# cross-check against OpenDota's own parse (request one first: POST https://api.opendota.com/api/request/<id>)
python3 pipeline/validate_opendota.py

# web app
cd web && npm ci && npm run build      # static site in web/out
python3 -m http.server -d out 8000
```
Notes:
- Valve still names replays `.dem.bz2` but now serves **zstd** for recent matches. `cmd/decompress` checks the magic bytes.
- The replay CDN is **http-only**. If direct download fails (some sandboxes and proxies block plain HTTP), the pipeline retries through an HTTPS relay.
  The default relay is ReDota's public CORS proxy (`REPLAY_RELAY=https://redota.timkurvers.workers.dev/?replay=`). Use your own relay for anything beyond light personal use.
- Replays expire on Valve's side after roughly 1–2 weeks. Cached `.dem` files live outside the repo (`REPLAY_CACHE`).
- Privacy: no Steam ids, account ids or persona names are written to `web/public/data`.

## Validation (bundled matches, patch 7.42)
`pipeline/validate_opendota.py` against OpenDota's parse found, for all 5 bundled matches:
- Durations within 1 s.
- Every OpenDota `kills_log` entry matched within ±1.5 s (337/337).
- Per-hero deaths and final levels identical.
- XP and last hits at 10:00 within sampling tolerance.

## Known gaps / roadmap
- No fog-of-war or vision reconstruction yet (ward radius is a fixed 1600-unit hint).
- Ability casts and item uses are extracted (`events`) but not visualised yet. No cooldown tracking.
- Creeps are sampled every 2 s, so fast movement looks steppy. Trees and tree cutting aren't rendered.
- The 7.42 terrain image is stale near mid and the Twin Gates (markers are correct).
- Next: vision/fog layer, fight detection and teamfight summaries, ability timeline per hero, benchmarks vs high-MMR games,
  then a **3D view** (later phase; would need Valve models extracted locally and not redistributed) and a counterfactual sandbox.

## Legal & credits
- **License:** MIT for the code in this repository (see `LICENSE`). No AGPL code is used (Broodmother's code was not reused).
- **Valve:** Dota 2, its map, hero and item imagery, and its trademarks © Valve Corporation. Hero and item icons are hot-linked from Valve's public CDN.
  This is a non-commercial fan project, not affiliated with or endorsed by Valve.
- **Map render (7.42):** `web/public/maps/7.42/map.webp` is a downscaled copy of the 7.42 top-down map render from
  [sikleq/Oldgrowth](https://github.com/sikleq/Oldgrowth) (tables and scripts free to use; the art is Valve's). Its world calibration was fitted to replay
  building positions (all 22 towers land within ~25 units) — see `pipeline/check_map_alignment.py`.
- **Map render (7.40, older replays):** `web/public/maps/7.40/map.webp` is a downscaled copy of the 7.40 top-down map render by u/Bu3nyy, as distributed in
  [timkurvers/redota](https://github.com/timkurvers/redota). The map art is Valve's.
- **Libraries & data:** [dotabuff/manta](https://github.com/dotabuff/manta) (MIT), [klauspost/compress](https://github.com/klauspost/compress) (BSD-3),
  [OpenDota API](https://docs.opendota.com/), [Next.js](https://nextjs.org/) (MIT). Inspired by ReDota and Broodmother.
