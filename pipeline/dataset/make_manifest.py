#!/usr/bin/env python3
"""Writes MANIFEST.json: every data file with size + sha256, its upstream source and retrieval time,
plus request-log totals and recorded failures (API errors, replay download/extract failures, unparsed matches)."""
import hashlib, json, os, gzip, collections
from datetime import datetime, timezone
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paths import ROOT, WEB_DATA
SRC = {
 "raw/pro/proMatches_list.json": "https://api.opendota.com/api/proMatches (paginated via less_than_match_id)",
 "raw/pro/explorer_matches.json.gz": "https://api.opendota.com/api/explorer  (matches ⨝ match_patch ⨝ leagues ⨝ teams, patch like '7.42%')",
 "raw/pro/explorer_player_matches.json.gz": "https://api.opendota.com/api/explorer  (player_matches for those match ids)",
 "raw/pro/explorer_lane_pos.json.gz": "https://api.opendota.com/api/explorer  (player_matches.lane_pos)",
 "raw/pro/detail/": "https://api.opendota.com/api/matches/{id}",
 "raw/pubs/publicMatches_immortal.json": "https://api.opendota.com/api/publicMatches?min_rank=80",
 "raw/pubs/publicMatches_divine.json": "https://api.opendota.com/api/publicMatches?min_rank=70&max_rank=79",
 "raw/pubs/detail_immortal/": "https://api.opendota.com/api/matches/{id}",
 "raw/pubs/detail_divine/": "https://api.opendota.com/api/matches/{id}",
 "raw/pubs/parse_requests.json": "POST https://api.opendota.com/api/request/{id}",
 "raw/constants_items.json": "https://api.opendota.com/api/constants/items",
 "raw/constants_heroes.json": "https://api.opendota.com/api/constants/heroes",
 "derived/replays/": "Valve replay CDN http://replay{cluster}.valve.net/570/{id}_{salt}.dem.bz2 via HTTPS relay https://redota.timkurvers.workers.dev/?replay= ; parsed with the schema-2 parser (dotabuff/manta v1.5.2), superseded by derived/replays3",
 "derived/detl/": "timeline_codec.py (DETL v2) from derived/replays3 (schema 3)",
 "derived/replays3/": "Valve replay CDN via HTTPS relay; parsed with the repo parser/ (schema 3)",
 "derived/summaries/": "features.py from raw/",
 "derived/benchmarks/": "features.py from raw/",
}
def src_for(rel):
    for k, v in SRC.items():
        if rel == k or (k.endswith("/") and rel.startswith(k)): return v
    return None
reqs = [json.loads(l) for l in open(f"{ROOT}/logs/requests.jsonl")]
first_ok = {}
for r in reqs:
    if r.get("status") == 200: first_ok.setdefault(r["url"].split("?")[0], r["t"])
files, dirs = [], collections.defaultdict(lambda: {"files": 0, "bytes": 0})
for base in ("raw", "derived"):
    for dp, _, fns in os.walk(f"{ROOT}/{base}"):
        for fn in sorted(fns):
            p = os.path.join(dp, fn); rel = os.path.relpath(p, ROOT); sz = os.path.getsize(p)
            d = os.path.dirname(rel); dirs[d]["files"] += 1; dirs[d]["bytes"] += sz
            if rel.count("/") >= 3 or "/detail" in rel: continue  # per-match files summarised per directory
            files.append({"path": rel, "bytes": sz, "sha256": hashlib.sha256(open(p, "rb").read()).hexdigest(), "source": src_for(rel),
                          "mtime": datetime.fromtimestamp(os.path.getmtime(p), timezone.utc).isoformat(timespec="seconds")})
for d, v in dirs.items(): v["source"] = src_for(d + "/")
fails = {"api_non200": [r for r in reqs if r.get("status") != 200]}
for br in ("pro", "immortal", "divine"):
    p = f"{ROOT}/derived/replays/{br}/index.json"
    if os.path.exists(p): fails[f"replays_{br}"] = json.load(open(p))["failures"]
m = {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
     "notes": "Retrieval times: per request in logs/requests.jsonl (UTC). Raw OpenDota files keep account ids exactly as published by OpenDota (many anonymised); derived/ drops account ids and names.",
     "requests": {"total": len(reqs), "ok": sum(r.get("status") == 200 for r in reqs), "first": reqs[0]["t"] if reqs else None, "last": reqs[-1]["t"] if reqs else None,
                  "by_endpoint": collections.Counter(r["url"].split("/api/")[1].split("/")[0].split("?")[0] for r in reqs)},
     "files": files, "directories": dict(sorted(dirs.items())), "failures": fails}
json.dump(m, open(f"{ROOT}/MANIFEST.json", "w"), indent=1)
print("manifest:", len(files), "files,", len(dirs), "dirs,", len(fails["api_non200"]), "api failures")
