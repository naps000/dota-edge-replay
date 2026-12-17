# DOTA EDGE Replay Studio

An open-source, **non-commercial** 2D replay engine for Dota 2. It turns Valve replay files into compact
per-match JSON and plays them back in the browser on an interactive map. It ships with a library of recent
professional and top-bracket matches, and a pipeline to keep adding more.

> **Not affiliated with Valve.** Dota 2, its map, hero and item art, and its trademarks are property of
> Valve Corporation. This is a fan project for learning and analysis. See [Legal & credits](#legal--credits).

## How the site works
The website is a three-step cycle that runs entirely in the browser:

1. **Prepare** (`/prepare/`): pick your role and up to five heroes (saved in the browser only). You get the strong heroes for your role
   this patch and a brief per hero: last-hit marks, item timings, power spikes, danger window, counters.
2. **Review** (`/review/`): paste a match ID. Your farm, items and deaths are compared with high-level players on the same hero and
   position, biggest gap first. If one of your saved heroes is in the match it is selected for you.
3. **Study** (`/replays/`): every finding links to high-level replays of that hero in that position, opened shortly before the moment
   the finding is about; the replay finder lists the rest.

Heroes and Meta are reference pages for the cycle. The **in-game overlay is a separate add-on** (`companion/`, linked from the footer):
it uses the same data but is not part of the website's cycle, and the site needs nothing installed. Every page footer shows the patch,
the number of matches analysed and the date of the newest match.

## Adding a specific match (your own games, or a visitor's)
Any match can get the full map replay, as long as Valve still has the replay file (about nine days) and the game
ended at least 45 minutes ago.

- **By hand**: GitHub → Actions → **Parse match** → Run workflow → type one to five match IDs. A few minutes later the
  match is on the site under Replays → "Requested games". These matches are labelled `personal`, so they never
  enter the high-level benchmarks.
- **From the site**: on the Review page, a match that is not on the site shows a **Parse this match** button. It calls
  `/api/parse`, which starts the same job. There is no parsing server: GitHub Actions does the work and its list of
  runs is the queue. Guards: the match must exist on OpenDota and be the right age, one job per match, at most
  40 jobs a day (`PARSE_DAILY_LIMIT`), and one match a day per visitor address (kept as an anonymous tag in the job title).
  **It is off until** the Vercel project has an environment variable `GITHUB_DISPATCH_TOKEN`: a fine-grained GitHub
  token for this repository only, with the "Actions: read and write" permission. Without it the button says so.

## Search and answer engines
Every page has its own title, description and canonical address; there is a sitemap (`/sitemap.xml`: the cycle, one
guide per hero and every replay), `robots.txt`, a share image, a web manifest and structured data (site, breadcrumbs,
and a visible "Quick answers" block on each hero page that is also marked up as an FAQ). `/llms.txt` describes the
site for AI assistants. Player profiles and bare scoreboards are marked noindex.
Two optional settings on the Vercel project: `GOOGLE_SITE_VERIFICATION` (Search Console ownership) and
`NEXT_PUBLIC_GA_ID` (a Google Analytics `G-…` id; no tag is loaded without it).

## 2D and 3D replay views
Every replay page has a 2D / 3D switch. The 3D view (three.js, downloaded only when opened) drapes the map backdrop
over the real ground levels and shows trees, buildings, creeps, wards and the ten heroes with the same clock,
selection, follow camera and vision setting as the 2D map.

It has two looks. Without models it uses simple shapes of our own, with hero portraits as page images. When
`web/public/data/models.json` exists, heroes, lane creeps, Roshan and the buildings load as small animated models
(run, attack, cast, die; the nearest 40 creeps are animated, the rest stay shapes). **Those models are Valve's art**,
taken from a public export of the game files. They are built by the "Build 3D models" job
(`.github/workflows/models.yml`, `mobile/scripts/build-all.sh`), stored in Blob storage and never committed to this
repository. Delete `models.json` to switch them off. `web/public/maps/7.42/world.json` holds only ground levels and
tree coordinates.

Vision in both views is a line of sight: blocked by higher ground and by standing trees. Replays parsed from now on
also carry where each spell was aimed, every hero's time under smoke or invisibility, and trees being cut and
regrowing, so those show exactly; older replays fall back to estimates. The phone-first viewer the 3D view grew out
of lives in `mobile/`; see `docs/HANDOFF-3d-into-dota-edge.md`.

## Checking the replay explanations
The "Why?" cards in the replay viewer (smokes, fights, Roshan, Tormentor, a support covering a core) are worked out
from each replay, so they are checked against all of them, not a few examples:

```
cd web && npm run check:explain            # every replay in the index (about five minutes, needs network)
cd web && npm run check:explain -- 40 --samples   # the first 40, with random cards printed to read
```

It fails on a crash, an unfinished sentence (undefined, NaN, a repeated name), impossible numbers or an empty card.

## Watching in 3D
The 3D view is meant to be watched like a match: both teams, the score and the clock along the top, a kill feed and
kill banners, the selected hero's health, mana and items, and its own play controls, so it works full screen (it
opens that way on phones). With "Auto" on, a director (`web/src/lib/director.ts`) moves the camera to kills a few
seconds early and otherwise stays with the busiest hero; dragging the map takes over, and picking a hero follows
it. Sounds (`web/src/lib/sfx.ts`) are made in the browser, with no game audio, and can be muted.

## The replay engine
`web/src/lib/engine.ts` turns a parsed match into the state of every unit at any moment: a smooth path through each
hero's samples (blinks and teleports stay jumps), which way it faces, what it is doing (running, casting, attacking
only when something in reach is losing health, dead), and when it is invisible. It is worked out once when a match
opens; asking for a moment afterwards is a few array reads, so the 3D view only draws what the engine reports and
skips frames entirely while nothing changes. Checked across replays with:

```
cd web && npm run check:engine -- 60      # 60 replays spread over the index
```

It fails on units at impossible places, slides that are not marked as jumps, spinning while running, or a hero
stuck in one action all game.

## Features
**Website**
- **Replay finder**: filter the replays by hero, the hero's role, bracket (Pro / Immortal / Divine) and game length; the search lives in the
  URL (`/?hero=invoker&role=2&bracket=immortal`).
- **Replay viewer**: hero and creep positions, buildings, Twin Gates, camps, Roshan and Tormentor spots, wards, items, net worth and XP.
  Study tools: detected **fights** with a summary and "Next fight" (`F`), **key moments** on the timeline (Roshan, Tormentor, towers,
  barracks, fight bands), a per-hero **item and ability timeline** with a **follow** camera (click a hero row), an approximate
  **vision** layer per team, and **guide insights** for the ten heroes shown at the time they usually apply.
- **Match statistics** under every replay: a scoreboard (level, K/D/A, last hits and denies, net worth, GPM, XPM, hero and tower
  damage, healing, damage taken, stuns, stacks, wards); **graphs over time** for net worth, XP, level, last hits, denies, gold, and
  hero damage, tower damage and healing per minute; **item and neutral item timings** per hero; and **damage and healing** with each
  hero's biggest damage sources. Graphs can also show **growth per minute**, the **team gap** (Radiant minus Dire) or the **gap
  between two heroes**; a **Gaps** table sets each position against its opposite number at 5, 10, 15, 20 minutes and the end; and
  **Item progression** shows what every hero carried at each mark. Positions, levels, farm and items come from the replay; damage, healing and a few totals are
  fetched from OpenDota's parse of the same match by the browser.
- **Hero guides** for all 127 heroes: last-hit curve against the position's norm, item timings, where the hero spends each phase,
  against / with / as notes per position, a sortable matchup table, and links to replays of that hero.
- **Meta**: heroes by role with win and pick rates, strongest counters and partners, most-bought items.
- **Review your game**: paste a match ID; the browser fetches it from OpenDota and compares farm, items and deaths with the benchmark
  for that hero and position. Nothing is stored.
- **Data** and **Overlay** pages describe the dataset and the in-game overlay.

**Viewer controls**: Space = play/pause, ←/→ = ±5 s (Shift for ±30 s), `F` / Shift+`F` = next / previous fight, wheel or pinch = zoom,
drag = pan, double-click = reset. `?t=<seconds>` is kept in the URL while paused.

## Architecture
```
OpenDota API (match lists, cluster, replay_salt, patch) ──► Valve replay CDN (.dem, zstd or bzip2)
          │                                                      │
          ▼                                                      ▼
 pipeline/build_matches.py ──► parser/cmd/decompress ──► parser/cmd/extract (Go + dotabuff/manta)
                                                         ▼
                schema-3 JSON (data folder, not git) ──► pipeline/dataset/convert_timelines.py ──► DETL v2 core + creeps
                                                         ▼
               Vercel Blob (timelines/v2/<id>.{core,creeps}.detl)  +  web/public/data/index.json (URLs, in git)
                                                         ▼
                 web/ (Next.js static export) ── canvas 2D renderer; lib/detl.ts decodes in the browser, creeps load lazily
```

- **Parser** (`parser/`): Go, `github.com/dotabuff/manta` v1.5.2. A full 40-minute replay parses in a few seconds.
  - Coordinates: `world = cell*128 + vec − 16384` (CBodyComponent).
  - Time: `(tick − pausedTicks)/30 + offset − m_flGameStartTime`. The offset is the median calibration against combat-log timestamps.
  - Player ids: chat events and assist lists use compact ids (0–9), while entities carry `m_iPlayerID = 2×id` in current replays. The extractor detects this.
  - Kills by summons (Eidolons, wards, ...) are credited to the owning hero. Invoker orb casts are dropped from the event list.
- **Data format** (schema 3, decoded by `web/src/lib/load.ts`): everything numeric is **delta-encoded** so gzip does the rest.
  - `frames.heroes[slot]`: columnar series `x, y, hp, max_hp, mana, max_mana, level, alive, net_worth, gold, xp, lh, dn`, one value per `frames.t`.
  - `creeps.tracks`: one entry per creep life, `[unit_type_idx, team, first_sample, x[], y[], hp_pct[]]`, positions in units of `creeps.quant` (8).
  - Plus static map entities, wards, events and inventory change lists.
  - A match is about **0.2–0.5 MB gzipped** (schema 2 was 0.5–1.1 MB).
- **Published format** (DETL v2, `docs/DATASET.md`): the same schema-3 content as compact binary, lossless. A core file (heroes, events,
  wards, items) is ≈115 KB median and a creeps file ≈119 KB, stored on **Vercel Blob**, not in git. `web/src/lib/detl.ts` decodes it
  (with `fzstd`). The core loads first and the creep layer follows.
- **Dataset** (`pipeline/dataset/`, `docs/DATASET.md`): pro and Immortal/Divine 7.42a summaries, per hero+role benchmarks
  (`web/public/data/benchmarks/`), and the replay sample published as DETL timelines.
- **Web** (`web/`): Next.js static export, no runtime dependencies beyond React. Each match page is pre-rendered from `index.json`.

## Getting matches
Requirements: Go ≥ 1.22, Python 3.10+, Node 20+ (Pillow only for the alignment check).
```bash
# recent professional matches from 7.42a on (use 7.42 for the whole 7.42 family)
python3 pipeline/build_matches.py --pro --limit 20 --patch 7.42a

# recent top-bracket (Divine/Immortal average) ranked pubs
python3 pipeline/build_matches.py --high-mmr --limit 20 --patch 7.42a

# specific matches, or the recent ranked games of one account (marks the focus hero; the id is NOT written to output)
python3 pipeline/build_matches.py 9111733545 9111693695 --account <steam32_account_id>
python3 pipeline/build_matches.py --account <steam32_account_id> --limit 5 --patch 7.42

# re-extract everything after a parser change (replays must still be on Valve's CDN)
python3 pipeline/build_matches.py --rebuild

# cap the library: keep the newest 150 pro/high-MMR matches (personal ones are never pruned)
python3 pipeline/build_matches.py --pro --limit 20 --max-matches 150

python3 pipeline/dataset/convert_timelines.py && node pipeline/dataset/upload_blob.mjs ... && python3 pipeline/dataset/publish_index.py ...  # see docs/DATASET.md
python3 pipeline/check_data.py          # index check (CI); --fetch decodes every published timeline
python3 pipeline/validate_opendota.py   # cross-check against OpenDota's own parse

cd web && npm ci && npm run build       # static site in web/out
```
Notes:
- Matches already built with the current schema are skipped, so the commands are safe to re-run. `--since YYYY-MM-DD` narrows by date.
- `.github/workflows/ingest.yml` runs the pro and high-MMR ingest from the GitHub Actions tab and commits the result.
  It is manual on purpose. Playback timelines go to Vercel Blob and only `index.json` is committed (needs the `BLOB_READ_WRITE_TOKEN` secret). Stats-only matches add a compact line to `data/stats/`.
- **Letter patches:** OpenDota reports patches without letters, so `pipeline/patches.py` holds the release time of each letter patch
  (7.42a: 2026-11-24 23:39 UTC) and matches are labelled by start time. `--patch 7.42a` picks only matches from that release on.
  When a new letter patch ships, add one line to that table and run `python3 pipeline/patches.py` to relabel existing data.
- OpenDota's top public bracket is "tier 75" (Divine 5 / Immortal average).
- Fresh public matches have no replay location yet; the pipeline asks OpenDota to look the match up and waits.
- Valve still names replays `.dem.bz2` but serves **zstd** for recent matches. `cmd/decompress` checks the magic bytes.
- The replay CDN is **http-only**. If plain HTTP is blocked on your network, set `REPLAY_RELAY` to an HTTPS relay you control.
- Replays expire on Valve's side after roughly 1–2 weeks, so ingest regularly. Downloaded replays are deleted after extraction unless `--keep-replays` is given.
- Privacy: no Steam ids, account ids or persona names are written to `web/public/data` (`check_data.py` enforces this).

## In-game companion
`companion/` is a small local program that gives role-based reminders while you play (runes, lotus pools, Tormentor,
lost towers, TP scroll, buyback), shown in a widget and spoken aloud. It uses Dota's official Game State Integration feed
and only receives what the player can already see. See [`companion/README.md`](companion/README.md).

## Stats dataset
Playback files store every position every second, which is what the map needs. Benchmarks and analysis do not, so every
match the pipeline processes also gets **one line** in `data/stats/<patch>.jsonl` (about 18 KB of text, ~6 KB compressed):

- match: id, patch, start, duration, winner, tier (`pro` / `high_mmr` / `personal`), league and team names for pro games, score
- per player: hero, team, lane, level, K/D/A, **net worth / XP / last hits / denies at every minute**, first-carried time of each
  item, final items, neutral item, wards placed
- kills (time, killer, victim, position), wards (time, owner, type, position, lifetime), objectives (towers, Roshan, Tormentor, Aegis)

```bash
python3 pipeline/build_matches.py --pro --limit 200 --patch 7.42 --stats-only        # stats lines only, no playback files
python3 pipeline/build_matches.py --high-mmr --limit 200 --patch 7.42 --stats-only
python3 pipeline/stats.py          # rebuild lines for every playback file already in the repo
python3 pipeline/stats.py --info   # dataset size
```
The dataset feeds the in-game companion: `python3 pipeline/stats.py --benchmarks` writes per-position last-hit medians and
`python3 pipeline/profiles.py` writes per-hero play patterns (where a hero farms, when it fights, item and level timings).
Since format v2 each player also has a per-minute map zone, kill-involvement times, smoke uses and an estimated position.

`--stats-only` is how the dataset scales: 1,000 matches are roughly 6 MB in git instead of ~350 MB of playback files.
Pruning playback files with `--max-matches` never removes stats lines. The full format is documented at the top of `pipeline/stats.py`.
A match can only be added while Valve still hosts its replay (one to two weeks), so run the ingest regularly.

## Map handling (patch-versioned)
Positions never depend on a map image. They come straight from the replay. On top of that:
- **View bounds** come from the replay itself: `CDOTACameraBounds` ∪ observed unit extents ∪ static entities. There is no hard-coded ±8192.
- **Static map entities** are read from each replay, so they follow the patch: towers, barracks, ancients, outposts, lotus pools,
  wisdom shrines, watchers, the **Twin Gates** (on the map rims since 7.42), all **neutral camps**, both **Roshan pits** and both
  **Tormentor spots**. They are drawn as vector icons with captions, not font symbols, so they show on every device. Roshan and the
  Tormentor are drawn over their spot while alive.
- **Backdrops** are configured per patch in `web/src/lib/maps.ts` (`BACKDROPS`, `PATCH_MAPS`). 7.42 (and its letter patches) uses a calibrated 7.42 render;
  older replays use the 7.40 render. An unknown newer patch falls back to the latest render with a small note.
- **Calibration check**: `python3 pipeline/check_map_alignment.py <match_id> [backdrop]` overlays replay coordinates on the image.
- **Adding a new patch**: drop the render in `web/public/maps/<patch>/map.webp`, add a `BACKDROPS` entry with its world rectangle,
  point `PATCH_MAPS["<patch>"]` at it, and run the alignment check.
- **New unit types**: creep and neutral names come from the replay's `UnitNames` string table, so new camps need no code change.

## Validation
- `pipeline/check_data.py` (offline, in CI): schema, time axes, positions on the map, creep tracks, event order, no account identifiers.
- `pipeline/validate_opendota.py` against OpenDota's parse, on the 25 bundled matches (24 parsed by OpenDota): durations within 1 s,
  every `kills_log` entry matched within ±1.5 s (1,514/1,514), per-hero deaths and final levels identical. One hero's XP at 10:00
  differed by 2.1% (tolerance 2%), which is sampling noise.

## Known gaps / roadmap
- No fog-of-war or vision reconstruction yet (ward radius is a fixed 1600-unit hint).
- Ability casts, item uses and purchases are extracted (`events`) but not visualised yet. No cooldown tracking.
- Trees and tree cutting aren't rendered.
- Next: benchmarks built from the stats dataset (compare a personal game against pro/high-MMR games on the same hero and lane), fight detection and
  teamfight summaries, vision layer, ability timeline per hero.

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
- **Liquipedia:** pro tournament, team and hero pages link out to [Liquipedia](https://liquipedia.net/dota2/Main_Page) for brackets, rosters and ability details.
  Nothing is copied from it. The site's sources are listed on its About page (`/about/#sources`), and every outside address lives in `web/src/lib/sources.ts`.
