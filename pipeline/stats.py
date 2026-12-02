#!/usr/bin/env python3
"""Stats dataset: one small JSON line per match, for benchmarks and analysis across thousands of games.

A playback file (web/public/data/matches/<id>.json.gz, 0.2-0.5 MB) stores every position every second.
The stats line keeps only what comparisons need: per-minute net worth / XP / last hits per player, lanes,
K/D/A, item timings, kills, wards and objectives. Lines live in data/stats/<patch>.jsonl, sorted by match id.

Usage:
  python3 pipeline/stats.py            # (re)build lines for every published match (timelines are fetched from Vercel Blob)
  python3 pipeline/stats.py --info     # print dataset size per patch
  python3 pipeline/stats.py --benchmarks   # write companion/benchmarks.json (median last hits per position and minute)

Line format (v2), times in game-clock seconds, positions in world units:
  id, patch, start, dur, win ("radiant"|"dire"), tier, league?, teams?, score [radiant, dire]
  players[10] (5 Radiant then 5 Dire):
    hero, team, lane ("top"|"mid"|"bot" by average position in minutes 1-8), lane_xy, level, kda [k, d, a],
    nw / xp / lh / dn: value at every minute mark 0, 1, 2, ...
    items [[t, name], ...] first time each non-consumable item is carried, final [6 slots], neutral
    obs / sentry: wards placed
    pos: estimated position 1-5 (richest mid-laner is 2, the rest ranked by net worth at 20:00)
    lvl6: time the hero reached level 6 (-1 if never)
    zone: one letter per minute (where the hero was at m:30), from the hero's own side of the map:
          B own base, S safe lane, M mid lane, O off lane, J own jungle, E enemy jungle, R river, X enemy base, D dead
    inv: times of every kill or assist (kill involvement)
    smokes: times the hero used Smoke of Deceit
    ult: times the hero cast its ultimate (only in lines built from a full timeline; absent otherwise)
    lv: times the hero reached levels 2-7 (-1 if never), for power spikes by level
  kills [[t, killer_slot (-1 = not a hero), victim_slot, x, y], ...]
  wards [[t, slot, type (0 obs, 1 sentry), x, y, lifetime_s or -1], ...]
  objectives [[t, type, team, name], ...]   type: building_kill | roshan_kill | tormentor_kill | aegis_*
"""
import gzip, json, os, re, sys
from itertools import accumulate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "web", "public", "data")
STATS_DIR = os.environ.get("STATS_DIR") or os.path.join(ROOT, "data", "stats")  # STATS_DIR: write elsewhere, merge later
VERSION = 2
CONSUMABLES = {
    "tango", "tango_single", "clarity", "flask", "faerie_fire", "enchanted_mango", "tpscroll", "ward_observer", "ward_sentry",
    "ward_dispenser", "dust", "smoke_of_deceit", "blood_grenade", "tome_of_knowledge", "bottle", "branches", "famango", "great_famango",
    "greater_famango", "royal_jelly", "cheese", "aegis", "refresher_shard", "aghanims_shard", "aghanims_shard_roshan", "ultimate_scepter_roshan",
    "infused_raindrop", "madstone_bundle",
}
OBJECTIVES = {"building_kill", "roshan_kill", "tormentor_kill", "aegis_pickup", "aegis_stolen", "aegis_denied"}


def zone_of(x, y, team):
    """Map area for a position, seen from the hero's own side (the map is mirrored for Dire)."""
    if team == 3:
        x, y = -x, -y
    if x + y < -9800:
        return "B"
    if x + y > 9800:
        return "X"
    if y < -5200 or x > 5600:   # bottom and right edges: Radiant's safe lane
        return "S"
    if x < -5600 or y > 5200:   # left and top edges: Radiant's off lane
        return "O"
    if abs(x - y) < 1300:
        return "M"
    if abs(x + y) < 1300:
        return "R"
    return "J" if x + y < 0 else "E"


_ULTS = None


def ult_of(hero):
    """Ability id of a hero's ultimate, from companion/abilities.json."""
    global _ULTS
    if _ULTS is None:
        path = os.path.join(ROOT, "companion", "abilities.json")
        heroes = json.load(open(path))["heroes"] if os.path.exists(path) else {}
        _ULTS = {k: next((s["id"] for s in h["skills"] if s["ult"]), None) for k, h in heroes.items()}
    return _ULTS.get(hero.replace("npc_dota_hero_", ""))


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
    inv = [[] for _ in range(10)]
    smokes = [[] for _ in range(10)]
    for e in d["events"]:
        if e["type"] == "item_use" and e.get("name") == "smoke_of_deceit" and e["hero"] >= 0:
            smokes[e["hero"]].append(round(e["t"]))
    ults = [[] for _ in range(10)]
    ult_ids = [ult_of(h["name"]) for h in d["heroes"]]
    for e in d["events"]:
        if e["type"] == "ability" and 0 <= e["hero"] < 10 and e.get("name") == ult_ids[e["hero"]]:
            if not ults[e["hero"]] or e["t"] - ults[e["hero"]][-1] > 2:  # one cast can log several rows
                ults[e["hero"]].append(round(e["t"]))
    half = [next((k for k, t in enumerate(T) if t >= m * 60 + 30), None) for m in range(int(meta["game_end_t"] // 60))]
    kills = []
    for e in d["events"]:
        if e["type"] != "kill" or "reincarnated" in e.get("extra", ""):
            continue
        if e["hero"] >= 0:
            kda[e["hero"]][0] += 1
            inv[e["hero"]].append(round(e["t"]))
        kda[e["target"]][1] += 1
        am = re.search(r"assists=([\d,]+)", e.get("extra", ""))
        for s in (am.group(1).split(",") if am else []):
            if int(s) != e["hero"]:
                kda[int(s)][2] += 1
                inv[int(s)].append(round(e["t"]))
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
        zone = "".join("D" if not s["alive"][k] else zone_of(s["x"][k], s["y"][k], h["team"]) for k in half if k is not None)
        lvl6 = next((round(T[k]) for k, v in enumerate(s["level"]) if v >= 6), -1)
        lv = [next((round(T[k]) for k, v in enumerate(s["level"]) if v >= L), -1) for L in range(2, 8)]
        players.append({
            "hero": h["name"].replace("npc_dota_hero_", ""), "team": "radiant" if h["team"] == 2 else "dire",
            "lane": lane, "lane_xy": [lx, ly], "level": s["level"][-1], "kda": kda[h["slot"]],
            "nw": [s["net_worth"][k] for k in marks], "xp": [s["xp"][k] for k in marks],
            "lh": [s["lh"][k] for k in marks], "dn": [s["dn"][k] for k in marks],
            "items": items, "final": final, "neutral": neutral,
            "obs": sum(w["type"] == "obs" for w in own), "sentry": sum(w["type"] == "sentry" for w in own),
            "lvl6": lvl6, "zone": zone, "inv": inv[h["slot"]], "smokes": smokes[h["slot"]], "ult": ults[h["slot"]], "lv": lv,
        })
    for team in ("radiant", "dire"):
        pos, ranked = position_of([p for p in players if p["team"] == team])
        for k, p in zip(pos, ranked):
            p["pos"] = k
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


def position_of(players, minute=20):
    """Positions 1-5 for one team's five players: the richest mid-laner is 2, the others are ranked by net worth."""
    m = min(minute, len(players[0]["nw"]) - 1)
    rich = sorted(players, key=lambda p: -p["nw"][m])
    mid = next((p for p in rich if p["lane"] == "mid"), None)
    order = iter([1, 3, 4, 5] if mid else [1, 2, 3, 4, 5])
    return [2 if p is mid else next(order) for p in rich], rich


def benchmarks():
    """Median last hits at 5/10/15/20 minutes per position, from pro and top-bracket games."""
    from statistics import median
    samples = {}
    rows = [r for r in load_all().values() if r["tier"] in ("pro", "high_mmr")]
    for r in rows:
        for team in ("radiant", "dire"):
            pos, players = position_of([p for p in r["players"] if p["team"] == team])
            for k, p in zip(pos, players):
                for minute in (5, 10, 15, 20):
                    if minute < len(p["lh"]):
                        samples.setdefault(k, {}).setdefault(minute, []).append(p["lh"][minute])
    out = {"matches": len(rows), "source": "data/stats (pro and top-bracket matches)",
           "last_hits": {str(k): {str(m): round(median(v)) for m, v in sorted(ms.items())} for k, ms in sorted(samples.items())}}
    path = os.path.join(ROOT, "companion", "benchmarks.json")
    with open(path, "w") as f:
        json.dump(out, f, indent=1)
    print(f"wrote {path} from {len(rows)} matches: {out['last_hits']}")


def main():
    if "--benchmarks" in sys.argv:
        return benchmarks()
    if "--info" in sys.argv:
        for f in sorted(os.listdir(STATS_DIR)):
            p = os.path.join(STATS_DIR, f)
            n = sum(1 for _ in open(p))
            print(f"{f}: {n} matches, {os.path.getsize(p)/1e3:.0f} KB ({os.path.getsize(p)/1e3/max(1,n):.1f} KB/match, "
                  f"{len(gzip.compress(open(p,'rb').read()))/1e3/max(1,n):.1f} KB gzipped)")
        return
    save(from_index())


def from_index(only_missing=False):
    """Stats lines for every match in web/public/data/index.json, decoded from its core timeline on Vercel Blob.

    Timelines are cached in $STATS_CACHE (default: the system temp folder). Needs numpy and zstandard.
    """
    import tempfile, urllib.request
    sys.path.insert(0, os.path.join(ROOT, "pipeline", "dataset"))
    import timeline_codec
    cache = os.environ.get("STATS_CACHE") or os.path.join(tempfile.gettempdir(), "dota-edge-detl")
    os.makedirs(cache, exist_ok=True)
    have = {k for k, r in load_all().items() if r.get("v") == VERSION} if only_missing else set()
    index = json.load(open(os.path.join(DATA, "index.json")))
    rows = []
    for n, m in enumerate(index["matches"], 1):
        if int(m["match_id"]) in have:
            continue
        path = os.path.join(cache, f"{m['match_id']}.core.detl")
        if not os.path.exists(path):
            req = urllib.request.Request(m["core"], headers={"User-Agent": "dota-edge-stats/0.3"})
            with urllib.request.urlopen(req, timeout=120) as r, open(path + ".part", "wb") as f:
                f.write(r.read())
            os.replace(path + ".part", path)
        d = timeline_codec.decode_core(open(path, "rb").read())
        for k in ("tier", "league", "teams", "start_time", "radiant_win", "radiant_score", "dire_score", "patch"):
            if m.get(k) is not None:  # the index is the source of truth for match metadata
                d["meta"][k] = m[k]
        rows.append(summarize(d))
        if n % 50 == 0:
            print(f"  {n}/{len(index['matches'])}")
    print(f"built {len(rows)} stats lines from the published timelines")
    return rows


if __name__ == "__main__":
    main()
