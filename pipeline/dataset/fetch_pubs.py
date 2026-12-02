#!/usr/bin/env python3
"""High-MMR ranked pubs on 7.42: listing via /api/publicMatches (Immortal min_rank=80, Divine 70-79),
detail via /api/matches/{id}, parse requests via POST /api/request/{id} (capped).
Usage: fetch_pubs.py list|detail|request|refetch  [args]"""
import json, os, sys, gzip, random
from odlib import req, wjson, ROOT, now, QuotaStop
PATCH_START = 1795017600
OUT = os.path.join(ROOT, "raw", "pubs")
FOCUS = {49, 81, 85, 2, 102, 57, 38, 135, 77}  # DK CK Undying Axe Abaddon Omniknight Beastmaster Dawnbreaker Lycan
BR = {"immortal": {"min_rank": 80}, "divine": {"min_rank": 70, "max_rank": 79}}

def listing(pages_imm=40, pages_div=25):
    for br, pages in (("immortal", pages_imm), ("divine", pages_div)):
        path = f"{OUT}/publicMatches_{br}.json"
        rows = json.load(open(path))["rows"] if os.path.exists(path) else []
        seen = {r["match_id"] for r in rows}
        lt = min(seen) if seen else None
        for _ in range(pages):
            p = dict(BR[br]); 
            if lt: p["less_than_match_id"] = lt
            page = req("/publicMatches", p)
            if not page: break
            new = [r for r in page if r["match_id"] not in seen and r.get("lobby_type") == 7 and r["start_time"] >= PATCH_START]
            rows += new; seen |= {r["match_id"] for r in new}
            lt = min(r["match_id"] for r in page)
            if min(r["start_time"] for r in page) < PATCH_START: break
        wjson(path, {"retrieved": now(), "source": f"https://api.opendota.com/api/publicMatches?{BR[br]}", "rows": rows})
        print(br, "ranked listing rows:", len(rows), "date range", min(r['start_time'] for r in rows), max(r['start_time'] for r in rows))

def pick(br, n):
    rows = json.load(open(f"{OUT}/publicMatches_{br}.json"))["rows"]
    rows = [r for r in rows if r.get("duration", 0) >= 900]  # skip <15 min (abandons/stomps-by-leave)
    random.seed(742)
    foc = [r for r in rows if FOCUS & set(r["radiant_team"] + r["dire_team"])]
    rest = [r for r in rows if r not in foc]
    random.shuffle(foc); random.shuffle(rest)
    k = int(n * 0.7)
    sel = foc[:k] + rest[:n - min(k, len(foc))]
    return [r["match_id"] for r in sel][:n]

def detail(n_imm=300, n_div=200):
    for br, n in (("immortal", n_imm), ("divine", n_div)):
        d = f"{OUT}/detail_{br}"; os.makedirs(d, exist_ok=True)
        ok = fail = 0
        for mid in pick(br, n):
            p = f"{d}/{mid}.json.gz"
            if os.path.exists(p): ok += 1; continue
            try: m = req(f"/matches/{mid}")
            except QuotaStop as e: print("stop:", e); return
            if not m: fail += 1; continue
            with gzip.open(p, "wt") as f: json.dump(m, f)
            ok += 1
        print(br, "detail ok", ok, "failed", fail)

def request(cap=250):
    """Parse requests for unparsed details (cap = total requests ever made, tracked in parse_requests.json)."""
    reqd_path = f"{OUT}/parse_requests.json"
    reqd = json.load(open(reqd_path)) if os.path.exists(reqd_path) else {}
    cands = []
    for br in ("immortal", "divine"):
        d = f"{OUT}/detail_{br}"
        for fn in sorted(os.listdir(d)):
            m = json.load(gzip.open(f"{d}/{fn}"))
            if m.get("version") is None and str(m["match_id"]) not in reqd:
                foc = bool(FOCUS & {p["hero_id"] for p in m["players"]})
                cands.append((0 if br == "immortal" else 1, 0 if foc else 1, m["match_id"], br))
    cands.sort()
    n = 0
    for _, _, mid, br in cands:
        if len(reqd) >= cap: break
        try: r = req(f"/request/{mid}", method="POST", gap=1.5)
        except QuotaStop as e: print("stop:", e); break
        reqd[str(mid)] = {"bracket": br, "t": now(), "resp": r}
        n += 1
        if n % 25 == 0: wjson(reqd_path, reqd)
    wjson(reqd_path, reqd)
    print("parse requests total", len(reqd), "new", n)

def refetch():
    reqd = json.load(open(f"{OUT}/parse_requests.json"))
    up = still = 0
    for mid, info in reqd.items():
        p = f"{OUT}/detail_{info['bracket']}/{mid}.json.gz"
        if os.path.exists(p) and json.load(gzip.open(p)).get("version") is not None: up += 1; continue
        try: m = req(f"/matches/{mid}")
        except QuotaStop as e: print("stop:", e); break
        if m and m.get("version") is not None:
            with gzip.open(p, "wt") as f: json.dump(m, f)
            up += 1
        else: still += 1
    print("parsed now", up, "still unparsed", still)


# ---- expansion (batch 2) ----
GAP1 = {81}            # Chaos Knight: no offlane replays in batch 1
GAP2 = {49, 85, 2}     # DK, Undying, Axe

def list_new(max_pages=60):
    """Page from the newest public match down to the newest one already stored (new games since batch 1)."""
    for br in ("immortal", "divine"):
        path = f"{OUT}/publicMatches_{br}.json"
        doc = json.load(open(path)); rows = doc["rows"]; seen = {r["match_id"] for r in rows}; top = max(seen)
        lt, added = None, 0
        for _ in range(max_pages):
            p = dict(BR[br])
            if lt: p["less_than_match_id"] = lt
            try: page = req("/publicMatches", p)
            except QuotaStop as e: print("stop:", e); break
            if not page: break
            new = [r for r in page if r["match_id"] not in seen and r.get("lobby_type") == 7 and r["start_time"] >= PATCH_START]
            rows += new; seen |= {r["match_id"] for r in new}; added += len(new)
            lt = min(r["match_id"] for r in page)
            if lt <= top: break
        doc.update({"rows": rows, "retrieved_batch2": now()}); wjson(path, doc)
        print(br, "listing +", added, "total", len(rows), flush=True)

def detail_more(n_imm=400, n_div=250):
    """More match details, gap heroes first (CK, then DK/Undying/Axe, then other focus offlaners, then random)."""
    other = {f"{OUT}/detail_{b}/{fn}".split("/")[-1] for b in ("immortal", "divine") if os.path.isdir(f"{OUT}/detail_{b}") for fn in os.listdir(f"{OUT}/detail_{b}")}
    for br, n in (("immortal", n_imm), ("divine", n_div)):
        rows = [r for r in json.load(open(f"{OUT}/publicMatches_{br}.json"))["rows"] if r.get("duration", 0) >= 900 and f"{r['match_id']}.json.gz" not in other]
        random.seed(7421); random.shuffle(rows)
        rank = lambda r: (0 if GAP1 & set(r["radiant_team"] + r["dire_team"]) else 1 if GAP2 & set(r["radiant_team"] + r["dire_team"])
                          else 2 if FOCUS & set(r["radiant_team"] + r["dire_team"]) else 3)
        rows.sort(key=rank)
        d = f"{OUT}/detail_{br}"; os.makedirs(d, exist_ok=True); ok = fail = 0
        for r in rows[:n]:
            try: m = req(f"/matches/{r['match_id']}")
            except QuotaStop as e: print("stop:", e); return
            if not m: fail += 1; continue
            with gzip.open(f"{d}/{r['match_id']}.json.gz", "wt") as f: json.dump(m, f)
            other.add(f"{r['match_id']}.json.gz"); ok += 1
        print(br, "detail_more ok", ok, "failed", fail, "gap-hero matches in pick:", sum(rank(r) < 2 for r in rows[:n]), flush=True)

def detail_ids(path):
    """Batch 3: fetch details for [[match_id, bracket], ...] chosen by tools/select_b3.py."""
    ok = fail = 0
    for mid, br in json.load(open(path)):
        d = f"{OUT}/detail_{br}"; os.makedirs(d, exist_ok=True); p = f"{d}/{mid}.json.gz"
        if os.path.exists(p) or any(os.path.exists(f"{OUT}/detail_{b}/{mid}.json.gz") for b in ("immortal", "divine")): ok += 1; continue
        try: m = req(f"/matches/{mid}")
        except QuotaStop as e: print("stop:", e); return
        if not m: fail += 1; continue
        with gzip.open(p, "wt") as f: json.dump(m, f)
        ok += 1
    print("detail_ids ok", ok, "failed", fail)

def request_ids(path):
    """Parse requests only for the given [[match_id, bracket], ...] list when still unparsed."""
    reqd_path = f"{OUT}/parse_requests.json"
    reqd = json.load(open(reqd_path)) if os.path.exists(reqd_path) else {}
    n = 0
    for mid, br in json.load(open(path)):
        p = f"{OUT}/detail_{br}/{mid}.json.gz"
        if not os.path.exists(p) or str(mid) in reqd: continue
        if json.load(gzip.open(p)).get("version") is not None: continue
        try: r = req(f"/request/{mid}", method="POST", gap=1.5)
        except QuotaStop as e: print("stop:", e); break
        reqd[str(mid)] = {"bracket": br, "t": now(), "resp": r}; n += 1
        if n % 25 == 0: wjson(reqd_path, reqd)
    wjson(reqd_path, reqd); print("parse requests total", len(reqd), "new", n)

if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd in ("detail_ids", "request_ids"): {"detail_ids": detail_ids, "request_ids": request_ids}[cmd](sys.argv[2]); sys.exit()
    args = [int(a) for a in sys.argv[2:]]
    {"list": listing, "detail": detail, "request": request, "refetch": refetch, "list_new": list_new, "detail_more": detail_more}[cmd](*args)
