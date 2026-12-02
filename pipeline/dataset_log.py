#!/usr/bin/env python3
"""Write web/public/data/dataset_log.json: what the dataset holds now, and the history of data updates.

The site's Data page reads it at build time. The history is taken from git: every commit that touched the
published index, the stats dataset, the benchmark files or the companion's generated data.
Usage: python3 pipeline/dataset_log.py   (run after an ingest, before committing; needs full git history)
"""
import json, os, subprocess
from collections import Counter

import stats

OUT = os.path.join(stats.ROOT, "web", "public", "data", "dataset_log.json")
PATHS = ["web/public/data/index.json", "data/stats", "web/public/data/benchmarks", "companion/profiles.json", "companion/builds.json",
         "companion/draft.json", "companion/benchmarks.json"]


def load(path):
    p = os.path.join(stats.ROOT, path)
    return json.load(open(p)) if os.path.exists(p) else {}


def main():
    index = load("web/public/data/index.json").get("matches", [])
    rows = list(stats.load_all().values())
    profiles, builds, draft = load("companion/profiles.json"), load("companion/builds.json"), load("companion/draft.json")
    now = {
        "replays": len(index), "replays_by_tier": dict(Counter(m.get("tier", "personal") for m in index)),
        "stats_matches": len(rows), "stats_detailed": sum(r.get("v") == stats.VERSION for r in rows),
        "stats_by_tier": dict(Counter(r["tier"] for r in rows)), "stats_by_patch": dict(Counter(r["patch"] for r in rows)),
        "date_from": min((r["start"] for r in rows if r.get("start")), default=None), "date_to": max((r["start"] for r in rows if r.get("start")), default=None),
        "hero_profiles": len(profiles.get("heroes", {})), "hero_role_profiles": sum(len(h.get("by_role", {})) for h in profiles.get("heroes", {}).values()),
        "builds": sum(len(v) for v in builds.get("builds", {}).values()), "counter_heroes": len(builds.get("counters", {})),
        "draft_matches": draft.get("matches", 0),
    }
    log = subprocess.run(["git", "log", "--date=short", "--format=%ad\t%h\t%s", "--", *PATHS], cwd=stats.ROOT, capture_output=True, text=True).stdout
    history = [dict(zip(("date", "commit", "summary"), line.split("\t", 2))) for line in log.splitlines() if line.count("\t") == 2]
    with open(OUT, "w") as f:
        json.dump({"now": now, "history": history}, f, indent=1, ensure_ascii=False)
    print(f"wrote {OUT}: {now['replays']} replays, {now['stats_matches']} stats matches, {len(history)} history entries")


if __name__ == "__main__":
    main()
