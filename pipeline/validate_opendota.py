#!/usr/bin/env python3
"""Cross-check built match files against OpenDota's own parse (needs the match parsed on OpenDota).

Checks per match: duration, hero deaths per hero, kill timestamps (±1.5 s), final level, and XP (±2%) / last hits (±1)
at 10:00. Prints a short report; exit 1 on large mismatches.
Usage: python3 pipeline/validate_opendota.py [match_id ...]   (default: all in web/public/data/index.json)
"""
import gzip, json, os, sys, urllib.request
from itertools import accumulate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "web", "public", "data")


UA = {"User-Agent": "dota-edge-replay-validate/0.2"}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return json.load(r)


def od(mid):
    return get(f"https://api.opendota.com/api/matches/{mid}")


def main():
    ids = sys.argv[1:] or [m["match_id"] for m in json.load(open(os.path.join(DATA, "index.json")))["matches"]]
    heroes_const = get("https://api.opendota.com/api/constants/heroes")
    name_by_id = {int(k): v["name"] for k, v in heroes_const.items()}
    bad = 0
    for mid in ids:
        d = json.load(gzip.open(os.path.join(DATA, "matches", f"{mid}.json.gz"), "rt"))
        m = od(mid)
        if not m.get("version"):
            print(f"{mid}: OpenDota has not parsed this match yet (POST https://api.opendota.com/api/request/{mid}); skipped")
            continue
        T = d["frames"]["t"]
        i10 = max(k for k in range(len(T)) if T[k] <= 600)  # last sample at or before 10:00
        near = lambda a, b: abs(a - b) <= max(5, 0.02 * abs(b))  # 1 s sampling vs OpenDota's minute marks
        slot = {h["name"]: h["slot"] for h in d["heroes"]}
        kills = [e for e in d["events"] if e["type"] == "kill" and "reincarnated" not in (e.get("extra") or "")]
        mism = []
        for p in m["players"]:
            n = name_by_id[p["hero_id"]]
            s = slot.get(n)
            if s is None:
                mism.append(f"hero {n} missing"); continue
            S = {k: list(accumulate(v)) for k, v in d["frames"]["heroes"][s].items()}  # series are delta-encoded
            deaths = sum(1 for e in kills if e["target"] == s)
            if deaths != p["deaths"]:
                mism.append(f"{n} deaths {deaths} vs {p['deaths']}")
            if S["level"][-1] != p["level"]:
                mism.append(f"{n} final level {S['level'][-1]} vs {p['level']}")
            if p.get("xp_t") and len(p["xp_t"]) > 10 and not near(S["xp"][i10], p["xp_t"][10]):
                mism.append(f"{n} xp@10 {S['xp'][i10]} vs {p['xp_t'][10]}")
            if p.get("lh_t") and len(p["lh_t"]) > 10 and abs(S["lh"][i10] - p["lh_t"][10]) > 1:
                mism.append(f"{n} lh@10 {S['lh'][i10]} vs {p['lh_t'][10]}")
        odk = [(k["time"], k["key"]) for p in m["players"] for k in (p.get("kills_log") or [])]
        mine = [(e["t"], d["heroes"][e["target"]]["name"]) for e in kills]
        unmatched = 0
        for t, v in odk:
            c = [x for x in mine if x[1] == v and abs(x[0] - t) <= 1.5]
            if c:
                mine.remove(c[0])
            else:
                unmatched += 1
        dur_ok = abs(d["meta"]["game_end_t"] - m["duration"]) <= 2
        print(f"{mid}: kills_log {len(odk) - unmatched}/{len(odk)} matched ±1.5s; duration {d['meta']['game_end_t']} vs {m['duration']} "
              f"({'ok' if dur_ok else 'MISMATCH'}); per-hero mismatches: {mism or 'none'}")
        bad += unmatched + len(mism) + (0 if dur_ok else 1)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
