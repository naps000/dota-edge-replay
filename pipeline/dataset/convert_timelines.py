#!/usr/bin/env python3
"""Schema-3 JSON (derived/replays3/*.json.gz and the repo's legacy web/public/data/matches/*.json.gz)
-> DETL v2 core + creeps in derived/detl/, exact round trip verified for every file.
Writes derived/detl/index.json: per match id -> sizes + the schema-3 meta needed for the site index."""
import gzip, json, os, sys, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import timeline_codec as T
from paths import ROOT, WEB_DATA
REPO_MATCHES = os.environ.get("REPO_MATCHES", os.path.join(WEB_DATA, "matches"))
OUT = f"{ROOT}/derived/detl"; os.makedirs(OUT, exist_ok=True)
idxp = f"{OUT}/index.json"
idx = json.load(open(idxp)) if os.path.exists(idxp) else {}
srcs = {}
for p in glob.glob(f"{REPO_MATCHES}/*.json.gz"): srcs[os.path.basename(p).split(".")[0]] = p
for p in glob.glob(f"{ROOT}/site_json/matches/*.json.gz"): srcs[os.path.basename(p).split(".")[0]] = p  # pipeline/build_matches.py output
for p in glob.glob(f"{ROOT}/derived/replays3/*.json.gz"): srcs[os.path.basename(p).split(".")[0]] = p  # dataset copy wins
for mid, p in sorted(srcs.items()):
    if mid in idx and os.path.exists(f"{OUT}/{mid}.core.detl") and os.path.getmtime(f"{OUT}/{mid}.core.detl") >= os.path.getmtime(p): continue
    d = json.load(gzip.open(p))
    a, b = T.encode_core(d), T.encode_creeps(d); T.verify(d, a, b)
    open(f"{OUT}/{mid}.core.detl", "wb").write(a); open(f"{OUT}/{mid}.creeps.detl", "wb").write(b)
    m = d["meta"]
    idx[mid] = {"core_bytes": len(a), "creeps_bytes": len(b), "json_gz_bytes": os.path.getsize(p), "source_file": p,
                "patch": m.get("patch"), "start_time": m.get("start_time"), "duration": m.get("duration"), "radiant_win": m.get("radiant_win"),
                "radiant_score": m.get("radiant_score"), "dire_score": m.get("dire_score"), "focus_slot": m.get("focus_slot", -1),
                "tier": m.get("tier"), "league": m.get("league"), "teams": m.get("teams"),
                "heroes": [{"name": h["name"], "team": h["team"]} for h in d["heroes"]]}
    print(mid, len(a), len(b), flush=True)
json.dump(idx, open(idxp, "w"), indent=1)
import statistics as st
for k in ("core_bytes", "creeps_bytes", "json_gz_bytes"):
    v = [m[k] for m in idx.values()]
    print(k, "n", len(v), "median", int(st.median(v)), "total", sum(v))
