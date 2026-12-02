#!/usr/bin/env python3
"""Replay sample -> Go/Manta extractor (the repo parser/, schema 2) -> derived/replays/<bracket>/<id>.json.gz
Uses cluster/replay_salt already fetched (explorer rows / match detail), so no extra API calls.
Downloads are sequential through the HTTPS relay documented in the repo (direct http:// is blocked on this box).
.dem files are deleted after extraction (REPLAY_KEEP=1 to keep).
Usage: build_replays.py pro|immortal N"""
import gzip, json, os, subprocess, sys, time, urllib.request
from datetime import datetime, timezone
from odlib import ROOT, now
RELAY = os.environ.get("REPLAY_RELAY", "https://redota.timkurvers.workers.dev/?replay=")
BIN = os.environ.get("DOTA_EDGE_BIN", os.path.join(ROOT, "bin"))  # go build -o $DOTA_EDGE_BIN/{extract,decompress} ./cmd/... in parser/
CACHE = os.path.join(ROOT, "replays_cache")
CUTOFF_A = 1795478400  # 2026-11-24T00:00Z, 7.42a release date (date-level cutoff)
FOCUS = {49, 81, 85, 2, 102, 57, 38, 135, 77}
UA = {"User-Agent": "dota-edge-data/0.1 (non-commercial)"}

def candidates(br):
    out = []
    if br == "pro":
        meta = json.load(gzip.open(f"{ROOT}/raw/pro/explorer_matches.json.gz"))["rows"]
        pl = json.load(gzip.open(f"{ROOT}/raw/pro/explorer_player_matches.json.gz"))["rows"]
        off = {}
        for p in pl:
            if p["lane_role"] == 3 and p["hero_id"] in FOCUS: off.setdefault(p["match_id"], set()).add(p["hero_id"])
        tierrank = lambda r: 0 if "BLAST" in (r["league_name"] or "") else 1 if "DreamLeague" in (r["league_name"] or "") else 2
        for r in meta:
            if r["replay_salt"]:
                out.append((0 if r["start_time"] >= CUTOFF_A else 1, 0 if r["match_id"] in off else 1, tierrank(r), -r["match_id"], r["match_id"], r["cluster"], r["replay_salt"], r))
    else:
        d = f"{ROOT}/raw/pubs/detail_{br}"
        for fn in os.listdir(d):
            m = json.load(gzip.open(f"{d}/{fn}"))
            if not m.get("replay_salt"): continue
            foc = any(p["hero_id"] in FOCUS and (p.get("lane_role") in (3, None)) for p in m["players"])
            out.append((0 if m["start_time"] >= CUTOFF_A else 1, 0 if foc else 1, 0, -m["match_id"], m["match_id"], m["cluster"], m["replay_salt"], m))
    out.sort(key=lambda x: x[:4])
    return out

def download(url, dest):
    tmp = dest + ".part"
    last = ""
    # direct first (blocked on some hosts), then the HTTPS relay with retries and backoff
    for k, u in enumerate([url] + [RELAY + url] * int(os.environ.get("REPLAY_TRIES", "3"))):
        if k > 1: time.sleep(10 * (k - 1))
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=300) as r, open(tmp, "wb") as f:
                while True:
                    b = r.read(1 << 20)
                    if not b: break
                    f.write(b)
            if os.path.getsize(tmp) > 1_000_000:
                os.replace(tmp, dest); return "direct" if u == url else "relay"
        except Exception as e:
            last = repr(e)[:160]
            if k > 0 and getattr(e, "code", None) in (404, 410): break  # expired on Valve's side: retrying will not help
    if os.path.exists(tmp): os.remove(tmp)
    raise RuntimeError(f"download failed ({last}); replay likely expired")

def main(br, n):
    outd = f"{ROOT}/derived/replays/{br}"; os.makedirs(outd, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
    idxp = f"{outd}/index.json"
    idx = json.load(open(idxp)) if os.path.exists(idxp) else {"matches": [], "failures": []}
    done = {m["match_id"] for m in idx["matches"]}; tried = {f["match_id"] for f in idx["failures"]}
    for *_, mid, cluster, salt, meta in candidates(br):
        if len(idx["matches"]) >= n: break
        if str(mid) in done or str(mid) in tried: continue
        url = f"http://replay{cluster}.valve.net/570/{mid}_{salt}.dem.bz2"
        comp, dem, raw = f"{CACHE}/{mid}.dem.compressed", f"{CACHE}/{mid}.dem", f"{CACHE}/{mid}.extract.json"
        t0 = time.time()
        try:
            via = download(url, comp)
            subprocess.run([f"{BIN}/decompress", comp, dem], check=True, capture_output=True)
            os.remove(comp)
            subprocess.run([f"{BIN}/extract", "-in", dem, "-out", raw, "-match", str(mid), "-patch", "7.42", "-focus-steam", ""], check=True, capture_output=True)
            data = json.load(open(raw))
            data["meta"].update({k: meta.get(k) for k in ("start_time", "duration", "radiant_win", "radiant_score", "dire_score", "lobby_type", "game_mode", "leagueid")})
            data["meta"].update({"patch_detail": ("7.42a" if meta["start_time"] >= CUTOFF_A else "7.42"), "bracket": br, "league_name": meta.get("league_name"),
                "source": {"opendota": f"https://www.opendota.com/matches/{mid}", "replay": f"Valve replay CDN cluster {cluster} via {via}"},
                "built_at": now()})
            out = f"{outd}/{mid}.json.gz"
            with gzip.open(out, "wt", compresslevel=9) as f: json.dump(data, f, separators=(",", ":"))
            idx["matches"].append({"match_id": str(mid), "bracket": br, "patch": ("7.42a" if meta["start_time"] >= CUTOFF_A else "7.42"), "start_time": meta.get("start_time"), "duration": meta.get("duration"),
                "radiant_win": meta.get("radiant_win"), "radiant_score": meta.get("radiant_score"), "dire_score": meta.get("dire_score"),
                "league_name": meta.get("league_name"), "heroes": [{"name": h["name"], "team": h["team"]} for h in data["heroes"]],
                "focus_slot": -1, "file": f"matches/{mid}.json.gz", "bytes": os.path.getsize(out), "via": via})
            print(f"{mid} ok via {via} {os.path.getsize(out)/1e6:.2f}MB {time.time()-t0:.0f}s", flush=True)
        except Exception as e:
            err = e.stderr.decode()[-300:] if isinstance(e, subprocess.CalledProcessError) and e.stderr else str(e)
            idx["failures"].append({"match_id": str(mid), "error": err, "t": now()})
            print(f"{mid} FAILED {err}", flush=True)
        finally:
            for p in (comp, raw) + (() if os.environ.get("REPLAY_KEEP") else (dem,)):
                if os.path.exists(p): os.remove(p)
        idx["generated_at"] = now()
        json.dump(idx, open(idxp, "w"), indent=1)
        time.sleep(2)
    print(f"{br}: {len(idx['matches'])} built, {len(idx['failures'])} failed")

if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]))
