#!/usr/bin/env python3
"""Stats dataset: one small JSON line per match, for benchmarks and analysis across thousands of games.

A playback file (web/public/data/matches/<id>.json.gz, 0.2-0.5 MB) stores every position every second.
The stats line keeps only what comparisons need: per-minute net worth / XP / last hits per player, lanes,
K/D/A, item timings, kills, wards and objectives. Lines live in data/stats/<patch>.jsonl, sorted by match id.

Usage:
  python3 pipeline/stats.py            # (re)build lines for every playback file in web/public/data
  python3 pipeline/stats.py --info     # print dataset size per patch

Line format (v1), times in game-clock seconds, positions in world units:
  id, patch, start, dur, win ("radiant"|"dire"), tier, league?, teams?, score [radiant, dire]
  players[10] (5 Radiant then 5 Dire):
    hero, team, lane ("top"|"mid"|"bot" by average position in minutes 1-8), lane_xy, level, kda [k, d, a],
    nw / xp / lh / dn: value at every minute mark 0, 1, 2, ...
    items [[t, name], ...] first time each non-consumable item is carried, final [6 slots], neutral
    obs / sentry: wards placed
  kills [[t, killer_slot (-1 = not a hero), victim_slot, x, y], ...]
  wards [[t, slot, type (0 obs, 1 sentry), x, y, lifetime_s or -1], ...]
  objectives [[t, type, team, name], ...]   type: building_kill | roshan_kill | tormentor_kill | aegis_*
"""
import gzip, json, os, re, sys
from itertools import accumulate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "web", "public", "data")
STATS_DIR = os.path.join(ROOT, "data", "stats")
VERSION = 1
CONSUMABLES = {
    "tango", "tango_single", "clarity", "flask", "faerie_fire", "enchanted_mango", "tpscroll", "ward_observer", "ward_sentry",
    "ward_dispenser", "dust", "smoke_of_deceit", "blood_grenade", "tome_of_knowledge", "bottle", "branches", "famango", "great_famango",
    "greater_famango", "royal_jelly", "cheese", "aegis", "refresher_shard", "aghanims_shard", "aghanims_shard_roshan", "ultimate_scepter_roshan",
    "infused_raindrop", "madstone_bundle",
}
OBJECTIVES = {"building_kill", "roshan_kill", "tormentor_kill", "aegis_pickup", "aegis_stolen", "aegis_denied"}


def summarize(d):
    """Build the stats line from a decoded-on-disk (schema 3) match dict."""
    meta, T = d["meta"], d["frames"]["t"]
    # frame index of each minute mark: last sample at or before 0:00, 1:00, ...
    marks, i = [], 0
    for m in range(int(meta["game_end_t"] // 60) + 1):
        while i + 1 < len(T) and T[i + 1] <= m * 60:
            i += 1
        marks.append(i)
    early = [k for k, t in enumerate(T) if 60 <= t <= 480]
    kda = [[0, 0, 0] for _ in range(10)]
    kills = []
    for e in d["events"]:
        if e["type"] != "kill" or "reincarnated" in e.get("extra", ""):
            continue
        if e["hero"] >= 0:
            kda[e["hero"]][0] += 1
        kda[e["target"]][1] += 1
        am = re.search(r"assists=([\d,]+)", e.get("extra", ""))
        for s in (am.group(1).split(",") if am else []):
            if int(s) != e["hero"]:
                kda[int(s)][2] += 1
        kills.append([round(e["t"]), e["hero"], e["target"], int(e.get("x", 0)), int(e.get("y", 0))])
    players = []
    for h in d["heroes"]:
        s = {k: list(accumulate(v)) for k, v in d["frames"]["heroes"][h["slot"]].items()}
        lx = round(sum(s["x"][k] for k in early) / max(1, len(early)))
        ly = round(sum(s["y"][k] for k in early) / max(1, len(early)))
        lane = "mid" if abs(lx - ly) < 2500 else "top" if ly > lx else "bot"
        seen, items, final = set(), [], [""] * 6
        for c in d["inventory"][h["slot"]]:
            for it in c["items"][:9]:
                if it and it not in seen and it not in CONSUMABLES and not it.startswith("recipe"):
                    seen.add(it)
                    items.append([round(c["t"]), it])
            final, neutral = c["items"][:6], c["items"][10]
        own = [w for w in d["wards"] if w["owner"] == h["slot"]]
        players.append({
            "hero": h["name"].replace("npc_dota_hero_", ""), "team": "radiant" if h["team"] == 2 else "dire",
            "lane": lane, "lane_xy": [lx, ly], "level": s["level"][-1], "kda": kda[h["slot"]],
            "nw": [s["net_worth"][k] for k in marks], "xp": [s["xp"][k] for k in marks],
            "lh": [s["lh"][k] for k in marks], "dn": [s["dn"][k] for k in marks],
            "items": items, "final": final, "neutral": neutral,
            "obs": sum(w["type"] == "obs" for w in own), "sentry": sum(w["type"] == "sentry" for w in own),
        })
    out = {
        "v": VERSION, "id": int(meta["match_id"]), "patch": meta.get("patch", ""), "start": meta.get("start_time"),
        "dur": round(meta["game_end_t"]), "win": "radiant" if meta.get("radiant_win") else "dire", "tier": meta.get("tier", "personal"),
    }
    for k in ("league", "teams"):
        if meta.get(k):
            out[k] = meta[k]
    out.update({
        "score": [meta.get("radiant_score"), meta.get("dire_score")], "players": players, "kills": kills,
        "wards": [[round(w["t0"]), w["owner"], int(w["type"] == "sentry"), int(w["x"]), int(w["y"]),
                   round(w["t1"] - w["t0"]) if w["t1"] is not None else -1] for w in d["wards"]],
        "objectives": [[round(e["t"]), e["type"], e.get("team", 0), e.get("name", "")] for e in d["events"] if e["type"] in OBJECTIVES],
    })
    return out


def path_for(patch):
    return os.path.join(STATS_DIR, f"{patch or 'unknown'}.jsonl")


def load_all():
    """{match_id: line dict} across every patch file."""
    out = {}
    if os.path.isdir(STATS_DIR):
        for f in sorted(os.listdir(STATS_DIR)):
            if f.endswith(".jsonl"):
                for line in open(os.path.join(STATS_DIR, f)):
                    if line.strip():
                        row = json.loads(line)
                        out[row["id"]] = row
    return out


def save(rows):
    """Merge rows into the per-patch files, one match per line, sorted by id (stable diffs)."""
    by_patch = {}
    for r in rows:
        by_patch.setdefault(r["patch"], []).append(r)
    os.makedirs(STATS_DIR, exist_ok=True)
    for patch, new in by_patch.items():
        p = path_for(patch)
        cur = {}
        if os.path.exists(p):
            cur = {r["id"]: r for r in map(json.loads, filter(str.strip, open(p)))}
        cur.update({r["id"]: r for r in new})
        with open(p, "w") as f:
            for k in sorted(cur):
                f.write(json.dumps(cur[k], separators=(",", ":"), ensure_ascii=False) + "\n")


def main():
    if "--info" in sys.argv:
        for f in sorted(os.listdir(STATS_DIR)):
            p = os.path.join(STATS_DIR, f)
            n = sum(1 for _ in open(p))
            print(f"{f}: {n} matches, {os.path.getsize(p)/1e3:.0f} KB ({os.path.getsize(p)/1e3/max(1,n):.1f} KB/match, "
                  f"{len(gzip.compress(open(p,'rb').read()))/1e3/max(1,n):.1f} KB gzipped)")
        return
    index = json.load(open(os.path.join(DATA, "index.json")))
    rows = [summarize(json.load(gzip.open(os.path.join(DATA, m["file"]), "rt"))) for m in index["matches"]]
    save(rows)
    print(f"wrote {len(rows)} stats lines to {STATS_DIR}")


if __name__ == "__main__":
    main()
