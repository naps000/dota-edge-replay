#!/usr/bin/env python3
"""Sanity check of the published match index and timelines. Run in CI and after a pipeline run.

Index entries point at DETL v2 files on Vercel Blob (core + creeps). Offline (default, CI) only the index is checked:
required fields, URLs, 5+5 heroes, no account identifiers. With --dir <folder of .detl files> (or --fetch to download
from Blob) every timeline is decoded with pipeline/dataset/timeline_codec.py and checked as before: schema version, 10 heroes, monotonic time axes, decoded hero
positions inside the map, creep tracks inside their sample range, events sorted, and that no account
identifiers leaked into the output. Exit 1 on any problem.
"""
import gzip, json, os, re, sys
from itertools import accumulate

import stats

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "web", "public", "data")
SCHEMA = 3
SERIES = {"x", "y", "hp", "max_hp", "mana", "max_mana", "level", "alive", "net_worth", "gold", "xp", "lh", "dn"}
LIMIT = 12000  # world units; the 7.42 map is about +-9500


def load_detl(m, src):
    sys.path.insert(0, os.path.join(ROOT, "pipeline", "dataset"))
    import timeline_codec as T
    def get(url):
        if src == "fetch":
            import urllib.request
            return urllib.request.urlopen(url, timeout=60).read()
        return open(os.path.join(src, url.rsplit("/", 1)[-1]), "rb").read()
    return T.decode(get(m["core"]), get(m["creeps"]))


def check_index(m):
    errs = []
    for k in ("match_id", "patch", "start_time", "duration", "heroes", "core", "creeps", "core_bytes", "creeps_bytes"):
        if m.get(k) in (None, ""):
            errs.append(f"index: missing {k}")
    if not str(m.get("core", "")).endswith(f"{m['match_id']}.core.detl") or not str(m.get("creeps", "")).endswith(f"{m['match_id']}.creeps.detl"):
        errs.append("index: core/creeps URL does not name this match")
    if [h["team"] for h in m.get("heroes", [])] != [2] * 5 + [3] * 5:
        errs.append("index: expected 5 Radiant then 5 Dire heroes")
    if re.search(r"7656119\d{10}|steam_?id|account_id|personaname", json.dumps(m), re.I):
        errs.append("index: account identifier")
    return errs


def check(m, src):
    errs = []
    d = load_detl(m, src)
    raw = json.dumps(d)
    if d.get("schema") != SCHEMA or m.get("schema") != SCHEMA:
        return [f"schema {d.get('schema')} (index {m.get('schema')}), want {SCHEMA}"]
    if re.search(r"7656119\d{10}|steam_?id|account_id|personaname", raw, re.I):
        errs.append("account identifier in output")
    if len(d["heroes"]) != 10 or [h["team"] for h in d["heroes"]] != [2] * 5 + [3] * 5:
        errs.append("expected 5 Radiant then 5 Dire heroes")
    T = d["frames"]["t"]
    if any(b < a for a, b in zip(T, T[1:])):
        errs.append("frames.t goes backwards")
    for i, h in enumerate(d["frames"]["heroes"]):
        if set(h) != SERIES or any(len(v) != len(T) for v in h.values()):
            errs.append(f"hero {i}: bad series"); continue
        xs, ys, lv = list(accumulate(h["x"])), list(accumulate(h["y"])), list(accumulate(h["level"]))
        if max(map(abs, xs + ys)) > LIMIT:
            errs.append(f"hero {i}: position off the map")
        if any(x == 0 and y == 0 for x, y in zip(xs, ys)):
            errs.append(f"hero {i}: sample at the origin")
        if not 1 <= lv[-1] <= 30:
            errs.append(f"hero {i}: final level {lv[-1]}")
    c = d["creeps"]
    for tr in c["tracks"]:
        typ, _, start, x, y, hp = tr
        if not (0 <= typ < len(c["unit_types"])) or start < 0 or start + len(x) > len(c["t"]) or not (len(x) == len(y) == len(hp) > 0):
            errs.append("creep track out of range"); break
        if max(map(abs, accumulate(x))) * c["quant"] > LIMIT or not all(0 <= v <= 100 for v in accumulate(hp)):
            errs.append("creep track has bad values"); break
    ev = [e["t"] for e in d["events"]]
    if ev != sorted(ev):
        errs.append("events not sorted")
    if not any(e["type"] == "kill" for e in d["events"]):
        errs.append("no kills")
    if abs(d["meta"]["game_end_t"] - (m.get("duration") or 0)) > 5:
        errs.append(f"duration {d['meta']['game_end_t']} vs index {m.get('duration')}")
    return errs


def main():
    src = None
    if "--dir" in sys.argv:
        src = sys.argv[sys.argv.index("--dir") + 1]
    elif "--fetch" in sys.argv:
        src = "fetch"
    index = json.load(open(os.path.join(DATA, "index.json")))
    bad = 0
    ids = [m["match_id"] for m in index["matches"]]
    if len(ids) != len(set(ids)):
        print("duplicate match ids in index"); bad += 1
    for m in index["matches"]:
        errs = check_index(m)
        if src and not errs:
            errs = check(m, src)
        bad += bool(errs)
        if errs:
            print(f"{m['match_id']}: " + "; ".join(errs))
    matches_dir = os.path.join(DATA, "matches")
    if os.path.isdir(matches_dir) and os.listdir(matches_dir):
        print("web/public/data/matches should be empty: timelines live on Vercel Blob"); bad += 1
    # stats dataset: every playback match has a line, lines are well-formed and carry no account identifiers
    rows = stats.load_all()
    old = 0
    for m in index["matches"]:
        if int(m["match_id"]) not in rows:
            print(f"{m['match_id']}: missing from the stats dataset (run pipeline/stats.py)"); bad += 1
    for r in rows.values():
        if r.get("v") != stats.VERSION:  # older lines stay valid; they are upgraded when the match is re-ingested
            old += 1
            continue
        ok = (all(len(p["zone"]) >= r["dur"] // 60 - 1 and 1 <= p["pos"] <= 5 for p in r["players"]) and len(r["players"]) == 10 and [p["team"] for p in r["players"]] == ["radiant"] * 5 + ["dire"] * 5
              and # "dur" is rounded, so a game ending at 34:59.6 has dur 2100 but only 35 minute marks
              all(len(p["nw"]) == len(p["xp"]) == len(p["lh"]) in ((r["dur"] - 1) // 60 + 1, r["dur"] // 60 + 1) for p in r["players"]))
        if not ok or re.search(r"7656119\d{10}|steam_?id|account_id|personaname", json.dumps(r), re.I):
            print(f"stats line {r.get('id')}: malformed"); bad += 1
    # timed hero notes must be spoken before the event they describe (anticipate, not react)
    prof = os.path.join(ROOT, "companion", "profiles.json")
    if os.path.exists(prof):
        late = total = 0
        for h in json.load(open(prof))["heroes"].values():
            groups = [h.get("enemy", []), h.get("own", []), h.get("ally", [])] + [r.get(k, []) for r in h.get("by_role", {}).values() for k in ("enemy", "own")]
            for nt in (x for g in groups for x in g):
                total += 1
                late += not (nt.get("t") is not None and (nt["at"] <= nt["t"] - 30 or nt["t"] < 60))
        if late:
            print(f"{late} of {total} hero notes are not spoken at least 30 s before their event"); bad += 1
        else:
            print(f"all {total} timed hero notes are spoken ahead of their event")
    print(f"checked {len(index['matches'])} matches ({'index + timelines' if src else 'index only'}) and {len(rows)} stats lines ({old} in an older format), {bad} with problems")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
