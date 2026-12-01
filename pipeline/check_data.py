#!/usr/bin/env python3
"""Offline sanity check of the published match files (no network). Run in CI and after a pipeline run.

Checks every match in web/public/data/index.json: schema version, 10 heroes, monotonic time axes, decoded hero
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


def check(m):
    errs = []
    path = os.path.join(DATA, m["file"])
    raw = gzip.open(path, "rt").read()
    d = json.loads(raw)
    if d.get("schema") != SCHEMA or m.get("schema") != SCHEMA:
        return [f"schema {d.get('schema')} (index {m.get('schema')}), want {SCHEMA}"]
    if re.search(r"7656119\d{10}|steam_?id|account_id|personaname", raw, re.I):
        errs.append("account identifier in output")
    if len(d["heroes"]) != 10 or [h["team"] for h in d["heroes"]] != [2] * 5 + [3] * 5:
        errs.append("expected 5 Radiant then 5 Dire heroes")
    T = d["frames"]["t"]
    if any(b <= a for a, b in zip(T, T[1:])):
        errs.append("frames.t not increasing")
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
    if os.path.getsize(path) != m["bytes"]:
        errs.append("index bytes out of date")
    return errs


def main():
    index = json.load(open(os.path.join(DATA, "index.json")))
    bad = 0
    for m in index["matches"]:
        errs = check(m)
        bad += bool(errs)
        if errs:
            print(f"{m['match_id']}: " + "; ".join(errs))
    listed = {os.path.basename(m["file"]) for m in index["matches"]}
    stray = sorted(set(os.listdir(os.path.join(DATA, "matches"))) - listed)
    if stray:
        print("files not in index:", stray); bad += 1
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
    print(f"checked {len(index['matches'])} playback matches and {len(rows)} stats lines ({old} in an older format), {bad} with problems")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
