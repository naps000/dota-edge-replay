#!/usr/bin/env python3
"""Daily replay selection: pick about N new 7.42a pro / Immortal / Divine matches that are not in the site index yet,
favouring the heroes and hero+position pairs with the fewest replays. Writes derived/daily/<YYYYMMDD>.json (match ids)
for `build_replays3.py ids`. Resumable: if today's file exists it is reused unless --reselect is given.

Steps (OpenDota calls go through odlib.req: 1.1 s gap, retries, stops at the OD_DAY_FLOOR daily quota floor):
  1. listing refresh: /publicMatches (Immortal min_rank=80, Divine 70-79) newest pages via fetch_pubs.list_new, /proMatches newest pages
  2. coverage: replays per hero and per hero+position from data/stats lines of the published matches
  3. pre-selection from listing rows (hero ids only), then match details for the picks (cached in raw/)
  4. final greedy pick on details (positions from OpenDota lane_role + last hits at 10:00, as in features.py)
Env: DAILY_N (100), PRO_MAX (10), LIST_PAGES (30 per bracket), DETAIL_MAX (2.5*N), MIN_AGE_H (2), MAX_AGE_D (9),
     PRO_TIERS ("premium,professional"; "any" keeps every league), REQ_MAX (25 parse requests for detail without a replay salt)."""
import collections, glob, gzip, json, math, os, sys, time
from datetime import datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from odlib import req, wjson, ROOT, now, QuotaStop, state
from paths import REPO, WEB_DATA
import fetch_pubs

CUTOFF_A = 1795478400  # 2026-11-24T00:00Z, 7.42a release date (as in build_replays.py / features.py)
N = int(os.environ.get("DAILY_N", "100")); PRO_MAX = int(os.environ.get("PRO_MAX", "10"))
LIST_PAGES = int(os.environ.get("LIST_PAGES", "30")); DETAIL_MAX = int(os.environ.get("DETAIL_MAX", str(int(2.5 * N))))
MIN_AGE = 3600 * float(os.environ.get("MIN_AGE_H", "2")); MAX_AGE = 86400 * float(os.environ.get("MAX_AGE_D", "9"))
PRO_TIERS = os.environ.get("PRO_TIERS", "premium,professional"); REQ_MAX = int(os.environ.get("REQ_MAX", "25"))
DAY = os.environ.get("DAILY_DATE") or datetime.now().strftime("%Y%m%d")
OUTF = f"{ROOT}/derived/daily/{DAY}.json"
PUBS, PRO = f"{ROOT}/raw/pubs", f"{ROOT}/raw/pro"

def log(*a): print("[select]", *a, flush=True)

if os.path.exists(OUTF) and "--reselect" not in sys.argv:
    ids = json.load(open(OUTF))["ids"]; log(f"reusing {OUTF}: {len(ids)} ids"); sys.exit(0)

t_now = time.time()
H = json.load(open(f"{ROOT}/raw/constants_heroes.json"))
hkey = {int(k): v["name"].replace("npc_dota_hero_", "") for k, v in H.items()}

# ---- what we already have / tried ----
index = json.load(open(f"{WEB_DATA}/index.json"))["matches"]
have = {str(m["match_id"]) for m in index}
have |= {os.path.basename(p).split(".")[0] for p in glob.glob(f"{ROOT}/derived/replays3/*.json.gz")}
tried = set()
for p in glob.glob(f"{ROOT}/derived/replays3/failures*.json"):
    if os.path.basename(p) in (f"failures_{DAY}.json", f"failures_{DAY}_ids.json"): continue  # today's failures may be retried on a rerun
    tried |= {str(f["match_id"]) for f in json.load(open(p))}
skip = have | tried

# ---- coverage of the published replays ----
sys.path.insert(0, os.path.join(REPO, "pipeline"))
import stats
rows = stats.load_all()
cnt_h, cnt_hr = collections.Counter(), collections.Counter()
for m in index:
    r = rows.get(int(m["match_id"]))
    if r:
        for p in r["players"]:
            cnt_h[p["hero"]] += 1
            if p.get("pos"): cnt_hr[(p["hero"], int(p["pos"]))] += 1
    else:
        for h in m["heroes"]: cnt_h[h["name"].replace("npc_dota_hero_", "")] += 1
for k in hkey.values(): cnt_h.setdefault(k, 0)
log(f"index {len(index)} matches; least-sampled heroes:", sorted(cnt_h.items(), key=lambda x: x[1])[:8])

w = lambda n: 1.0 / math.sqrt(1 + n)

# ---- 1. listing refresh ----
try:
    fetch_pubs.list_new(LIST_PAGES)
except QuotaStop as e:
    log("listing stop:", e)
pro_list_p = f"{PRO}/proMatches_list.json"
pdoc = json.load(open(pro_list_p)) if os.path.exists(pro_list_p) else {"rows": []}
pseen = {r["match_id"] for r in pdoc["rows"]}; lt, added = None, 0
for _ in range(5):
    try: page = req("/proMatches", {"less_than_match_id": lt} if lt else None)
    except QuotaStop as e: log("proMatches stop:", e); break
    if not page: break
    new = [r for r in page if r["match_id"] not in pseen]
    pdoc["rows"] += new; pseen |= {r["match_id"] for r in new}; added += len(new)
    lt = page[-1]["match_id"]
    if page[-1]["start_time"] < max(CUTOFF_A, t_now - MAX_AGE) or not new: break
pdoc["retrieved_daily"] = now(); wjson(pro_list_p, pdoc); log("proMatches +", added)

def fresh(st): return st and max(CUTOFF_A, t_now - MAX_AGE) <= st <= t_now - MIN_AGE

def detail(path, mid):
    """Cached /matches/<id>; refetched when the cached copy has no replay salt and is older than 6 h."""
    if os.path.exists(path):
        m = json.load(gzip.open(path))
        if m.get("replay_salt") or time.time() - os.path.getmtime(path) < 6 * 3600: return m
    m = req(f"/matches/{mid}")
    if m:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with gzip.open(path, "wt") as f: json.dump(m, f)
    return m

def roles(players):
    """Position 1-5 from OpenDota lane_role and last hits at 10:00 (same rule as features.py); {} when unparsed."""
    res = {}
    for team in (True, False):
        grp = collections.defaultdict(list)
        for p in players:
            if (p["player_slot"] < 128) == team and p.get("lane_role"): grp[p["lane_role"]].append(p)
        for lr, ps in grp.items():
            ps.sort(key=lambda p: -((p.get("lh_t") or [0] * 11)[10] if len(p.get("lh_t") or []) > 10 else p.get("last_hits") or 0))
            for i, p in enumerate(ps):
                res[p["player_slot"]] = ({1: 1, 2: 2, 3: 3}.get(lr) if i == 0 and lr in (1, 2, 3) else (5 if lr == 1 else 4))
    return res

def take(players_roles):
    for h, pos in players_roles:
        cnt_h[h] += 1
        if pos: cnt_hr[(h, pos)] += 1

def gain(players_roles):
    return sum(w(cnt_h[h]) + (w(cnt_hr[(h, pos)]) if pos else 0.3) for h, pos in players_roles)

def hero_roles(m):
    rl = roles(m["players"])
    return [(hkey.get(p["hero_id"], str(p["hero_id"])), rl.get(p["player_slot"])) for p in m["players"]]

pending_req = []
quota_hit = False

# ---- 2. pro ----
explorer = {}
if os.path.exists(f"{PRO}/explorer_matches.json.gz"):
    explorer = {r["match_id"]: r for r in json.load(gzip.open(f"{PRO}/explorer_matches.json.gz"))["rows"]}
pro_sel = []
pro_c = sorted((r for r in pdoc["rows"] if fresh(r["start_time"]) and str(r["match_id"]) not in skip and r["match_id"] not in explorer),
               key=lambda r: -r["start_time"])
for r in pro_c[:4 * PRO_MAX]:
    if len(pro_sel) >= PRO_MAX: break
    try: m = detail(f"{PRO}/detail/{r['match_id']}.json.gz", r["match_id"])
    except QuotaStop as e: log("pro detail stop:", e); quota_hit = True; break
    if not m or not m.get("replay_salt") or len(m.get("players", [])) != 10: continue
    tier = (m.get("league") or {}).get("tier")
    if PRO_TIERS != "any" and tier not in PRO_TIERS.split(","): continue
    pr = hero_roles(m); pro_sel.append((m["match_id"], "pro", gain(pr))); take(pr)
log("pro picked", len(pro_sel), "of", len(pro_c), "new pro listing rows")

# ---- 3. pubs: pre-selection on listing rows ----
listing = {}
for br in ("immortal", "divine"):
    for r in json.load(open(f"{PUBS}/publicMatches_{br}.json"))["rows"]:
        if r["match_id"] in listing or str(r["match_id"]) in skip: continue
        if r.get("duration", 0) < 900 or not fresh(r["start_time"]): continue
        r = dict(r); r["bracket"] = br; listing[r["match_id"]] = r
cand = list(listing.values())
log("pub listing candidates", len(cand))
lc = collections.Counter(cnt_h)  # listing-level counts, heroes only
pre = []
heap = [(-sum(w(lc[hkey.get(h, '')]) for h in r["radiant_team"] + r["dire_team"]), i) for i, r in enumerate(cand)]
import heapq; heapq.heapify(heap)
while heap and len(pre) < DETAIL_MAX:
    s, i = heapq.heappop(heap); r = cand[i]
    cur = -sum(w(lc[hkey.get(h, '')]) for h in r["radiant_team"] + r["dire_team"])
    if heap and cur > heap[0][0] + 1e-9: heapq.heappush(heap, (cur, i)); continue  # stale score: re-queue
    pre.append(r)
    for h in r["radiant_team"] + r["dire_team"]: lc[hkey.get(h, '')] += 1

# ---- 4. details + final pick ----
pool, fetched = [], 0
reqd_p = f"{PUBS}/parse_requests.json"; reqd = json.load(open(reqd_p)) if os.path.exists(reqd_p) else {}
for r in pre:
    mid, br = r["match_id"], r["bracket"]
    paths = [f"{PUBS}/detail_{b}/{mid}.json.gz" for b in ("immortal", "divine")]
    path = next((p for p in paths if os.path.exists(p)), f"{PUBS}/detail_{br}/{mid}.json.gz")
    br = "immortal" if "/detail_immortal/" in path else "divine"
    try:
        before = os.path.exists(path) and os.path.getmtime(path)
        m = detail(path, mid)
        fetched += (not before or os.path.getmtime(path) != before) if m else 0
    except QuotaStop as e: log("detail stop:", e); quota_hit = True; break
    if not m or len(m.get("players", [])) != 10: continue
    if not m.get("replay_salt"):
        if str(mid) not in reqd and len(pending_req) < REQ_MAX:
            try: reqd[str(mid)] = {"bracket": br, "t": now(), "resp": req(f"/request/{mid}", method="POST", gap=1.5)}; pending_req.append(mid)
            except QuotaStop: quota_hit = True
        continue
    pool.append((mid, br, hero_roles(m), m.get("version") is not None))
wjson(reqd_p, reqd)
n_pub = max(0, N - len(pro_sel)); sel = []
while pool and len(sel) < n_pub:
    best = max(pool, key=lambda x: gain(x[2]) + (0.5 if x[3] else 0))  # small bonus for OpenDota-parsed (known positions)
    pool.remove(best); sel.append((best[0], best[1], gain(best[2]))); take(best[2])
ids = [str(m) for m, *_ in pro_sel + sel]
os.makedirs(os.path.dirname(OUTF), exist_ok=True)
wjson(OUTF, {"date": DAY, "made": now(), "ids": ids, "brackets": dict(collections.Counter(b for _, b, _ in pro_sel + sel)),
             "details_fetched": fetched, "parse_requests": pending_req, "quota_floor_hit": quota_hit,
             "od_day_remaining": state.get("day_remaining"),
             "least_sampled_after": sorted(cnt_h.items(), key=lambda x: x[1])[:10]})
log(f"selected {len(ids)} ({dict(collections.Counter(b for _, b, _ in pro_sel + sel))}); details fetched {fetched}; "
    f"parse requests {len(pending_req)}; OpenDota day_remaining {state.get('day_remaining')} -> {OUTF}")
