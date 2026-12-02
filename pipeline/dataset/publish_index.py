#!/usr/bin/env python3
"""Build the site's web/public/data/index.json from derived/detl/index.json.
Each entry points at its DETL files: core = <base><prefix><id>.core.detl, creeps = <base><prefix><id>.creeps.detl.
Usage: publish_index.py --base https://<store>.public.blob.vercel-storage.com/ [--prefix timelines/v2/] [--out path]
       (local testing: --base /data/ --prefix timelines/ with the files copied into web/public/data/timelines/)
Also copies the compact benchmark files into web/public/data/benchmarks/."""
import argparse, json, os, shutil, gzip, sys
from datetime import datetime, timezone
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paths import ROOT, WEB_DATA
ap = argparse.ArgumentParser()
ap.add_argument("--base", required=True); ap.add_argument("--prefix", default="timelines/v2/")
ap.add_argument("--web", default=WEB_DATA)
ap.add_argument("--urls", help="optional JSON map key -> uploaded URL (from upload_blob.mjs); overrides base+prefix")
ap.add_argument("--merge-existing", action="store_true", help="keep entries already in the site index that this data folder does not have")
a = ap.parse_args()
detl = json.load(open(f"{ROOT}/derived/detl/index.json")) if os.path.exists(f"{ROOT}/derived/detl/index.json") else {}
urls = json.load(open(a.urls)) if a.urls else {}
brackets = {}
for br in ("pro", "immortal", "divine"):
    p = f"{ROOT}/derived/replays/{br}/index.json"
    if os.path.exists(p):
        for m in json.load(open(p))["matches"]: brackets[m["match_id"]] = br
for br in ("pro", "immortal", "divine"):
    p = f"{ROOT}/derived/replays_b2/{br}.json"
    if os.path.exists(p):
        for mid in json.load(open(p)): brackets[str(mid)] = br
if os.path.exists(f"{a.web}/index.json"):
    for e in json.load(open(f"{a.web}/index.json")).get("matches", []):
        if e.get("bracket"): brackets.setdefault(str(e["match_id"]), e["bracket"])
# detail-folder fallback for new pubs not yet recorded in replays_b2
for br in ("immortal", "divine"):
    d = f"{ROOT}/raw/pubs/detail_{br}"
    if os.path.isdir(d):
        for fn in os.listdir(d):
            if fn.endswith(".json.gz"): brackets.setdefault(fn.split(".")[0], br)
out = []
for mid, m in detl.items():
    tier = m.get("tier") or ("pro" if brackets.get(mid) == "pro" else "high_mmr" if mid in brackets else "personal")
    e = {"match_id": mid, "schema": 3, "patch": m["patch"], "start_time": m["start_time"], "duration": m["duration"],
         "radiant_win": m["radiant_win"], "radiant_score": m["radiant_score"], "dire_score": m["dire_score"],
         "heroes": m["heroes"], "focus_slot": m["focus_slot"], "tier": tier,
         "bracket": brackets.get(mid) or ("pro" if tier == "pro" else "personal" if tier == "personal" else "high_mmr")}
    if m.get("league"): e["league"] = m["league"]
    if m.get("teams") and all(m["teams"]): e["teams"] = m["teams"]
    for kind in ("core", "creeps"):
        key = f"{a.prefix}{mid}.{kind}.detl"
        e[kind] = urls.get(key) or a.base + key
        e[f"{kind}_bytes"] = m[f"{kind}_bytes"]
    try:
        sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        import patches
        e["patch"] = patches.label(e.get("patch") or "7.42", e.get("start_time"))
    except Exception:
        pass
    out.append(e)
if a.merge_existing and os.path.exists(f"{a.web}/index.json"):
    have = {e["match_id"] for e in out}
    out += [e for e in json.load(open(f"{a.web}/index.json"))["matches"] if e["match_id"] not in have and e.get("core")]
out.sort(key=lambda e: -(e["start_time"] or 0))
json.dump({"matches": out, "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "format": "DETL v2 (see docs/DATASET.md)"},
          open(f"{a.web}/index.json", "w"), indent=1)
bd = f"{a.web}/benchmarks"; os.makedirs(bd, exist_ok=True)
for fn in ("hero_role_benchmarks.json", "bracket_summary.json", "hero_meta_listing.csv"):
    if os.path.exists(f"{ROOT}/derived/benchmarks/{fn}"): shutil.copy(f"{ROOT}/derived/benchmarks/{fn}", f"{bd}/{fn}")
print("index entries:", len(out), {t: sum(e["tier"] == t for e in out) for t in ("pro", "high_mmr", "personal")})
