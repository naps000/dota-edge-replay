#!/usr/bin/env python3
"""DOTA EDGE batch pipeline.

For each match id:  OpenDota metadata -> Valve replay download (direct, else relay)
-> decompress (zstd or bzip2) -> Go/Manta extract -> gzip -> web/public/data/matches/<id>.json.gz
and finally rebuild web/public/data/index.json.

Usage:
  python3 pipeline/build_matches.py 9111733545 9111693695 ...
  python3 pipeline/build_matches.py --account 123456789 --limit 5 --patch 7.42   # recent ranked games of one account

Privacy: the account id is used only to pick matches and to mark the "focus" hero slot.
No Steam ids, account ids or persona names are written to the published JSON.

Environment:
  REPLAY_CACHE   where .dem files are cached (default: ../replays relative to repo root)
  REPLAY_RELAY   HTTPS relay used when direct http:// download fails
                 (default: https://redota.timkurvers.workers.dev/?replay=  , ReDota's public CORS proxy)
"""
import argparse, gzip, json, os, subprocess, sys, time, urllib.request, urllib.error
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "web", "public", "data")
CACHE = os.environ.get("REPLAY_CACHE", os.path.join(os.path.dirname(ROOT), "replays"))
RELAY = os.environ.get("REPLAY_RELAY", "https://redota.timkurvers.workers.dev/?replay=")
OD = "https://api.opendota.com/api"
STEAM64 = 76561197960265728
UA = {"User-Agent": "dota-edge-replay-pipeline/0.2"}


def get_json(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.load(r)
        except Exception as e:  # rate limits etc.
            if attempt == 3:
                raise
            time.sleep(2 + attempt * 3)


def download(url, dest):
    tmp = dest + ".part"
    for u in (url, RELAY + url):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=600) as r, open(tmp, "wb") as f:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
            if os.path.getsize(tmp) > 1_000_000:
                os.replace(tmp, dest)
                return u
        except Exception as e:
            print(f"  download failed via {u[:60]}...: {e}", file=sys.stderr)
    raise RuntimeError("replay download failed (expired replay? blocked network?)")


def ensure_bins():
    bindir = os.path.join(ROOT, "parser", "bin")
    os.makedirs(bindir, exist_ok=True)
    for name in ("extract", "decompress"):
        subprocess.run(["go", "build", "-o", os.path.join(bindir, name), f"./cmd/{name}"], cwd=os.path.join(ROOT, "parser"), check=True)
    return bindir


def patch_name(patch_id, patches):
    for p in patches:
        if p["id"] == patch_id:
            return p["name"]
    return None


def build(mid, bindir, patches, focus_account):
    meta = get_json(f"{OD}/matches/{mid}")
    if not meta.get("replay_salt"):
        raise RuntimeError("OpenDota has no replay_salt; try POST /api/request/<id> first")
    patch = patch_name(meta.get("patch"), patches) or ""
    os.makedirs(CACHE, exist_ok=True)
    dem = os.path.join(CACHE, f"{mid}.dem")
    if not os.path.exists(dem):
        comp = os.path.join(CACHE, f"{mid}.dem.compressed")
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
    data["meta"].update({
        "start_time": meta.get("start_time"), "duration": meta.get("duration"), "radiant_win": meta.get("radiant_win"),
        "lobby_type": meta.get("lobby_type"), "game_mode": meta.get("game_mode"),
        "radiant_score": meta.get("radiant_score"), "dire_score": meta.get("dire_score"),
        "source": {"opendota": f"https://www.opendota.com/matches/{mid}", "replay": "Valve replay CDN (cluster %s)" % meta.get("cluster")},
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    })
    os.makedirs(os.path.join(OUT_DIR, "matches"), exist_ok=True)
    out = os.path.join(OUT_DIR, "matches", f"{mid}.json.gz")
    with gzip.open(out, "wt", compresslevel=9) as f:
        json.dump(data, f, separators=(",", ":"))
    fs = data["meta"].get("focus_slot", -1)
    summary = {
        "match_id": str(mid), "patch": patch, "start_time": meta.get("start_time"), "duration": meta.get("duration"),
        "radiant_win": meta.get("radiant_win"), "radiant_score": meta.get("radiant_score"), "dire_score": meta.get("dire_score"),
        "heroes": [{"name": h["name"], "team": h["team"]} for h in data["heroes"]],
        "focus_slot": fs, "file": f"matches/{mid}.json.gz", "bytes": os.path.getsize(out),
    }
    print(f"  wrote {out} ({summary['bytes']/1e6:.2f} MB gz)")
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("match_ids", nargs="*")
    ap.add_argument("--account", help="Steam32 account id: picks recent ranked matches and marks the focus hero")
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--patch", help="only matches on this patch name, e.g. 7.42")
    a = ap.parse_args()
    patches = get_json(f"{OD}/constants/patch")
    ids = list(a.match_ids)
    if a.account and not ids:
        recent = get_json(f"{OD}/players/{a.account}/matches?limit=30&lobby_type=7")
        want = [p["id"] for p in patches if p["name"] == a.patch] if a.patch else None
        for m in recent:
            if len(ids) >= a.limit:
                break
            if want:
                pm = get_json(f"{OD}/matches/{m['match_id']}")
                if pm.get("patch") not in want:
                    continue
            ids.append(str(m["match_id"]))
    bindir = ensure_bins()
    idx_path = os.path.join(OUT_DIR, "index.json")
    index = {"matches": []}
    if os.path.exists(idx_path):
        index = json.load(open(idx_path))
    by_id = {m["match_id"]: m for m in index["matches"]}
    failures = []
    for mid in ids:
        print(f"match {mid}")
        try:
            by_id[str(mid)] = build(mid, bindir, patches, a.account)
        except Exception as e:
            print(f"  FAILED: {e}", file=sys.stderr)
            failures.append({"match_id": str(mid), "error": str(e)})
    index["matches"] = sorted(by_id.values(), key=lambda m: -(m.get("start_time") or 0))
    index["generated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    os.makedirs(OUT_DIR, exist_ok=True)
    json.dump(index, open(idx_path, "w"), indent=1)
    print(f"index: {len(index['matches'])} matches; failures: {failures}")
    sys.exit(1 if failures and len(failures) == len(ids) else 0)


if __name__ == "__main__":
    main()
