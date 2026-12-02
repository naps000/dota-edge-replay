#!/usr/bin/env python3
"""Tier (a): compact per-match feature summaries for ALL fetched matches + per hero/role benchmark aggregates.
Inputs: raw/pro/explorer_*.json.gz, raw/pro/detail/*.json.gz, raw/pubs/detail_{immortal,divine}/*.json.gz, raw/pubs/publicMatches_*.json
Outputs (derived/):
  summaries/matches.ndjson.gz   one JSON object per match (snapshots, lane outcomes, objectives, kills, fights, item timings)
  summaries/matches.parquet     flat match table      (Postgres: matches)
  summaries/players.parquet     flat player-match table (Postgres: player_matches)  -- no account ids / names
  benchmarks/hero_role_benchmarks.{json,csv}, benchmarks/bracket_summary.json, benchmarks/hero_meta_listing.csv
Privacy: account_id, personaname, steam ids are dropped from derived outputs."""
import gzip, json, os, statistics as st, collections
from datetime import datetime, timezone
import pandas as pd
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paths import ROOT, WEB_DATA
CUTOFF_A = 1795478400  # 2026-11-24T00:00Z (7.42a release date)
TIER1 = ("BLAST SLAM",); TIER2 = ("DreamLeague",)
ITEMS = json.load(open(f"{ROOT}/raw/constants_items.json")); HEROES = json.load(open(f"{ROOT}/raw/constants_heroes.json"))
HNAME = {int(k): v["localized_name"] for k, v in HEROES.items()}
NPC2ID = {v["name"]: int(k) for k, v in HEROES.items()}
# "key items": crafted items (have components) or >=2000 gold, plus a few cheap core buys; raw components excluded
KEY_ITEMS = {k for k, v in ITEMS.items() if not k.startswith("recipe") and v.get("qual") != "consumable"
             and ((v.get("components") and (v.get("cost") or 0) >= 400) or (v.get("cost") or 0) >= 2000)}
KEY_ITEMS |= {"blink", "aghanims_shard", "magic_wand", "boots"} & set(ITEMS)
KEY_ITEMS -= {"aegis", "cheese", "refresher_shard", "ward_dispenser", "tome_of_knowledge", "recipe_aghanims_shard"}
MARKS = (5, 10, 15, 20)
MIN_N = 3  # hero+role rows with fewer games are dropped from benchmarks (still in players.parquet)
now = datetime.now(timezone.utc).isoformat(timespec="seconds")

def tier_of(league):
    l = league or ""
    return "tier1" if l.startswith(TIER1) else "tier2" if l.startswith(TIER2) else "community"

def at(arr, m):
    return arr[m] if arr and len(arr) > m else None

def load():
    out = []
    pm = json.load(gzip.open(f"{ROOT}/raw/pro/explorer_matches.json.gz"))
    pp = json.load(gzip.open(f"{ROOT}/raw/pro/explorer_player_matches.json.gz"))
    byid = collections.defaultdict(list)
    for p in pp["rows"]: byid[p["match_id"]].append(p)
    tfp = f"{ROOT}/raw/pro/explorer_teamfights.json.gz"
    tf = {r["match_id"]: r["teamfights"] for r in json.load(gzip.open(tfp))["rows"]} if os.path.exists(tfp) else {}
    for m in pm["rows"]:
        m = dict(m); m["players"] = byid[m["match_id"]]; m["teamfights"] = tf.get(m["match_id"])
        out.append(("pro", m, "https://api.opendota.com/api/explorer", pm["retrieved"]))
    lst = {r["match_id"]: r for r in json.load(open(f"{ROOT}/raw/pro/proMatches_list.json"))["rows"]}
    for fn in os.listdir(f"{ROOT}/raw/pro/detail"):
        m = json.load(gzip.open(f"{ROOT}/raw/pro/detail/{fn}")); m["league_name"] = lst.get(m["match_id"], {}).get("league_name")
        out.append(("pro", m, f"https://api.opendota.com/api/matches/{m['match_id']}", None))
    seen = set()  # a match listed in both brackets (rank boundary) counts once, as Immortal
    for br in ("immortal", "divine"):
        L = {r["match_id"]: r for r in json.load(open(f"{ROOT}/raw/pubs/publicMatches_{br}.json"))["rows"]}
        d = f"{ROOT}/raw/pubs/detail_{br}"
        for fn in (os.listdir(d) if os.path.isdir(d) else []):
            if fn in seen: continue
            seen.add(fn)
            m = json.load(gzip.open(f"{d}/{fn}")); m["avg_rank_tier"] = L.get(m["match_id"], {}).get("avg_rank_tier")
            out.append((br, m, f"https://api.opendota.com/api/matches/{m['match_id']}", None))
    return out

def roles(players):
    """pos estimate from OpenDota lane_role + last hits at 10 within each team-lane group."""
    res = {}
    for team in (True, False):
        grp = collections.defaultdict(list)
        for p in players:
            if (p["player_slot"] < 128) == team and p.get("lane_role"): grp[p["lane_role"]].append(p)
        for lr, ps in grp.items():
            ps.sort(key=lambda p: -(at(p.get("lh_t"), 10) or p.get("last_hits") or 0))
            core = {1: "pos1", 2: "pos2", 3: "pos3"}.get(lr)
            for i, p in enumerate(ps):
                res[p["player_slot"]] = core if (core and i == 0) else ("pos5" if lr == 1 else "pos4")
    return res

def summarise(br, m, src, retrieved):
    P = m["players"]; parsed = bool(P and P[0].get("gold_t"))
    rl = roles(P) if parsed else {}
    # lane gold at 10: team sum per lane_role
    lane_gold = collections.defaultdict(int)
    for p in P:
        if parsed and p.get("lane_role"): lane_gold[(p["player_slot"] < 128, p["lane_role"])] += at(p["gold_t"], 10) or 0
    opp = {1: 3, 3: 1, 2: 2}
    def lane_diff(rad, lr):
        if not parsed or lr not in opp or (rad, lr) not in lane_gold or (not rad, opp[lr]) not in lane_gold: return None
        return lane_gold[(rad, lr)] - lane_gold[(not rad, opp[lr])]
    lanes = {f"{'radiant' if r else 'dire'}_{n}": lane_diff(r, lr) for r in (True, False) for lr, n in ((1, "safe"), (2, "mid"), (3, "off"))}
    obj = m.get("objectives") or []
    rosh = [{"t": o["time"], "team": o.get("team")} for o in obj if o.get("type") == "CHAT_MESSAGE_ROSHAN_KILL"]
    torm = [{"t": o["time"], "team": o.get("team")} for o in obj if o.get("type") == "CHAT_MESSAGE_MINIBOSS_KILL"]
    bld = [{"t": o["time"], "key": o.get("key"), "team": o.get("team")} for o in obj if o.get("type") == "building_kill"]
    kills = []
    players = []
    for p in P:
        rad = p["player_slot"] < 128
        for k in (p.get("kills_log") or []):
            kills.append({"t": k["time"], "killer": p["hero_id"], "victim": NPC2ID.get(k["key"])})
        it = {}
        for e in (p.get("purchase_log") or []):
            if e["key"] in KEY_ITEMS and e["key"] not in it: it[e["key"]] = e["time"]
        dur = m["duration"] or 1
        players.append({
            "slot": p["player_slot"], "team": "radiant" if rad else "dire", "hero_id": p["hero_id"], "hero": HNAME.get(p["hero_id"]),
            "win": rad == m["radiant_win"], "lane_role": p.get("lane_role"), "is_roaming": p.get("is_roaming"), "role": rl.get(p["player_slot"]),
            "rank_tier": p.get("rank_tier"), "kills": p.get("kills"), "deaths": p.get("deaths"), "assists": p.get("assists"),
            "deaths_per10": round(p["deaths"] / (dur / 600), 3) if p.get("deaths") is not None else None,
            "last_hits": p.get("last_hits"), "denies": p.get("denies"), "gpm": p.get("gold_per_min"), "xpm": p.get("xp_per_min"),
            "net_worth": p.get("net_worth"), "hero_damage": p.get("hero_damage"), "tower_damage": p.get("tower_damage"), "hero_healing": p.get("hero_healing"),
            "snap": {str(t): {"lh": at(p.get("lh_t"), t), "gold": at(p.get("gold_t"), t), "xp": at(p.get("xp_t"), t), "dn": at(p.get("dn_t"), t)} for t in MARKS} if parsed else None,
            "lane_gold_diff10": lane_diff(rad, p.get("lane_role")),
            "mid_gold_diff10": lane_diff(rad, 2),
            "items_first_purchase": it if parsed else None,
            "final_items": [ITEMS_BY_ID.get(p.get(f"item_{i}")) for i in range(6)] + [ITEMS_BY_ID.get(p.get("item_neutral"))],
            "obs_placed": len(p.get("obs_log") or []) if parsed else None, "sen_placed": len(p.get("sen_log") or []) if parsed else None,
            "camps_stacked": p.get("camps_stacked"), "teamfight_participation": p.get("teamfight_participation"),
        })
    kills.sort(key=lambda k: k["t"])
    fights = []
    for f in (m.get("teamfights") or []):
        g = {"radiant": 0, "dire": 0}; dd = {"radiant": 0, "dire": 0}
        for i, fp in enumerate(f.get("players") or []):
            side = "radiant" if i < 5 else "dire"; g[side] += fp.get("gold_delta", 0); dd[side] += fp.get("deaths", 0)
        fights.append({"start": f["start"], "end": f["end"], "deaths": f.get("deaths"), "deaths_by_team": dd, "gold_delta": g})
    ga, xa = m.get("radiant_gold_adv") or [], m.get("radiant_xp_adv") or []
    league = m.get("league_name")
    return {
        "match_id": m["match_id"], "bracket": br, "tier": tier_of(league) if br == "pro" else None, "league": league if br == "pro" else None,
        "patch": "7.42a" if m["start_time"] >= CUTOFF_A else "7.42", "start_time": m["start_time"], "duration": m["duration"],
        "radiant_win": m["radiant_win"], "radiant_score": m.get("radiant_score"), "dire_score": m.get("dire_score"),
        "avg_rank_tier": m.get("avg_rank_tier"), "parsed": parsed, "first_blood_time": m.get("first_blood_time"),
        "gold_adv": ga, "xp_adv": xa, "lanes_gold_diff10": lanes, "roshan": rosh, "tormentor": torm, "buildings": bld,
        "kills": kills, "fights": fights, "picks_bans": m.get("picks_bans"), "players": players,
        "source": src, "retrieved": retrieved,
    }

ITEMS_BY_ID = {v["id"]: k for k, v in ITEMS.items() if "id" in v}

def med(xs):
    xs = [x for x in xs if x is not None]
    return round(st.median(xs), 1) if xs else None

def outcome(d):
    return None if d is None else "won" if d > 1000 else "lost" if d < -1000 else "even"

def bench(S):
    rows = []
    groups = collections.defaultdict(list)
    for s in S:
        if not s["parsed"]: continue
        scopes = [s["patch"]] + (["7.42+7.42a"] if s["bracket"] == "pro" else [])
        brs = [s["bracket"]] + (["pro_t1t2"] if s["bracket"] == "pro" and s["tier"] in ("tier1", "tier2") else [])
        for p in s["players"]:
            if not p["role"]: continue
            for sc in scopes:
                for b in brs:
                    groups[(b, sc, p["hero_id"], p["role"])].append((s, p))
    for (b, sc, hid, role), L in groups.items():
        n = len(L)
        if n < MIN_N: continue
        ts = [s["start_time"] for s, _ in L]
        r = {"bracket": b, "patch_scope": sc, "hero_id": hid, "hero": HNAME.get(hid), "role": role, "n": n,
             "win_rate": round(sum(p["win"] for _, p in L) / n, 3),
             "date_from": datetime.fromtimestamp(min(ts), timezone.utc).date().isoformat(), "date_to": datetime.fromtimestamp(max(ts), timezone.utc).date().isoformat(),
             "source": "OpenDota explorer player_matches" if b.startswith("pro") else "OpenDota /api/matches (parsed)"}
        for t in MARKS:
            for k in ("lh", "gold", "xp"):
                r[f"{k}_{t}_med"] = med([p["snap"][str(t)][k] for _, p in L if p["snap"]])
        r["deaths_per10_med"] = med([p["deaths_per10"] for _, p in L])
        oc = collections.Counter(outcome(p["lane_gold_diff10"]) for _, p in L)
        k_ = sum(v for kk, v in oc.items() if kk)
        r.update({"lane_n": k_, "lane_won_pct": round(oc["won"] / k_, 3) if k_ else None, "lane_even_pct": round(oc["even"] / k_, 3) if k_ else None,
                  "lane_lost_pct": round(oc["lost"] / k_, 3) if k_ else None, "lane_gold_diff10_med": med([p["lane_gold_diff10"] for _, p in L])})
        ml = [p for _, p in L if p["mid_gold_diff10"] is not None and p["mid_gold_diff10"] < -1000]
        r["n_mid_lost"] = len(ml); r["win_rate_mid_lost"] = round(sum(p["win"] for p in ml) / len(ml), 3) if ml else None
        cnt = collections.defaultdict(list)
        for _, p in L:
            for it, t in (p["items_first_purchase"] or {}).items(): cnt[it].append(t)
        items = sorted(cnt.items(), key=lambda kv: -len(kv[1]))
        r["items"] = [{"item": it, "buy_rate": round(len(v) / n, 3), "n": len(v), "median_t": med(v)} for it, v in items if len(v) / n >= 0.15][:15]
        rows.append(r)
    rows.sort(key=lambda r: (r["bracket"], r["patch_scope"], r["role"], -r["n"]))
    return rows

def bracket_summary(S):
    out = []
    keys = collections.defaultdict(list)
    for s in S:
        keys[(s["bracket"], s["patch"])].append(s)
        if s["bracket"] == "pro": keys[("pro", "7.42+7.42a")].append(s)
        if s["bracket"] == "pro" and s["tier"] in ("tier1", "tier2"): keys[("pro_t1t2", s["patch"])].append(s)
    for (b, sc), L in sorted(keys.items()):
        P = [s for s in L if s["parsed"]]
        ft = [s["tormentor"][0]["t"] for s in P if s["tormentor"]]; fr = [s["roshan"][0]["t"] for s in P if s["roshan"]]
        ml = []
        for s in P:
            for side in ("radiant", "dire"):
                d = s["lanes_gold_diff10"][f"{side}_mid"]
                if d is not None and d < -1000: ml.append(s["radiant_win"] == (side == "radiant"))
        ts = [s["start_time"] for s in L]
        out.append({"bracket": b, "patch_scope": sc, "matches": len(L), "parsed": len(P), "duration_med_s": med([s["duration"] for s in L]),
                    "first_tormentor_med_s": med(ft), "tormentor_n": len(ft), "first_roshan_med_s": med(fr), "roshan_n": len(fr),
                    "team_win_rate_mid_lost": round(sum(ml) / len(ml), 3) if ml else None, "n_mid_lost": len(ml),
                    "date_from": datetime.fromtimestamp(min(ts), timezone.utc).isoformat(), "date_to": datetime.fromtimestamp(max(ts), timezone.utc).isoformat()})
    return out

def listing_meta():
    rows = []
    for br in ("immortal", "divine"):
        L = json.load(open(f"{ROOT}/raw/pubs/publicMatches_{br}.json"))
        c = collections.defaultdict(lambda: [0, 0])
        for m in L["rows"]:
            for h in m["radiant_team"]: c[h][0] += 1; c[h][1] += m["radiant_win"]
            for h in m["dire_team"]: c[h][0] += 1; c[h][1] += not m["radiant_win"]
        n = len(L["rows"])
        for h, (g, w) in c.items():
            rows.append({"bracket": br, "hero_id": h, "hero": HNAME.get(h), "games": g, "pick_rate": round(g / n, 4), "win_rate": round(w / g, 4),
                         "matches_in_sample": n, "source": L["source"], "retrieved": L["retrieved"]})
    return pd.DataFrame(rows).sort_values(["bracket", "games"], ascending=[True, False])

if __name__ == "__main__":
    S = [summarise(*x) for x in load()]
    os.makedirs(f"{ROOT}/derived/summaries", exist_ok=True); os.makedirs(f"{ROOT}/derived/benchmarks", exist_ok=True)
    with gzip.open(f"{ROOT}/derived/summaries/matches.ndjson.gz", "wt") as f:
        for s in S: f.write(json.dumps(s, separators=(",", ":")) + "\n")
    mt = pd.DataFrame([{k: v for k, v in s.items() if k not in ("players", "kills", "fights", "picks_bans", "buildings", "gold_adv", "xp_adv", "roshan", "tormentor", "lanes_gold_diff10")}
                       | {f"lane_{k}": v for k, v in s["lanes_gold_diff10"].items()}
                       | {"gold_adv_10": at(s["gold_adv"], 10), "gold_adv_20": at(s["gold_adv"], 20), "first_roshan_t": s["roshan"][0]["t"] if s["roshan"] else None,
                          "first_tormentor_t": s["tormentor"][0]["t"] if s["tormentor"] else None,
                          "gold_adv_json": json.dumps(s["gold_adv"]), "xp_adv_json": json.dumps(s["xp_adv"]), "objectives_json": json.dumps({"roshan": s["roshan"], "tormentor": s["tormentor"], "buildings": s["buildings"]}),
                          "kills_json": json.dumps(s["kills"]), "fights_json": json.dumps(s["fights"])} for s in S])
    mt.to_parquet(f"{ROOT}/derived/summaries/matches.parquet", compression="zstd", index=False)
    pr = []
    for s in S:
        for p in s["players"]:
            row = {"match_id": s["match_id"], "bracket": s["bracket"], "patch": s["patch"], "tier": s["tier"]}
            row |= {k: v for k, v in p.items() if k not in ("snap", "items_first_purchase", "final_items")}
            for t in MARKS:
                for k in ("lh", "gold", "xp", "dn"): row[f"{k}_{t}"] = p["snap"][str(t)][k] if p["snap"] else None
            row["items_first_purchase_json"] = json.dumps(p["items_first_purchase"]); row["final_items"] = ",".join(i or "" for i in p["final_items"])
            pr.append(row)
    pd.DataFrame(pr).to_parquet(f"{ROOT}/derived/summaries/players.parquet", compression="zstd", index=False)
    B = bench(S)
    json.dump({"generated": now, "lane_outcome_rule": "team gold_t sum of players in the lane at 10:00 vs the opposing lane (safe<->off, mid<->mid); won >+1000, lost <-1000",
               "role_rule": "OpenDota lane_role; within each team-lane, highest LH@10 = core (safe pos1, mid pos2, off pos3), others pos5 (safe) / pos4",
               "min_n": MIN_N, "rows": B}, open(f"{ROOT}/derived/benchmarks/hero_role_benchmarks.json", "w"), separators=(",", ":"))
    pd.DataFrame([{k: v for k, v in r.items() if k != "items"} | {"top_items": "; ".join(f"{i['item']} {i['buy_rate']:.0%}@{(i['median_t'] or 0)/60:.1f}m" for i in r["items"])} for r in B]).to_csv(f"{ROOT}/derived/benchmarks/hero_role_benchmarks.csv", index=False)
    json.dump({"generated": now, "rows": bracket_summary(S)}, open(f"{ROOT}/derived/benchmarks/bracket_summary.json", "w"), indent=1)
    listing_meta().to_csv(f"{ROOT}/derived/benchmarks/hero_meta_listing.csv", index=False)
    c = collections.Counter((s["bracket"], s["patch"], s["parsed"]) for s in S)
    print(sorted(c.items()))
