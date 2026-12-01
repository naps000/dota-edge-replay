#!/usr/bin/env python3
"""Letter patches. OpenDota only knows base patches ("7.42"), so letter patches (7.42a, 7.42b, ...) are
dated here and a match is labelled by when it started.

When Valve ships a new letter patch: add it to LETTER_PATCHES with its release time (UTC), then run
  python3 pipeline/patches.py
to relabel the published matches and the stats dataset (no replays needed).
"""
import gzip, json, os
from datetime import datetime

# (name, release time UTC), oldest first.
LETTER_PATCHES = [
    ("7.42a", "2026-11-24T23:39:00+00:00"),
]


def base_of(name):
    return name.rstrip("abcdefghijklmnopqrstuvwxyz")


def release_ts(name):
    """Release time of a letter patch as a unix timestamp, or None if it is not in the table."""
    return next((datetime.fromisoformat(d).timestamp() for n, d in LETTER_PATCHES if n == name), None)


def label(base, start_time):
    """Full patch name for a match on OpenDota patch `base` that started at `start_time` (unix seconds)."""
    out = base_of(base or "")
    for name, date in LETTER_PATCHES:
        if base_of(name) == out and (start_time or 0) >= datetime.fromisoformat(date).timestamp():
            out = name
    return out


def relabel():
    import stats
    data = os.path.join(stats.ROOT, "web", "public", "data")
    idx_path = os.path.join(data, "index.json")
    index = json.load(open(idx_path))
    changed = 0
    for m in index["matches"]:
        new = label(m["patch"], m["start_time"])
        if new == m["patch"]:
            continue
        f = os.path.join(data, m["file"])
        d = json.load(gzip.open(f, "rt"))
        d["meta"]["patch"] = new
        with open(f, "wb") as fo, gzip.GzipFile(fileobj=fo, mode="wb", compresslevel=9, mtime=0) as gz:
            gz.write(json.dumps(d, separators=(",", ":")).encode())
        m["patch"], m["bytes"] = new, os.path.getsize(f)
        changed += 1
    with open(idx_path, "w") as f:
        json.dump(index, f, indent=1)
    rows = list(stats.load_all().values())
    moved = 0
    for r in rows:
        new = label(r["patch"], r["start"])
        moved += new != r["patch"]
        r["patch"] = new
    for f in os.listdir(stats.STATS_DIR):
        if f.endswith(".jsonl"):
            os.remove(os.path.join(stats.STATS_DIR, f))
    stats.save(rows)
    print(f"relabelled {changed} playback matches and {moved} stats lines")


if __name__ == "__main__":
    relabel()
