# Step 1: what a replay actually records per tick

Replay: match 9112853441 (game build 6999, patch 7.42, 52 min, 111,352 ticks). DK, CM, Enigma, Riki and WD against Gyro,
Veno, Invoker, Lion and SK. Probe: `parser/cmd/probe` (run `go build -o bin/probe ./cmd/probe && bin/probe -in X.dem -hero
npc_dota_hero_dragon_knight -lane 180 -fight 1443`). It runs in about 9 s. Full output:
`docs/motion/step1-probe-9112853441.txt`. Windows: laning 3:00 to 3:10 and the teamfight at 24:03 to 24:13 (6 kills). The probe
reads no player names, Steam ids or account ids.

## The one fact that sets the ceiling

**Entity state is sent every 2 ticks: 15 times a second.** The probe saw 55,739 `CNETMsg_Tick` packets over 111,352 ticks,
and in both windows the smallest gap between two changes of any field is 2 ticks. Nothing in the replay is finer than 15 Hz
for positions and facing. Events (combat log, animations, projectiles) are stamped to the exact game tick (1/30 s).

## Table

| Wanted | Present? | Where it lives | Real sample (from this replay) | Resolution |
|---|---|---|---|---|
| Position, hero | **Yes** | `CBodyComponent.m_cellX/Y` + `m_vecX/Y` (world = cell*128 + vec − 16384) | DK walking at 3:00: vecX 110.84 → 128.19 → 145.53 → 162.88 (one step every 2 ticks) | 15 Hz while moving (median gap 2 ticks), sent only when it changes; 1/32 unit precision |
| Position, lane creep / neutral | **Yes** | same fields | lane creep #1703 at 24:03: vecX 9.5 → 15.8 → 22.1 → 28.4; neutral #1557 changes every 2 ticks while walking | 15 Hz while moving |
| Height | Yes | `m_cellZ` + `m_vecZ` | DK at 3:07.133 to 3:07.400: 28 → 139 → 203 → 222 → 194 (Lion's Earth Spike launch) | 15 Hz |
| Facing | **Yes** | `CBodyComponent.m_angRotation[1]` (yaw), plus `m_anglediff` (turn still to do) | DK 3:01.000 22.5° → 3:01.067 50.6° → 3:01.133 59.1°; neutral turning 351.6 → 312.2 → 274.2 → 236.3 (2 ticks each) | 15 Hz while turning; steps of 1.40625° (256 per turn) |
| Moving / idle / run | Yes | `m_bIsMoving`, `m_NetworkActivity` (1500 idle, 1502 run) | DK 24:08.067 1502→1500, 24:09.000 →1502 | on change, 2-tick precision |
| **Attack start** | **Yes, exact** | user message `TE_UnitAnimation` (activity 1503/1504, `castpoint` = seconds to the hit, `playbackrate`) | Riki 3:01.800 activity 1503 castpoint 0.232 rate 1.292; DK (dragon form) 24:08.200 1503 castpoint 0.278 rate 1.8 | tick-exact; 62,497 in the match (6,784 hero attacks) |
| Attack start, creeps | Yes | the same message, and also `m_NetworkActivity` = 1503 on the creep | creep #2213 3:00.067 1503 castpoint 0.467 | tick-exact |
| Attack cancelled | Yes | `TE_UnitAnimationEnd` (82,215), or a new animation before the cast point | Riki 3:01.600 attack, restarted at 3:01.800 | tick-exact |
| **Ranged attack launch + target + speed** | **Yes, exact** | `TE_Projectile` (`source` and `target` are entity handles, `is_attack`, `move_speed`, `launch_tick`) | DK 24:08.467 → plague ward #2225, speed 900, launch_tick 51723 (= parse tick + 941) | tick-exact; 30,306 in the match |
| **Attack landing** | **Yes** | combat-log `DAMAGE` row (auto attack = inflictor `dota_unknown`) at the hit tick; melee hits also send `TE_DotaBloodImpact` with the **target entity handle** | DK ward hit 24:08.900 (anim 24:08.200 → launch 24:08.467 → hit 24:08.900); Riki hit 3:02.033 = 3:01.800 + 0.232 exactly, blood impact on creep #2192 same tick | tick-exact (log timestamps all sit on whole ticks) |
| Damage instance | Yes | combat-log `DAMAGE`: attacker, target, inflictor, value, health after | Lion → DK `lion_impale` 76, hp after 476 at 3:07.600 | tick-exact; 43,643 rows |
| **Cast start** | **Yes** | ability entity `m_bInAbilityPhase` goes true (also `m_flCastStartTime`); hero `TE_UnitAnimation` type 1, activity 1510 to 1515 = ability slot 1 to 6, with `castpoint` | Enigma 3:00.467 activity 1511 castpoint 0.300; Lion `lion_impale` phase at tick 4770 | 2-tick (entity) / tick-exact (message); 1,337 phase starts |
| **Cast point (spell goes off)** | **Yes** | combat-log `ABILITY` row (+ `m_fCooldown` starting) | phase start → log row: median 8 ticks (0.27 s), p10 2, p90 12 | tick-exact; 90.7% of phase starts end in a cast (the rest were cancelled) |
| Where a spell was aimed | Yes (already used) | `SpectatorPlayerUnitOrders` (position or target entity); linear projectiles via `CreateLinearProjectile` (origin, velocity, distance) | Lion spike 3:07.000 origin (7281,−4447) vel (−2071,−1884) dist 925 | tick-exact |
| Death | **Yes** | entity `m_lifeState` 0→1 (dying) →2 (dead); combat-log `DEATH` with the killer | lane creep #1703: lifeState 1 at 24:07.733, 2 at 24:09.667 | tick-exact; log and entity death fall on **the same tick in all 4,111 one-to-one cases** |
| **Which creep a last hit killed** | **Mostly, not directly** | combat log has **no entity id**, only unit names. Tie it by tick + unit name to the entity whose `m_lifeState` changed; the projectile target or blood-impact handle settles the rest | see numbers below | tick-exact |
| Hero's attack target (entity field) | **No** | there is no `m_hAttackTarget` on heroes. Only `m_flLastAttackTime` (server time of the last attack) | DK `m_flLastAttackTime` 1724.10 → 1725.50 → 1726.39 | — |
| Melee attack target at swing time | **Partly** | not in the animation message; comes from the blood impact / damage row at the hit, or the player's attack order (order 4 with target entity) | — | tick-exact at the hit |
| Missed / evaded attacks | **No explicit record** | an attack animation with no damage row after it | — | — |
| Projectile landing message | **No** | no destroy message for attack projectiles (`TE_DestroyProjectile` never appears); `expire_time` and `maximpacttime` are always 0. Landing = the damage row | — | — |
| Animation sequence / cycle | Present but not useful | `m_NetworkSequenceIndex`, `m_flStartSequenceCycle` (changes every 2 ticks) are model-internal | — | — |
| Particle effects | Not readable | manta v1.5.2 has no decoder for `CUserMsg_ParticleManager` | — | — |

## Key numbers

- **Sampling headroom.** Today heroes are sampled at 1 Hz (every 30 ticks) and creeps at 0.5 Hz (every 60 ticks). The replay
  has 15 Hz for both. That is 15x more for heroes and 30x more for creeps, and the step-3 target (10 Hz heroes, 4 to 5 Hz creeps)
  sits inside it.
- **Attacks are real events, not guesses.** Of 4,722 hero auto-attack damage rows in the match, **99.4% (4,695)** have an
  attack animation from that same hero 2 s or less earlier. For ranged heroes, 70.1% of all hero right-click rows have a projectile from
  the same hero **to the same target**. Animation start → hit: median 10 ticks (0.33 s). Projectile launch → hit: median 8 ticks.
- **Last hits.** The match has 4,449 creep deaths in the combat log and 4,969 creep entity deaths (some die with no log row, for example creeps killed
  by the game itself). Grouped by tick and unit name:
  - **90.7%** match one-to-one;
  - **8.3%** are two or more same-name creeps killed in the same tick by **the same killer** (cleave or AoE), so the attribution is still exact;
  - **1.0%** are same tick, same name, different killers;
  - **0.1%** have no match.

  That makes **99.0% exact on tick and name alone**, and the remaining 1% can be settled with the projectile target or blood-impact entity handle.
  Today's engine gets 86%.
- **Casts.** 1,337 cast starts (`m_bInAbilityPhase`); 90.7% followed by the same ability's log row within 3 s. Phase start → cast point:
  median 0.27 s.
- **Time base.** Every combat-log timestamp falls on a whole tick. `launch_tick` in projectiles is the server tick, which is the parse tick plus
  941 here (the same 31.37 s offset the extractor already measures).

## What is NOT there

- No entity ids in the combat log (the `CMsgDOTACombatLogEntry` proto has no such field). Creep identity has to come from tick +
  name + the projectile / blood-impact handles.
- No attack-target field on hero entities. No explicit miss or evade event. No "projectile landed" message.
- Nothing finer than 15 Hz for position and facing.
- Hero `m_NetworkActivity` does **not** show attacks (DK attacked several times in the fight window and it only went 1500↔1502).
  Attack animations for heroes come only from `TE_UnitAnimation` / `UnitEvent AddGesture`. Creeps do show 1503 in the entity.

## Recommendation for step 2

Add these to the extractor (new optional output block, old output unchanged):

1. **attacks**: one row per `TE_UnitAnimation` 1503/1504 from heroes, lane creeps, neutrals, towers and Roshan:
   - fields: attacker entity, start tick, cast point;
   - the target, taken from the matching `TE_Projectile` (ranged) or from the blood impact / damage row at start + cast point (melee);
   - land tick, from the damage row, or `null` when the attack was cancelled or missed;
   - ranged flag, plus projectile speed.
2. **deaths**: entity id, tick, killer slot or unit, last-hit / deny flag. Tie each log row by same-tick + unit name, then use the
   projectile / blood-impact handle for the 1% ties.
3. **casts**: phase-start tick (from `m_bInAbilityPhase`), cast tick (from the log row), slot (from the activity) and aim (from the order).
4. Use creep entity ids as track ids so deaths and attacks point at the exact track.

All of this is event-shaped and sparse, so it should cost little in file size. Positions and facing at 10/5 Hz (step 3) are
the size risk, not the events.
