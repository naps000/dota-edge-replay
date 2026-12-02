#!/usr/bin/env python3
"""Usage: build_replays3.py              (re-extract the batch-1 sample)
       build_replays3.py sample <pro|immortal|divine> <n>   (batch 2: new gap-hero offlane games)
Re-extract the dataset replay sample with the repo's schema-3 extractor (parser/ in this repo).
Output: derived/replays3/<id>.json.gz in exactly the format pipeline/build_matches.py writes (meta incl. tier/league/teams).
Matches already present as schema 3 in the repo are copied from there instead of re-downloaded."""
import gzip, json, os, shutil, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_replays import download, ROOT, now
from paths import WEB_DATA
REPO = WEB_DATA
BIN = os.environ.get("DOTA_EDGE_BIN", os.path.join(ROOT, "bin")); CACHE = f"{ROOT}/replays_cache"; OUT = f"{ROOT}/derived/replays3"
os.makedirs(OUT, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
pro = {r["match_id"]: r for r in json.load(gzip.open(f"{ROOT}/raw/pro/explorer_matches.json.gz"))["rows"]}
pubs = {}
for br in ("immortal", "divine"):
    d = f"{ROOT}/raw/pubs/detail_{br}"
    for fn in os.listdir(d): pubs.setdefault(int(fn.split(".")[0]), d + "/" + fn)
# Pro matches fetched one by one (/api/matches/<id>, e.g. by daily_select.py) when the explorer bulk file lacks them.
prodet = {}
if os.path.isdir(f"{ROOT}/raw/pro/detail"):
    for fn in os.listdir(f"{ROOT}/raw/pro/detail"):
        if fn.endswith(".json.gz"): prodet[int(fn.split(".")[0])] = f"{ROOT}/raw/pro/detail/{fn}"
GAP1, GAP2 = {81}, {49, 85, 2}
FOCUS = {49, 81, 85, 2, 102, 57, 38, 135, 77}

def sample(br, n):
    """Batch 2: parsed matches not yet extracted; offlane (lane_role 3) Chaos Knight first, then DK/Undying/Axe, then other focus offlaners."""
    have = {f.split(".")[0] for f in os.listdir(OUT) if f.endswith(".json.gz")}
    cands = []
    if br == "pro":
        pl = json.load(gzip.open(f"{ROOT}/raw/pro/explorer_player_matches.json.gz"))["rows"]
        off = {}
        for p in pl:
            if p["lane_role"] == 3: off.setdefault(p["match_id"], set()).add(p["hero_id"])
        for mid, r in pro.items():
            if r["replay_salt"] and r["start_time"] >= 1795478400 and str(mid) not in have:
                o = off.get(mid, set()); cands.append(((0 if o & GAP1 else 1 if o & GAP2 else 2 if o & FOCUS else 3), mid))
    else:
        for mid, path in pubs.items():
            if str(mid) in have or f"/detail_{br}/" not in path: continue
            m = json.load(gzip.open(path))
            if not m.get("replay_salt") or m.get("version") is None: continue
            o = {p["hero_id"] for p in m["players"] if p.get("lane_role") == 3}
            cands.append(((0 if o & GAP1 else 1 if o & GAP2 else 2 if o & FOCUS else 3), mid))
    cands.sort()
    return [{"match_id": str(mid)} for _, mid in cands[:n]]

repo_ids = {m["match_id"] for m in json.load(open(f"{REPO}/index.json"))["matches"] if m.get("file")}
if len(sys.argv) > 2 and sys.argv[1] == "ids":
    # build_replays3.py ids <file.json>: list of match ids (any bracket; bracket taken from the detail folder), resumable
    BR = None; want = []
    for mid in json.load(open(sys.argv[2])):
        pth = pubs.get(int(mid)) or ""
        if os.path.exists(f"{OUT}/{mid}.json.gz"): continue
        if "/detail_" in pth or int(mid) in pro or int(mid) in prodet: want.append({"match_id": str(mid)})
    rec = None
elif len(sys.argv) > 2 and sys.argv[1] == "sample":
    BR = sys.argv[2]; want = sample(BR, int(sys.argv[3]))
    rec = f"{ROOT}/derived/replays_b2/{BR}.json"; os.makedirs(os.path.dirname(rec), exist_ok=True)
else:
    BR = None; want = json.load(open(f"{ROOT}/derived/timelines/index.json"))["matches"]
fails = []
done_ids = json.load(open(rec)) if BR and os.path.exists(rec) else []
DEADLINE = float(os.environ.get("DAILY_DEADLINE", "0"))  # epoch seconds; the daily run stops downloading when it passes (rest is picked up next run)
for w in want:
    if DEADLINE and time.time() > DEADLINE: print("deadline reached; stopping downloads", flush=True); break
    mid = int(w["match_id"]); out = f"{OUT}/{mid}.json.gz"
    if os.path.exists(out): continue
    if str(mid) in repo_ids:
        shutil.copy(f"{REPO}/matches/{mid}.json.gz", out); print(mid, "copied from repo", flush=True); continue
    if mid in pro:
        m = pro[mid]; extra = {"tier": "pro", "league": m["league_name"]}
        if m.get("radiant_name") and m.get("dire_name"): extra["teams"] = [m["radiant_name"], m["dire_name"]]
    elif mid in prodet:
        m = json.load(gzip.open(prodet[mid])); extra = {"tier": "pro", "league": (m.get("league") or {}).get("name")}
        rn, dn = (m.get("radiant_team") or {}).get("name"), (m.get("dire_team") or {}).get("name")
        if rn and dn: extra["teams"] = [rn, dn]
    else:
        m = json.load(gzip.open(pubs[mid])); extra = {"tier": "high_mmr"}
    url = f"http://replay{m['cluster']}.valve.net/570/{mid}_{m['replay_salt']}.dem.bz2"
    comp, dem, raw = f"{CACHE}/{mid}.dem.compressed", f"{CACHE}/{mid}.dem", f"{CACHE}/{mid}.extract.json"
    t0 = time.time()
    try:
        via = download(url, comp)
        subprocess.run([f"{BIN}/decompress", comp, dem], check=True, capture_output=True)
        subprocess.run([f"{BIN}/extract", "-in", dem, "-out", raw, "-match", str(mid), "-patch", "7.42", "-focus-steam", ""], check=True, capture_output=True)
        data = json.load(open(raw))
        try:  # letter patch by start time (7.42 -> 7.42a), as pipeline/patches.py does for the rest of the dataset
            sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
            import patches; data["meta"]["patch"] = patches.label(data["meta"].get("patch") or "7.42", m.get("start_time"))
        except Exception as e: print("patch label skipped:", e, flush=True)
        data["meta"].update({"start_time": m.get("start_time"), "duration": m.get("duration"), "radiant_win": m.get("radiant_win"),
            "lobby_type": m.get("lobby_type"), "game_mode": m.get("game_mode"), "radiant_score": m.get("radiant_score"), "dire_score": m.get("dire_score"),
            "source": {"opendota": f"https://www.opendota.com/matches/{mid}", "replay": f"Valve replay CDN (cluster {m.get('cluster')})"},
            "built_at": now(), **extra})
        with open(out, "wb") as fo, gzip.GzipFile(fileobj=fo, mode="wb", compresslevel=9, mtime=0) as gz:
            gz.write(json.dumps(data, separators=(",", ":")).encode())
        print(mid, "ok", via, f"{os.path.getsize(out)/1e6:.2f}MB {time.time()-t0:.0f}s", flush=True)
        if BR:
            done_ids.append(mid); json.dump(done_ids, open(rec, "w"))
        elif mid not in pro and mid not in prodet:
            b = "immortal" if "/detail_immortal/" in pubs.get(mid, "") else "divine"
            rb = f"{ROOT}/derived/replays_b2/{b}.json"; os.makedirs(os.path.dirname(rb), exist_ok=True)
            l = json.load(open(rb)) if os.path.exists(rb) else []
            if mid not in l: l.append(mid); json.dump(l, open(rb, "w"))
    except Exception as e:
        err = e.stderr.decode()[-300:] if isinstance(e, subprocess.CalledProcessError) and e.stderr else str(e)
        fails.append({"match_id": mid, "error": err}); print(mid, "FAILED", err, flush=True)
    finally:
        for p in (comp, dem, raw):
            if os.path.exists(p): os.remove(p)
    time.sleep(2)
json.dump(fails, open(f"{OUT}/failures{'_' + BR if BR else ('_' + os.path.basename(sys.argv[2]).split('.')[0] if len(sys.argv) > 2 and sys.argv[1] == 'ids' else '')}.json", "w"))
print("done; failures:", len(fails))
