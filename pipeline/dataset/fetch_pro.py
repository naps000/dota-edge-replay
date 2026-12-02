#!/usr/bin/env python3
"""Pro matches on patch 7.42/7.42a.
1) /api/proMatches paginated back to PATCH_START (lists every league game OpenDota knows, incl. amateur leagues)
2) Explorer SQL: full matches + player_matches rows for 7.42 league games (tiers from leagues table)
3) /api/matches/{id} detail for proMatches entries the explorer lacks (capped)."""
import json, os, sys, gzip
from odlib import req, sql, wjson, ROOT, now, QuotaStop
PATCH_START = 1795017600  # 2026-11-18T16:00Z (Nov 19 00:00 Manila); explorer match_patch is authoritative
OUT = os.path.join(ROOT, "raw", "pro")
cap_detail = int(sys.argv[1]) if len(sys.argv) > 1 else 150

# 1. proMatches listing
lst, lt = [], None
while True:
    page = req("/proMatches", {"less_than_match_id": lt} if lt else None)
    if not page:
        break
    lst += page
    lt = page[-1]["match_id"]
    if page[-1]["start_time"] < PATCH_START:
        break
lst = [m for m in lst if m["start_time"] >= PATCH_START]
wjson(f"{OUT}/proMatches_list.json", {"retrieved": now(), "source": "https://api.opendota.com/api/proMatches", "rows": lst})
print("proMatches since patch:", len(lst))

# 2. explorer bulk
meta = sql("""select m.match_id, mp.patch, l.tier, l.name league_name, m.leagueid, m.start_time, m.duration, m.radiant_win,
 m.radiant_team_id, m.dire_team_id, rt.name radiant_name, dt.name dire_name, m.series_id, m.series_type,
 m.radiant_score, m.dire_score, m.first_blood_time, m.picks_bans, m.radiant_gold_adv, m.radiant_xp_adv, m.objectives,
 m.cluster, m.replay_salt, m.version
 from matches m join match_patch mp using(match_id) left join leagues l using(leagueid)
 left join teams rt on rt.team_id=m.radiant_team_id left join teams dt on dt.team_id=m.dire_team_id
 where mp.patch like '7.42%' order by m.match_id""")
print("explorer 7.42 league matches:", len(meta))
ids = [r["match_id"] for r in meta]
cols = ("match_id, account_id, player_slot, hero_id, kills, deaths, assists, last_hits, denies, gold_per_min, xp_per_min, net_worth, level,"
        " hero_damage, tower_damage, hero_healing, stuns, item_0,item_1,item_2,item_3,item_4,item_5, backpack_0,backpack_1,backpack_2, item_neutral,"
        " lane, lane_role, is_roaming, gold_t, xp_t, lh_t, dn_t, times, purchase_log, kills_log, buyback_log, obs_log, sen_log, runes_log,"
        " teamfight_participation, towers_killed, roshans_killed, camps_stacked, creeps_stacked, party_size, killed_by, permanent_buffs, ability_upgrades_arr, lane_pos")
players = []
for i in range(0, len(ids), 15):
    chunk = ",".join(map(str, ids[i:i+15]))
    players += sql(f"select {cols} from player_matches where match_id in ({chunk})")
print("player rows:", len(players))
# keep lane_pos out of the main file (big); store separately
lane_pos = {f"{p['match_id']}_{p['player_slot']}": p.pop("lane_pos") for p in players}
with gzip.open(f"{OUT}/explorer_matches.json.gz", "wt") as f:
    json.dump({"retrieved": now(), "source": "https://api.opendota.com/api/explorer (matches, match_patch, leagues, teams)", "rows": meta}, f)
with gzip.open(f"{OUT}/explorer_player_matches.json.gz", "wt") as f:
    json.dump({"retrieved": now(), "source": "https://api.opendota.com/api/explorer (player_matches)", "rows": players}, f)
with gzip.open(f"{OUT}/explorer_lane_pos.json.gz", "wt") as f:
    json.dump(lane_pos, f)

# 3. details for listing entries not in explorer (amateur/unclassified leagues), capped
have = set(ids)
missing = [m["match_id"] for m in lst if m["match_id"] not in have]
os.makedirs(f"{OUT}/detail", exist_ok=True)
got = fail = 0
for mid in missing[:cap_detail]:
    p = f"{OUT}/detail/{mid}.json.gz"
    if os.path.exists(p):
        got += 1; continue
    try:
        d = req(f"/matches/{mid}")
    except QuotaStop as e:
        print("stop:", e); break
    if not d:
        fail += 1; continue
    with gzip.open(p, "wt") as f:
        json.dump(d, f)
    got += 1
print(f"detail for non-explorer listing matches: {got} ok, {fail} failed, {max(0,len(missing)-cap_detail)} skipped by cap")
