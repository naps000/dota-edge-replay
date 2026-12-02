# DOTA EDGE dataset

Patch scope: **7.42a** (cutoff `start_time >= 2026-11-24T00:00Z`, date-level; OpenDota tags both as patch id "7.42").
Pro rows also exist for **7.42 base** (2026-11-18 → 11-23) and **7.42+7.42a combined**, always labelled in `patch` / `patch_scope`,
because the 7.42a pro sample alone is thin (50 matches, 37 tier-1).

Brackets: `pro` (all OpenDota league games), `pro_t1t2` (BLAST SLAM IX = tier1, DreamLeague Div 2 = tier2; others are "community"),
`immortal` (`/publicMatches?min_rank=80`, i.e. average lobby rank ≥ Immortal), `divine` (`min_rank=70&max_rank=79`). All pubs are ranked (lobby_type 7).

Privacy: `raw/` keeps OpenDota responses verbatim (account ids where OpenDota publishes them; many are anonymised).
Nothing in `derived/` contains account ids, Steam ids or persona names.

## Tier (a) — per-match feature summaries (all matches) → Postgres later
`derived/summaries/matches.ndjson.gz` — one object per match (~2–3 KB gzipped each):
| field | meaning |
|---|---|
| match_id, bracket, tier, league, patch, start_time (unix UTC), duration (s), radiant_win, radiant_score, dire_score | match meta |
| avg_rank_tier | pubs only, from the listing (e.g. 80 = Immortal) |
| parsed | true if OpenDota has a replay parse (timelines, purchase log, lanes). Unparsed pubs keep only end-of-game stats |
| gold_adv, xp_adv | Radiant advantage per minute (OpenDota) |
| lanes_gold_diff10 | `{radiant_safe, radiant_mid, radiant_off, dire_*}` team lane gold at 10:00 minus the opposing lane (safe↔off, mid↔mid) |
| roshan, tormentor | `[{t, team}]` kill times (s from horn) |
| buildings | `[{t, key, team}]` |
| kills | `[{t, killer hero_id, victim hero_id}]` |
| fights | OpenDota teamfights: start, end, deaths, deaths_by_team, gold_delta by team (pro via explorer matches.teamfights, pubs via match detail when parsed) |
| picks_bans | draft |
| players[] | slot, team, hero_id, hero, win, lane_role (1 safe 2 mid 3 off 4 jungle), is_roaming, **role** (pos1–5 estimate), rank_tier (pubs), K/D/A, deaths_per10, LH/DN, GPM/XPM, net_worth, hero/tower damage, healing, **snap** `{5,10,15,20: {lh, gold, xp, dn}}` (gold = OpenDota gold_t, cumulative gold earned), lane_gold_diff10, mid_gold_diff10, **items_first_purchase** `{item: seconds}` (key items only), final_items, obs/sen placed, camps_stacked, teamfight_participation |
| source, retrieved | upstream URL; retrieval time for explorer rows (per-request times in logs/requests.jsonl) |

`derived/summaries/matches.parquet` and `players.parquet` are the same data flattened (one row per match / per player-match;
nested parts as `*_json` text columns) → direct `COPY` targets for Postgres tables `matches` and `player_matches`.

Rules used:
- **role**: OpenDota `lane_role`; inside each team-lane the player with most LH@10 is the core (safe→pos1, mid→pos2, off→pos3), the rest pos5 (safe) / pos4 (off, mid, jungle). Approximate.
- **lane outcome**: `lane_gold_diff10` > +1000 = won, < −1000 = lost, else even. Includes supports' gold (team lane sum).
- **mid lost**: team's `mid` diff at 10:00 < −1000.
- **key items**: crafted items (have components, ≥400 gold) or ≥2000 gold, plus blink, shard, magic wand, boots; raw components excluded.

## Benchmarks
`hero_role_benchmarks.{json,csv}` (published copy: `web/public/data/benchmarks/`) — one row per (bracket, patch_scope, hero, role), only rows with n ≥ 3:
n, win_rate, date_from/date_to, source, `lh|gold|xp_{5,10,15,20}_med`, deaths_per10_med, lane_n, lane_won/even/lost_pct, lane_gold_diff10_med,
n_mid_lost, win_rate_mid_lost, items[] `{item, buy_rate, n, median_t}` (buy rate ≥ 15%, top 15). CSV flattens items to `top_items`.
`derived/benchmarks/bracket_summary.json` — per bracket+patch_scope: matches, parsed, median duration, first Tormentor / first Roshan median time (+n), team win rate when mid lost (+n), date range.
`derived/benchmarks/hero_meta_listing.csv` — hero pick/win rate from the larger listing sample (all ranked listing rows, not only detailed ones).

## Tier (b): per-second timelines (sampled subset) on Vercel Blob
Every browsable match is stored as two **DETL v2** files (spec: `pipeline/dataset/timeline_codec.py`, decoder: `web/src/lib/detl.ts`):
- `<id>.core.detl`: meta, heroes, static entities, wards, events and inventory (zstd JSON header), plus the hero series as narrowed
  integer deltas, byte-shuffled for x/y/xp and zstd-19 compressed. Median ≈115 KB.
- `<id>.creeps.detl`: creep, Roshan and Tormentor tracks (schema-3 tracks as columnar binary). Median ≈119 KB. The viewer loads it after the core.
- Both decode to **exactly** the schema-3 JSON that `parser/cmd/extract` writes (checked in Python for every file by `timeline_codec.verify`,
  and in TypeScript by `pipeline/dataset/verify_detl_ts.mts`). For comparison, the gzipped schema-3 JSON is ≈309 KB median (678 published matches: 80.5 MB core + 84.9 MB creeps on Blob vs 216.8 MB as json.gz).
- Blob keys: `timelines/v2/<id>.core.detl` and `timelines/v2/<id>.creeps.detl`, public read, immutable (1-year cache).
- `web/public/data/index.json` (in git) lists each match with `core` / `creeps` URLs and byte sizes; `web/public/data/matches/` is gone.

## Pipeline (pipeline/dataset)
Data folder: `$DOTA_EDGE_DATA` (default `../dota-edge-data` next to the repo). Never committed: `raw/` keeps OpenDota account ids.
```
python3 fetch_pro.py                       # proMatches + explorer bulk for patch 7.42*
python3 fetch_pubs.py list 40 25           # Immortal / Divine listings; list_new for newer games
python3 fetch_pubs.py detail 300 200       # match details; detail_more 400 250 favours gap heroes
python3 fetch_pubs.py request 600          # OpenDota parse requests (capped), later: refetch
python3 build_replays3.py sample immortal 30   # replay -> schema-3 JSON (needs parser bins in $DOTA_EDGE_BIN)
python3 convert_timelines.py               # -> derived/detl/*.detl, round trip verified
python3 features.py                        # tier (a) summaries + benchmarks
BLOB_READ_WRITE_TOKEN=... node upload_blob.mjs $DOTA_EDGE_DATA/derived/detl timelines/v2/ $DOTA_EDGE_DATA/derived/blob_urls.json
python3 publish_index.py --base https://<store>.public.blob.vercel-storage.com/ --urls $DOTA_EDGE_DATA/derived/blob_urls.json
python3 ../check_data.py [--fetch]         # index check (CI) / full decode check
```
Python deps: numpy, pandas, pyarrow, zstandard. Node: `@vercel/blob` for the upload script only.

## Status 2026-12-02 09:05 Asia/Manila (carry/mid expansion)
678 browsable replays on Blob (50 pro, 416 Immortal, 199 Divine, 8 other high-MMR, 5 personal). +284 vs the previous 394.
Every one of the 127 heroes has at least 15 full replays (min: Bane and Treant Protector at 15). Selection favoured carry (pos1) and mid (pos2) coverage as well as filling thin heroes.
Resumable queue: `pipeline/dataset/build_replays3.py ids <file.json>` (skips already-extracted ids) plus `convert_timelines.py` / `upload_blob.mjs` (skips keys already in `blob_urls.json`).
The GitHub Actions `BLOB_READ_WRITE_TOKEN` secret and `BLOB_BASE_URL` variable are still not set; they are needed for the manual ingest workflow.
