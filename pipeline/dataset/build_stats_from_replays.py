#!/usr/bin/env python3
"""Build data/stats/<patch>.jsonl lines from derived/replays3 JSON or DETL, for matches not yet in the stats dataset."""
import gzip, json, os, sys
REPO = os.environ.get("DOTA_EDGE_REPO", "/workspace/dota-edge-replay/repo")
ROOT = os.environ.get("DOTA_EDGE_DATA") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "pipeline"))
sys.path.insert(0, os.path.join(REPO, "pipeline", "dataset"))  # timeline_codec lives next to this file
import stats, timeline_codec as T

have = {int(k) if str(k).isdigit() else k for k in stats.load_all()}
rows = []
js = {f.split(".")[0] for f in os.listdir(f"{ROOT}/derived/replays3") if f.endswith(".json.gz")}
dt = {f.split(".")[0] for f in os.listdir(f"{ROOT}/derived/detl") if f.endswith(".core.detl")}
todo = sorted(dt, key=int)
for mid in todo:
    if int(mid) in have: continue
    if mid in js:
        d = json.load(gzip.open(f"{ROOT}/derived/replays3/{mid}.json.gz"))
    else:
        d = T.decode(open(f"{ROOT}/derived/detl/{mid}.core.detl", "rb").read(),
                     open(f"{ROOT}/derived/detl/{mid}.creeps.detl", "rb").read())
    rows.append(stats.summarize(d))
    if len(rows) % 50 == 0: print("built", len(rows), flush=True)
stats.save(rows)
print(f"wrote {len(rows)} new stats lines; dataset now {len(stats.load_all())}")
