# Step 3: real positions and facing at a higher rate, trims, sizes, neutral-item events

Branch `motion/real-events`. Everything is behind `-motion`. Without the flag, the output is byte-identical to the
step-1 base build on all 6 matches. `go vet ./...` and `go test ./...` pass.

Matches: 9112853441 (the box replay), plus 9118472112, 9118357346, 9118336412, 9118311456 and 9118299600
(DreamLeague S30).

Raw data: `docs/motion/step3-results.json`.
Scripts:
- `docs/motion/run_step3.py`: sizes, identity check, stats.
- `docs/motion/check_paths.py`: independent decoder check.

## What was built

### `paths`: positions and facing
- **Units sampled:**
  - real heroes;
  - lane, siege and neutral creeps;
  - couriers, Roshan and Tormentor (the same set as today's creep tracks).
  - Illusions and summons are not sampled (not tracked today either).
- **Sampling:**
  - Heroes: every networked packet (15 Hz). A 10 Hz grid missed fast turns: hero yaw p99 was 18° and position max was 213 units, against 3.5° / 6 units at 15 Hz. Pruning removes almost all of the extra samples (hero keys 69.8k vs 69.8k).
  - Creeps and the rest: a 5 Hz grid (every 6 ticks).
  - Each sample is read after the whole packet is applied.
- **Runs:** one run per alive stretch. A move longer than 400 units between two samples (blink, teleport) starts a new run.
- **Pruning:** synchronised-distance Douglas–Peucker, so every dropped sample is within tolerance of the straight line *at the same instant*. Tolerances:

  | | position | facing |
  |---|---|---|
  | heroes | 5 units | 4° |
  | creeps | 16 units | 20° |

  The pruner never leaves a half-turn gap between facing keys (the reader turns the short way).
- **Quantization:**
  - positions: 1 unit for heroes, 8 units for creeps;
  - facing: 256 steps per turn (1.4°, the replay's own resolution).
- **Layout:**
  - run columns: unit, t0, n, yn, q;
  - key columns: dt, x, y, yt, yaw.
  - All values are deltas (first absolute per run). Times are in game ticks, as in step 2.

### Trim 1: attack hits merged into the attack row (adopted)
- A plain attack damage row whose time, attacker and target equal its attack row now only adds `value`/`hp` to that row.
- Its damage row is no longer emitted. This is 21–42% of damage rows (8.6k–17.6k).
- Nothing is lost: the time is t+land, and src/dst are the attack's unit/target.
- Attack rows are now ordered by unit, then time, with unit/target/t delta-encoded.
- The ranged flag moved into flags (4).
- Projectile speed is 0 when it equals the unit's usual speed, which moved to `units.speed`.

### Trim 2: `-motion-near R` (built, default off, not recommended)
- Drops attacks between two non-hero units with no hero within R.
- Measured below. It saves little and loses a lot.

### `neutral_items`
- One row per change of a hero's neutral slot (`m_hItems` 16) or enchantment slot (17), at the exact packet tick.
- Columns:
  - `change`: gained, swapped or lost;
  - `item` / `old`;
  - `old_to`: the inventory slot the old item moved to, or -1 if it left the hero (consumed);
  - `found`, `tier`, `enh_level` / `trinket_level`.

### Schema
- Motion block `v` is now 2.
- `hits` folded into `attacks` as above. The `paths` and `neutral_items` blocks are new.

## Size per match: stored encoding (DETL v2 style, zstd-19, narrowed, byte-shuffled)

"Before" is today's file: core.detl + creeps.detl, encoded by the real `timeline_codec`.

"After" is before + a prototype `motion.detl`: the same encoder applied column by column, plus a zstd JSON header. The
real file format is step 4.

| match | min | before DETL | before gz JSON | **after DETL total** | motion part | paths | attacks | damage | rest | motion gz JSON | ≤1.5 MB |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 9112853441 | 52.5 | 374 KB | 489 KB | **1.483 MB** | 1109 KB | 705 | 207 | 97 | 100 | 1264 KB | yes (barely) |
| 9118472112 | 42.0 | 314 KB | 414 KB | **1.235 MB** | 921 KB | 596 | 138 | 107 | 80 | 1053 KB | yes |
| 9118357346 | 41.5 | 328 KB | 433 KB | **1.231 MB** | 902 KB | 590 | 137 | 90 | 86 | 1029 KB | yes |
| 9118336412 | 39.5 | 286 KB | 377 KB | **1.188 MB** | 901 KB | 615 | 127 | 87 | 72 | 1027 KB | yes |
| 9118311456 | 32.1 | 238 KB | 308 KB | **0.944 MB** | 706 KB | 459 | 103 | 83 | 61 | 804 KB | yes |
| 9118299600 | 41.6 | 308 KB | 406 KB | **1.152 MB** | 844 KB | 573 | 122 | 73 | 75 | 959 KB | yes |

**None of the 6 matches is over 1.5 MB, but the 52.5-minute match is at 1.483 MB.** Cost is about 28 KB per game
minute, so **games longer than about 53 minutes will go over 1.5 MB**.

The obvious lever is in step 4: `paths` makes today's creep tracks (creeps.detl, 198 KB on the long match) redundant
for the viewer. Dropping them from new files would bring the long match to about 1.29 MB. Old files would still play.

## Trims: what each saves and loses (DETL bytes)

| match | merge hits into attacks | near 2500: saves / attack rows dropped | near 1500: saves / dropped |
|---|---|---|---|
| 9112853441 | −78 KB, lossless | −18 KB / 14,347 of 62,172 (23%) | −24 KB / 19,549 (31%) |
| 9118472112 | −59 KB | −9 KB / 8,694 of 43,589 | −15 KB / 13,739 |
| 9118357346 | −51 KB | −10 KB / 8,450 of 43,630 | −15 KB / 12,616 |
| 9118336412 | −51 KB | −9 KB / 6,807 of 39,922 | −13 KB / 9,631 |
| 9118311456 | −40 KB | −8 KB / 6,078 of 32,482 | −10 KB / 7,945 |
| 9118299600 | −47 KB | −9 KB / 6,656 of 38,417 | −13 KB / 9,657 |

- The hits merge also includes the attack re-ordering. Compared against the step-2 layout with the same paths, it is lossless.
- The near trim drops 16–31% of attack rows for 0.6–1.6% of the file. Those creeps would go back to inferred swings.
- The near trim also grows the damage table, because towers' and creeps' logged hits on summons lose their link.
- **Recommendation: keep the near trim off** (the flag stays for later).

## Reconstruction error (pruned and quantized track vs every networked change, 15 Hz)

Measured for all real heroes and 1/8 of the sampled creeps (entity index % 8). n = 280–320k hero points and
110–210k creep points per match.

| | median | p99 | max |
|---|---|---|---|
| hero position | 0.45–0.47 units | 4.3–4.4 units | 5–6 units |
| creep position | 3.4–3.5 units | 15.6–16.0 units | 63–260 units (2–292 points >50 units per match, ≤0.14%) |
| hero facing | 0.0° | 3.5° | 4.0° |
| creep facing | 2.8–3.3° | 19–20° | 60–120° (160–255 points >30°) |

- The creep outliers come from the 5 Hz grid: a forced move (push, short teleport under 400 units) or a fast turn between two 5 Hz samples.
- Hero position keys: 2.1–3.0 per second per hero. Hero facing keys: 3.5–4.6 per second (from 15 samples/s).
- **Independent decoder check** (`check_paths.py`): paths decoded in Python and compared with the base file's 1 Hz hero frames on the long match. 27,949 frames: median 0.4 units; p99 16.5 (the base sampler reads mid-packet, about one packet of movement); 51 frames over 100 units, all at blinks/teleports/respawns.

## Neutral items: what the replay says

| match | FoundNeutralItem msgs (per tier) | slot changes | events with a same-tick message | NEUTRAL_ITEM combat-log rows | craft msgs |
|---|---|---|---|---|---|
| 9112853441 | 31 (10/10/10/1) | 57 | 56 | 0 | 0 |
| 9118472112 | 30 (10/10/10) | 60 | 59 | 0 | 0 |
| 9118357346 | 30 (10/10/10) | 61 | 59 | 0 | 0 |
| 9118336412 | 30 (10/10/10) | 56 | 56 | 0 | 0 |
| 9118311456 | 20 (10/10) | 41 | 39 | 0 | 0 |
| 9118299600 | 30 (10/10/10) | 57 | 57 | 0 | 0 |

**What is there:**
- Every neutral grant is one `FoundNeutralItem` user message, at the same tick as both slot changes (item + enchantment). It carries:
  - player id (maps to the hero);
  - item id and enhancement id (item-definition ids; they map to names through the game's item list, not to entity indices);
  - tier, enhancement level and trinket level.
- Each player gets exactly one per tier.
- The item entity carries `m_nNeutralDropTeam`, `m_bIsNeutralActiveDrop`, `m_flPurchaseTime` (= the grant time) and `m_iPlayerOwnerID`.
- When a new tier replaces an item, the old one leaves the hero the same tick (`old_to` −1: consumed). Rarely it moves to an inventory slot.

**What is not there:**
- No combat-log NEUTRAL_ITEM_EARNED rows.
- No craft-available messages.
- No creep-drop position.
- No stash/pickup events for these items.
- So "where it came from" can only be said as "granted at tier N" (the per-tier token/craft system in this patch). The replay has no drop from a creep. Nothing is invented.

Real rows (match 9118472112):

    -2:30 witch_doctor  neutral  gained   grisgris                                found 0 (hero's own item, not a grant)
     9:03 bounty_hunter neutral  gained   pogo_stick                              found 1 tier 0 lvl 1/1
    10:19 dawnbreaker   enchant  gained   enhancement_tough                       found 1 tier 0
    18:11 invoker       neutral  swapped  crippling_crossbow  old kobold_cup -> gone          tier 1 lvl 2/1
    18:44 witch_doctor  enchant  swapped  enhancement_keen_eyed  old enhancement_mystical -> gone  tier 1
    32:27 tusk          neutral  swapped  prophets_pendulum  old jidi_pollen_bag -> gone      tier 2
    33:05 dark_seer     neutral  swapped  balmhook  old spellslinger -> gone                  tier 2

## Cost
- Extract time with `-motion`: 5.6–8.0 s per match, against 2.0–2.8 s without.
- One run took 194 s during a box stall; a re-time gave 7.2 s.
- Peak memory is about 250 MB.

## Not done / open
- The motion.detl file format proper, and web decoding: step 4.
- Summons and illusions have no paths yet.
- Creep facing p99 is about 20°, limited by the 5 Hz grid. Hero facing is 3.5°.
