# Step 2: real events in the parser (optional "motion" block)

`extract -motion` adds a `motion` block to the match JSON. Without the flag nothing changes: on all 6 test matches
the output is **byte-identical** to the parser before this change (same command, `cmp` equal). Code:
`parser/cmd/extract/motion.go` (new), plus small hooks in `main.go` that only run with `-motion`. `go vet` and `go test` pass.

## What the block holds

| Part | One row per | Columns |
|---|---|---|
| `units` | entity life that any event mentions (heroes, illusions, creeps, summons, buildings, wards, couriers, Roshan) | kind, name, team, hero slot, **creep track index** (links to `creeps.tracks`), entity index, born, died |
| `attacks` | attack animation (plus attack projectiles no animation explains) | start, attacker, target, ticks to hit/launch, ticks to landing (−1 none), ranged, projectile speed, flags (cancelled / projectile-only / landing from the target's own damage) |
| `damage` | combat-log damage row | time, source unit, target unit, ability/item (−1 = plain attack), value, hp after, linked attack row, exact-target flag |
| `deaths` | combat-log death row | time, the unit that died (exact creep), killer unit, killer name, last hit / deny, hero credited, how the creep was tied |
| `casts` | cast (log row) or cast start without a cast (cancelled) | start, ticks to cast point (−1 cancelled), caster, ability, slot 1–6, aim x/y, target unit, flags (item, instant, ground) |

Times are game ticks (30 per second, 0 = horn). Columns hold unit names and ability names only. There are no player names,
Steam ids or account ids.

## Results (6 matches: the box replay + 5 DreamLeague S30 games downloaded from Valve's CDN via the ingest's own `download()`)

| Match | Length | Attacks | Real start (animation) | Real start + landing | Landed / cancelled / no hit | Hero right-click hits linked to an attack | Last hits + denies tied to a real creep | Strict (no same-killer grouping) | LH vs scoreboard | Casts with phase → cast point | Block raw | Block gzip | Today's file gzip | Time without / with `-motion` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 9112853441 | 52 m | 62,172 | 97.1% | 79.4% | 81.9 / 7.8 / 10.2% | 98.0% | **99.5%** | 91.8% | 3178/3241, dn 68/70 | 1252 of 1398 (146 cancelled) | 2.98 MB | 685 KB | 489 KB | 2.5 s / 4.6 s |
| 9118472112 | 42 m | 43,589 | 99.7% | 82.2% | 82.5 / 7.5 / 10.0% | 97.2% | **99.7%** | 87.8% | 2488/2560, dn 77/73 | 1397 of 1591 | 2.41 MB | 534 KB | 414 KB | 2.3 / 4.9 s |
| 9118357346 | 41 m | 43,630 | 99.2% | 81.4% | 82.1 / 7.7 / 10.2% | 89.5% | **99.8%** | 89.1% | 2412/2457, dn 55/57 | 1246 of 1439 | 2.37 MB | 515 KB | 433 KB | 2.5 / 5.1 s |
| 9118336412 | 40 m | 39,922 | 99.8% | 81.8% | 82.0 / 8.1 / 9.9% | 99.1% | **99.9%** | 92.5% | 2031/2120, dn 61/66 | 1303 of 1612 | 2.11 MB | 476 KB | 377 KB | 1.7 / 4.0 s |
| 9118311456 | 32 m | 32,482 | 99.7% | 81.8% | 82.1 / 7.6 / 10.2% | 94.5% | **99.8%** | 89.6% | 1844/1898, dn 75/75 | 934 of 1111 | 1.84 MB | 403 KB | 308 KB | 1.7 / 3.7 s |
| 9118299600 | 42 m | 38,417 | 99.7% | 82.3% | 82.6 / 7.7 / 9.7% | 88.2% | **99.6%** | 85.2% | 2676/2754, dn 83/83 | 1221 of 1385 | 1.98 MB | 445 KB | 406 KB | 2.2 / 5.2 s |

Per-match details: `docs/motion/step2-results.json`. Re-run: `docs/motion/run_step2.py`.

### How last hits are tied

The combat log has no entity ids. A death row is tied to the creep entity of the same name whose life ended in that tick:

- one candidate: 84–94% of creep deaths;
- several same-name creeps died in that tick, so one of these is used:
  - the killing blow is a resolved attack;
  - the killer's last attack projectile went to one of them;
  - exactly one of them took a melee hit (blood impact);
  - all of them died to the same killer ("same-killer": which row gets which creep doesn't change who killed what). This is 4–16% of creep deaths. The creep is real, but the row-to-creep pairing within the group is arbitrary.

**The ~1% same tick, same name, different killers:** projectiles, blood impacts and attack links resolved 61 of 99 cases
across the 6 matches. The other 38 fall back to "nearest to the killer", which is a guess. All 6 matches also had 0–7 deaths with no candidate.
Counting the guesses and the misses as not tied, last hits + denies tied to a real creep are **99.5–99.9%** (target >99% met). The strict figure
(excluding same-killer grouping) is 85–93%.

Credit: summons' and illusions' kills are credited to their hero through the log's damage source. Our last-hit totals are
97–98.7% of the scoreboard's, and denies 92–105%. The gap: the scoreboard counts some kills the log doesn't name as a hero's.

## Gaps, plainly

- **The combat log leaves out creep-vs-creep and tower-vs-creep damage.** For those attacks the landing comes from the
  target itself:
  - ranged: the target's health drop nearest the projectile's flight time;
  - melee: the blood impact on the nearest enemy at the hit tick.

  Health is sent 15 times a second, so these landings can be up to 2 ticks late, and when two units hit the same creep in the
  same snapshot both get that time. These are flagged (`flags` 16). They are about 55% of all attacks; log-exact landings are 25–28%.
- **About 10% of attacks get no landing.** Mostly melee creep swings with no blood impact nearby, and ranged shots whose target never lost health
  near the expected time (missed, dodged, or the target died first). About 8% were cancelled (a new animation came before the hit).
- **Hit timing.** Melee hits with a log row land at start + cast point within ±1 tick 77–89% of the time. The start is only known to the
  2-tick packet.
- **Damage targets:** 53–81% are exact. The rest are area spells hitting several same-name creeps, where the target is the
  nearest one (flagged `exact` = 0).
- **Casts:**
  - Instant abilities and items have no cast phase, so their start is the cast itself (flagged).
  - The slot comes from the cast animation and is known for about 30% of casts. For the rest the viewer can use `cast-slots.json`.
  - Aim comes from player orders and is known for 40–55% of casts.
- **Size.** The block adds 400–685 KB gzipped per match, more than today's whole file (300–490 KB). Damage (180–280 KB) and
  attacks (140–275 KB) are most of it. Together with today's data that is about 0.7–1.2 MB before step 3's denser positions.
  The cap is about 1.5 MB. Options for step 3:
  - drop the damage columns that a linked attack already gives;
  - drop creep-vs-creep attacks far from heroes.
- **Runtime** goes from about 2 s to about 4–5 s per match.
