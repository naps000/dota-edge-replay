#!/usr/bin/env python3
"""Move stats lines to the right letter-patch file (7.42 -> 7.42a for games started after the 7.42a release; see pipeline/patches.py).
The replay extractor tags every new replay with the OpenDota base patch "7.42", so freshly built stats lines land in data/stats/7.42.jsonl.
Idempotent; only rewrites files when a line actually moves."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import patches, stats

rows = list(stats.load_all().values())
moved = 0
for r in rows:
    new = patches.label(r["patch"], r["start"])
    moved += new != r["patch"]
    r["patch"] = new
if moved:
    for f in os.listdir(stats.STATS_DIR):
        if f.endswith(".jsonl"): os.remove(os.path.join(stats.STATS_DIR, f))
    stats.save(rows)
print(f"relabelled {moved} stats lines; dataset {len(rows)}")
