#!/usr/bin/env python3
"""DOTA EDGE batch pipeline.

For each match id:  OpenDota metadata -> Valve replay download (direct, else relay)
-> decompress (zstd or bzip2) -> Go/Manta extract -> gzip -> web/public/data/matches/<id>.json.gz
and finally rebuild web/public/data/index.json.

Pick matches by id or by source:
  python3 pipeline/build_matches.py 9111733545 9111693695
  python3 pipeline/build_matches.py --pro --limit 20 --patch 7.42          # recent professional matches
  python3 pipeline/build_matches.py --high-mmr --limit 20 --patch 7.42     # recent top-bracket (Divine/Immortal) pubs
  python3 pipeline/build_matches.py --account 123456789 --limit 5          # recent ranked games of one account
  python3 pipeline/build_matches.py --rebuild                              # re-extract everything in the index
  python3 pipeline/build_matches.py --pro --limit 200 --stats-only         # stats dataset only, no playback files

Every built match also gets one line in the stats dataset (data/stats/<patch>.jsonl, see pipeline/stats.py).
With --stats-only that line is all that is kept (about 6 KB compressed instead of 0.2-0.5 MB), which is how
the dataset can grow to thousands of matches.

--patch 7.42 covers 7.42 and all its letter patches; --patch 7.42a only matches from 7.42a on.
OpenDota does not know letter patches, so they are dated in pipeline/patches.py and matches are labelled by start time.
Matches already built with the current schema are skipped unless --force is given.

Privacy: the account id is used only to pick matches and to mark the "focus" hero slot.
No Steam ids, account ids or persona names are written to the published JSON. Pro matches carry the
public league and team names.

Environment:
  REPLAY_CACHE   where replay files are cached (default: ../replays relative to repo root)
  REPLAY_RELAY   HTTPS relay tried when the direct http:// download fails. Unset by default; point it at
                 your own relay (it receives the replay URL appended to this prefix).
"""
import argparse, gzip, json, os, subprocess, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import patches as letter
import stats

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Schema-3 JSON goes to the (uncommitted) data folder; pipeline/dataset/convert_timelines.py turns it into DETL files for
# Vercel Blob and publish_index.py writes web/public/data/index.json. See docs/DATASET.md.
DATA_DIR = os.environ.get("DOTA_EDGE_DATA") or os.path.join(os.path.dirname(ROOT), "dota-edge-data")
OUT_DIR = os.environ.get("MATCH_OUT_DIR") or os.path.join(DATA_DIR, "site_json")
CACHE = os.environ.get("REPLAY_CACHE", os.path.join(os.path.dirname(ROOT), "replays"))
RELAY = os.environ.get("REPLAY_RELAY", "")
OD = "https://api.opendota.com/api"
STEAM64 = 76561197960265728
UA = {"User-Agent": "dota-edge-replay-pipeline/0.3"}
SCHEMA = 3
TOP_BRACKET = 75  # OpenDota reports its highest public bracket (Divine 5 / Immortal average) as tier 75
DOWNLOAD_LIMIT = 240  # seconds per replay
SAVE_LOCK = threading.Lock()
MIN_DURATION = 900  # seconds; shorter public games are stomps or abandons


def get_json(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.load(r)
        except Exception:  # rate limits etc.
            if attempt == 3:
                raise
            time.sleep(2 + attempt * 3)


def download(url, dest):
    tmp = dest + ".part"
    for u in [url] + ([RELAY + url] if RELAY else []):
        try:
            start = time.time()
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60) as r, open(tmp, "wb") as f:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
                    if time.time() - start > DOWNLOAD_LIMIT:  # a trickling connection must not stall the whole run
                        raise TimeoutError(f"download slower than {DOWNLOAD_LIMIT}s")
            if os.path.getsize(tmp) > 1_000_000:
                os.replace(tmp, dest)
                return u
        except Exception as e:
            print(f"  download failed via {u[:60]}...: {e}", file=sys.stderr)
    raise RuntimeError("replay download failed (expired replay? blocked network? set REPLAY_RELAY)")


def ensure_bins():
    bindir = os.path.join(ROOT, "parser", "bin")
    os.makedirs(bindir, exist_ok=True)
    for name in ("extract", "decompress"):
        subprocess.run(["go", "build", "-o", os.path.join(bindir, name), f"./cmd/{name}"], cwd=os.path.join(ROOT, "parser"), check=True)
    return bindir


def build(mid, bindir, patches, focus_account, prev, tier, keep_replays, stats_only):
    meta = get_json(f"{OD}/matches/{mid}")
    if not meta.get("replay_salt"):
        # Fresh public matches have no replay location until OpenDota looks the match up: ask it to, then wait.
        print("  no replay_salt yet; requesting an OpenDota parse")
        urllib.request.urlopen(urllib.request.Request(f"{OD}/request/{mid}", method="POST", headers=UA), timeout=60).read()
        for _ in range(6):
            time.sleep(15)
            meta = get_json(f"{OD}/matches/{mid}")
            if meta.get("replay_salt"):
                break
        else:
            raise RuntimeError("OpenDota still has no replay_salt after 90 seconds; try again later")
    patch = letter.label(next((p["name"] for p in patches if p["id"] == meta.get("patch")), ""), meta.get("start_time"))
    os.makedirs(CACHE, exist_ok=True)
    dem = os.path.join(CACHE, f"{mid}.dem")
    comp = os.path.join(CACHE, f"{mid}.dem.compressed")
    if not os.path.exists(dem):
        url = f"http://replay{meta['cluster']}.valve.net/570/{mid}_{meta['replay_salt']}.dem.bz2"
        if not os.path.exists(comp):
            print(f"  downloading {url}")
            via = download(url, comp)
            print(f"  ok via {'direct' if via == url else 'relay'}")
        subprocess.run([os.path.join(bindir, "decompress"), comp, dem], check=True)
    focus_steam = str(STEAM64 + int(focus_account)) if focus_account else ""
    raw = os.path.join(CACHE, f"{mid}.extract.json")
    subprocess.run([os.path.join(bindir, "extract"), "-in", dem, "-out", raw, "-match", str(mid), "-patch", patch, "-focus-steam", focus_steam], check=True)
    with open(raw) as f:
        data = json.load(f)
    os.remove(raw)
    if not keep_replays:
        for f in (dem, comp):
            if os.path.exists(f):
                os.remove(f)
    # A rebuild without --account keeps the focus slot chosen earlier (slots are deterministic).
    if data["meta"].get("focus_slot", -1) < 0 and prev and prev.get("focus_slot", -1) >= 0:
        data["meta"]["focus_slot"] = prev["focus_slot"]
    league = (meta.get("league") or {}).get("name")
    teams = [(meta.get(k) or {}).get("name") for k in ("radiant_team", "dire_team")]
    if not tier:
        tier = (prev or {}).get("tier") or ("pro" if league else "personal" if data["meta"]["focus_slot"] >= 0 else "high_mmr")
    extra = {"tier": tier}
    if league:
        extra["league"] = league
    if all(teams):
        extra["teams"] = teams
    data["meta"].update({
        "start_time": meta.get("start_time"), "duration": meta.get("duration"), "radiant_win": meta.get("radiant_win"),
        "lobby_type": meta.get("lobby_type"), "game_mode": meta.get("game_mode"),
        "radiant_score": meta.get("radiant_score"), "dire_score": meta.get("dire_score"),
        "source": {"opendota": f"https://www.opendota.com/matches/{mid}", "replay": "Valve replay CDN (cluster %s)" % meta.get("cluster")},
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **extra,
    })
    with SAVE_LOCK:
        stats.save([stats.summarize(data)])
    if stats_only:
        print("  stats line written")
        return None
    os.makedirs(os.path.join(OUT_DIR, "matches"), exist_ok=True)
    out = os.path.join(OUT_DIR, "matches", f"{mid}.json.gz")
    with open(out, "wb") as fo, gzip.GzipFile(fileobj=fo, mode="wb", compresslevel=9, mtime=0) as gz:
        gz.write(json.dumps(data, separators=(",", ":")).encode())
    summary = {
        "match_id": str(mid), "schema": data["schema"], "patch": patch, "start_time": meta.get("start_time"), "duration": meta.get("duration"),
        "radiant_win": meta.get("radiant_win"), "radiant_score": meta.get("radiant_score"), "dire_score": meta.get("dire_score"),
        "heroes": [{"name": h["name"], "team": h["team"]} for h in data["heroes"]],
        "focus_slot": data["meta"]["focus_slot"], "file": f"matches/{mid}.json.gz", "bytes": os.path.getsize(out), **extra,
    }
    print(f"  wrote {out} ({summary['bytes']/1e6:.2f} MB gz)")
    return summary


def patch_ids(patches, prefix):
    """OpenDota patch ids for a --patch value; a letter patch (7.42a) maps to its base patch (7.42)."""
    return {p["id"] for p in patches if p["name"].startswith(letter.base_of(prefix))} if prefix else None


def pick_matches(a, patches):
    """Returns (ids, tier) for the chosen source, newest first."""
    want = patch_ids(patches, a.patch)
    since = datetime.fromisoformat(a.since).replace(tzinfo=timezone.utc).timestamp() if a.since else 0
    if a.patch and letter.release_ts(a.patch):  # --patch 7.42a: only matches from that letter patch on
        since = max(since, letter.release_ts(a.patch))
    ids = []

    def take(rows, check_patch):
        for m in rows:
            if len(ids) >= a.limit:
                return True
            if (m.get("start_time") or 0) < since or str(m["match_id"]) in ids:
                continue
            if want and check_patch and get_json(f"{OD}/matches/{m['match_id']}").get("patch") not in want:
                continue
            ids.append(str(m["match_id"]))
        return len(ids) >= a.limit

    if a.pro or a.high_mmr:
        base = f"{OD}/proMatches" if a.pro else f"{OD}/publicMatches?min_rank={TOP_BRACKET}"
        last = None
        if a.high_mmr:
            # The listing starts at games that ended seconds ago, whose replays are not published yet.
            # Match ids grow by roughly 60k an hour, so start about two hours back.
            last = get_json(base)[0]["match_id"] - 120_000
        for _ in range(a.pages):
            sep = "&" if "?" in base else "?"
            rows = get_json(base + (f"{sep}less_than_match_id={last}" if last else ""))
            if not rows:
                break
            last = rows[-1]["match_id"]
            # Patch boundaries are dates: a listing row older than the patch release cannot be on it.
            if a.high_mmr:
                # Ranked All Pick only, no stomps/abandons, top bracket, and old enough
                # (1 h after the end) for Valve to have published the replay.
                rows = [m for m in rows if m.get("lobby_type") == 7 and m.get("game_mode") == 22 and m.get("duration", 0) >= MIN_DURATION
                        and m.get("avg_rank_tier", 0) >= TOP_BRACKET and m["start_time"] + m["duration"] < time.time() - 3600]
            if want:
                start = min(datetime.fromisoformat(p["date"].replace("Z", "+00:00")).timestamp() for p in patches if p["id"] in want)
                rows = [m for m in rows if (m.get("start_time") or 0) >= start]
            if take(rows, check_patch=False) or (since and rows and rows[-1].get("start_time", 0) < since):
                break
        return ids, "pro" if a.pro else "high_mmr"
    if a.account:
        take(get_json(f"{OD}/players/{a.account}/matches?limit=40&lobby_type=7"), check_patch=True)
        return ids, "personal"
    return ids, None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("match_ids", nargs="*")
    ap.add_argument("--pro", action="store_true", help="recent professional matches")
    ap.add_argument("--high-mmr", action="store_true", help="recent top-bracket (Divine/Immortal average) ranked public matches")
    ap.add_argument("--account", help="Steam32 account id: picks recent ranked matches and marks the focus hero")
    ap.add_argument("--limit", type=int, default=5, help="how many matches to pick from a source (default 5)")
    ap.add_argument("--pages", type=int, default=5, help="max listing pages to scan for --pro/--high-mmr (100 matches each)")
    ap.add_argument("--patch", help="base patch (7.42 = all of 7.42x) or letter patch (7.42a = from its release on)")
    ap.add_argument("--since", help="only matches started on or after this UTC date, e.g. 2026-11-20")
    ap.add_argument("--rebuild", action="store_true", help="re-extract every match in the index (replays must still exist)")
    ap.add_argument("--force", action="store_true", help="rebuild matches that are already up to date")
    ap.add_argument("--max-matches", type=int, help="after building, keep only the newest N pro/high-MMR matches (personal ones are kept)")
    ap.add_argument("--tier", choices=["pro", "high_mmr", "personal"], help="label for explicitly listed match ids (requested games use personal, which keeps them out of the benchmarks)")
    ap.add_argument("--stats-only", action="store_true", help="only add matches to the stats dataset; write no playback file")
    ap.add_argument("--jobs", type=int, default=1, help="matches to download and extract in parallel (default 1)")
    ap.add_argument("--keep-replays", action="store_true", help="keep downloaded replay files in REPLAY_CACHE")
    a = ap.parse_args()
    patches = get_json(f"{OD}/constants/patch")
    idx_path = os.path.join(OUT_DIR, "index.json")
    index = {"matches": []}
    if os.path.exists(idx_path):
        index = json.load(open(idx_path))
    by_id = {m["match_id"]: m for m in index["matches"]}

    ids, tier = list(a.match_ids), a.tier
    if not ids and a.rebuild:
        ids, a.force = list(by_id), True
    elif not ids:
        ids, tier = pick_matches(a, patches)
    if not ids:
        ap.error("no matches selected: pass match ids, --pro, --high-mmr, --account or --rebuild")

    bindir = ensure_bins()
    failures, built = [], 0
    have_stats = {k for k, r in stats.load_all().items() if r.get("v") == stats.VERSION}  # older lines get rebuilt

    def one(job):
        n, mid = job
        prev = by_id.get(str(mid))
        done = int(mid) in have_stats if a.stats_only else prev and prev.get("schema") == SCHEMA and int(mid) in have_stats
        if done and not a.force:
            print(f"[{n}/{len(ids)}] match {mid}: up to date")
            return None
        print(f"[{n}/{len(ids)}] match {mid}")
        try:
            return mid, build(mid, bindir, patches, a.account, prev, tier, a.keep_replays, a.stats_only), None
        except Exception as e:
            print(f"  FAILED {mid}: {e}", file=sys.stderr)
            return mid, None, str(e)

    with ThreadPoolExecutor(max_workers=max(1, a.jobs)) as pool:
        for res in pool.map(one, enumerate(ids, 1)):
            if res is None:
                continue
            mid, summary, err = res
            if err:
                failures.append({"match_id": str(mid), "error": err})
                continue
            if summary:
                by_id[str(mid)] = summary
            built += 1
    matches = sorted(by_id.values(), key=lambda m: -(m.get("start_time") or 0))
    if a.max_matches is not None:
        seen, kept = 0, []
        for m in matches:
            if m.get("tier", "personal") == "personal":
                kept.append(m)
            elif seen < a.max_matches:
                kept.append(m); seen += 1
            else:
                f = os.path.join(OUT_DIR, m["file"])
                if os.path.exists(f):
                    os.remove(f)
                print(f"pruned {m['match_id']}")
        matches = kept
    if not a.stats_only:  # a stats-only run never touches the index: it may have changed while a long run was going
        index = {"matches": matches, "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        os.makedirs(OUT_DIR, exist_ok=True)
        with open(idx_path, "w") as f:
            json.dump(index, f, indent=1)
    print(f"index: {len(matches)} playback matches; stats dataset: {len(stats.load_all())} matches; built {built}; failed {len(failures)}")
    for f in failures[:20]:
        print(f"  failed {f['match_id']}: {f['error']}")
    sys.exit(1 if failures and not built else 0)


if __name__ == "__main__":
    main()
