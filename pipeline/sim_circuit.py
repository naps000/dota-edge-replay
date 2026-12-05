# Season 3 on: no league. Run by sim_league.py (exec, in its namespace) in place of the two splits.
# Like the pro scene now: third-party events, each with a few invites and regional closed qualifiers, and circuit points
# that decide the eight direct TI invites. Four majors (16 teams: Swiss stage, then an 8-team double-elimination playoff)
# and four minors (12 teams: two round-robin groups, then a 4-team playoff) for the teams below the top 12.
# A transfer window sits halfway; after the eighth event the other eight TI places go through regional TI qualifiers.
CAL = [("Northwind Invitational", "Minor", "Oslo"), ("Meridian Masters", "Major", "Lisbon"), ("Saltmarsh Cup", "Minor", "Manila"), ("Solstice Major", "Major", "Shanghai"),
       ("Highland Open", "Minor", "Lima"), ("Starfall Championship", "Major", "Belgrade"), ("Riverside Series", "Minor", "Kuala Lumpur"), ("Zenith Major", "Major", "Dubai")]
PTS = {"Major": {"1": 800, "2": 560, "3": 400, "4": 300, "5–6": 200, "7–8": 120, "9–11": 50, "12–14": 20, "15–16": 0},
       "Minor": {"1": 200, "2": 120, "3–4": 60, "5–8": 20, "9–12": 0}}
EPOOL = {"Major": 1000000, "Minor": 250000}
EPRIZE = {"Major": {"1": 35, "2": 17, "3": 11, "4": 8, "5–6": 5, "7–8": 3.5, "9–11": 2, "12–14": 1.5, "15–16": .75},
          "Minor": {"1": 40, "2": 20, "3–4": 10, "5–8": 4, "9–12": 1}}
QSLOTS = {"Major": {"WEU": 2, "EEU": 1, "CN": 2, "SEA": 1, "NA": 1, "SA": 1, "MESWA": 1}, "Minor": {r: 1 for r in REGIONS}}
TIQ = {"WEU": 2, "EEU": 1, "CN": 1, "SEA": 1, "NA": 1, "SA": 1, "MESWA": 1}
NINV = {"Major": 7, "Minor": 5}
CP = collections.Counter(); EVENTS = []; EV_EARN_T = collections.Counter(); EV_EARN_P = collections.Counter(); EV_CAREER = []
SEED0 = {t: i for i, t in enumerate(PREV["season_order"])}
def ranking(): return sorted(SLOT, key=lambda t: (-CP[t], SEED0.get(t, 100), t))
def seeded(ts): r = {t: i for i, t in enumerate(ranking())}; return sorted(ts, key=lambda t: r.get(t, 999))

def qualify(pool, slots, label, final_bo=3):
    """Single elimination among a seeded pool until `slots` teams are left; the top seeds get byes when the pool is not a power of two."""
    cur = list(pool); out = []
    while len(cur) > slots:
        p2 = 1
        while p2 * 2 < len(cur): p2 *= 2
        m = len(cur) - max(slots, p2); k = len(cur); top = cur[:k - 2 * m]; low = cur[k - 2 * m:]
        bo = final_bo if k - m == slots else 3; win = []
        for i in range(m):
            w_, l_ = series(low[i], low[-1 - i], bo, 2, label); win.append(w_); out.append(l_)
        cur = top + [x for x in low if x in win]
    return cur, out

def swiss(teams, label, stage):
    """16 teams, best of 3: three wins go through, three losses go home. Pairs teams on the same record, high seed against low, no rematches."""
    rec = {t: [0, 0] for t in teams}; met = set(); sd = {t: i for i, t in enumerate(teams)}
    for rnd in range(5):
        alive = [t for t in teams if rec[t][0] < 3 and rec[t][1] < 3]
        for key in sorted({tuple(rec[t]) for t in alive}, key=lambda x: (-x[0], x[1])):
            b = sorted([t for t in alive if tuple(rec[t]) == key], key=sd.get)
            while b:
                a = b.pop(0); o = next((x for x in reversed(b) if (a, x) not in met), b[-1]); b.remove(o); met |= {(a, o), (o, a)}
                w_, l_ = series(a, o, 3, stage, f"{label} · Swiss round {rnd + 1}"); rec[w_][0] += 1; rec[l_][1] += 1
    order = sorted(teams, key=lambda t: (-rec[t][0], rec[t][1], sd[t]))
    return order, rec

def de8(s, label, stage):
    """8-team double elimination, all best of 3 but a best-of-5 grand final. Returns places."""
    S = lambda a, b, r, bo=3: series(a, b, bo, stage, f"{label} · {r}")
    pl_ = {}; uq = [S(s[0], s[7], "Upper QF"), S(s[3], s[4], "Upper QF"), S(s[1], s[6], "Upper QF"), S(s[2], s[5], "Upper QF")]
    lr = [S(uq[0][1], uq[1][1], "Lower R1"), S(uq[2][1], uq[3][1], "Lower R1")]
    for _, l_ in lr: pl_[l_] = "7–8"
    us = [S(uq[0][0], uq[1][0], "Upper SF"), S(uq[2][0], uq[3][0], "Upper SF")]
    lq = [S(lr[0][0], us[1][1], "Lower QF"), S(lr[1][0], us[0][1], "Lower QF")]
    for _, l_ in lq: pl_[l_] = "5–6"
    uf = S(us[0][0], us[1][0], "Upper Final"); ls = S(lq[0][0], lq[1][0], "Lower SF"); pl_[ls[1]] = "4"
    lf = S(ls[0], uf[1], "Lower Final"); pl_[lf[1]] = "3"
    w_, r_ = S(uf[0], lf[0], "Grand Final", 5); pl_[w_] = "1"; pl_[r_] = "2"
    return pl_, w_ == lf[0]

def minor_main(teams, label, stage):
    gs = [teams[0::4] + teams[3::4], teams[1::4] + teams[2::4]]; tables = []; pl_ = {}
    for gi, grp in enumerate(gs):
        pts = collections.Counter()
        for i in range(6):
            for j in range(i + 1, 6):
                series(grp[i], grp[j], 2, stage, f"{label} · Group {'AB'[gi]}"); x = SERIES[-1]; pts[grp[i]] += x["score"][0]; pts[grp[j]] += x["score"][1]
        o = sorted(grp, key=lambda t: (-pts[t], teams.index(t))); tables.append([[t, pts[t]] for t in o])
        for t in o[2:4]: pl_[t] = "5–8"
        for t in o[4:]: pl_[t] = "9–12"
    A, B = [x[0] for x in tables[0]], [x[0] for x in tables[1]]
    s1 = series(A[0], B[1], 3, stage, f"{label} · Semifinal"); s2 = series(B[0], A[1], 3, stage, f"{label} · Semifinal")
    pl_[s1[1]] = pl_[s2[1]] = "3–4"; w_, r_ = series(s1[0], s2[0], 5, stage, f"{label} · Grand Final"); pl_[w_] = "1"; pl_[r_] = "2"
    return pl_, tables

def run_event(e):
    global CUR_EV
    name, tier, city = CAL[e]; CUR_EV = e; rk = ranking(); n0 = len(SERIES)
    if tier == "Major":
        inv = rk[:6]; prev_minor = next((x for x in EVENTS[::-1] if x["tier"] == "Minor"), None)
        wc = prev_minor["winner"] if prev_minor and prev_minor["winner"] not in inv else next(t for t in rk if t not in inv)
        inv = inv + [wc]; barred = set(inv)
    else:
        inv = rk[12:12 + NINV["Minor"]]; barred = set(rk[:12]) | set(inv)
    quals = {}; through = []
    for r, k_ in QSLOTS[tier].items():
        reg = [t for t in rk if TEAMS[t]["region"] == r and t not in barred]
        closed = reg[:6]; rest = reg[6:]; opn = rng.sample(rest, min(2, len(rest)))   # six by ranking, two from the open qualifier
        pool = closed + [t for t in rest if t in opn]
        got, _ = qualify(pool, k_, f"{name} · {r} qualifier"); quals[r] = pool; through += got
    field = seeded(inv) + seeded(through)
    if len(field) < (16 if tier == "Major" else 12):   # a region too thin to fill its slots: the next team in the ranking takes it
        field += [t for t in rk if t not in field and t not in barred][: (16 if tier == "Major" else 12) - len(field)]
    for t in field: TEAMS[t].setdefault("ev_rosters", {})[e] = list(TEAMS[t]["roster"])
    if tier == "Major":
        order, rec = swiss(field, name, 6); top8 = order[:8]
        pl_, lb_run = de8(top8, name, 6)
        for t in order[8:]: pl_[t] = {2: "9–11", 1: "12–14", 0: "15–16"}[rec[t][0]]
        extra = {"swiss": [[t, rec[t][0], rec[t][1]] for t in order]}
    else:
        pl_, tables = minor_main(field, name, 5); extra = {"groups": tables}; lb_run = False
    w_ = next(t for t, p in pl_.items() if p == "1"); r_ = next(t for t, p in pl_.items() if p == "2")
    for t, p in pl_.items():
        CP[t] += PTS[tier][p]; prize = EPOOL[tier] * EPRIZE[tier][p] / 100   # the share is per team
        EV_EARN_T[t] += prize
        for q in TEAMS[t]["roster"]: EV_EARN_P[q] += prize * .17; EV_CAREER.append((q, name, f"{ord_c(p)} at the {name} with {TEAMS[t]['name']}"))
    gf_ = SERIES[-1]
    EVENTS.append({"name": name, "tier": tier, "city": city, "pool": EPOOL[tier], "prize": EPRIZE[tier], "points": PTS[tier], "invited": seeded(inv), "quals": quals,
                   "field": field, "place": pl_, "winner": w_, "runner": r_, "score": [max(gf_["score"]), min(gf_["score"])], "lb_run": lb_run, "series": [n0, len(SERIES)]} | extra)
    NEWS.append([name, f"{TEAMS[w_]['name']} win the {name} ({tier.lower()}, {city}), {max(gf_['score'])}–{min(gf_['score'])} over {TEAMS[r_]['name']}."])
    return EVENTS[-1]
ord_c = lambda p: "–".join(x + {"1": "st", "2": "nd", "3": "rd"}.get(x, "th") for x in p.split("–"))

for t in SLOT: TEAMS[t]["rosters"].append(list(TEAMS[t]["roster"]))
for e in range(4): run_event(e)
HALF_START = len(GAMES)
def half_rec(t, h):
    w = g_ = 0
    for g in (GAMES[:HALF_START] if h == 0 else GAMES[HALF_START:]):
        if t in (g[0], g[1]) and g[14] not in (3, 4): g_ += 1; w += (g[0] if g[2] == 0 else g[1]) == t
    return [w, g_]
TW = collections.defaultdict(lambda: [[0, 0], [0, 0]])
for t in SLOT: TW[t][0] = half_rec(t, 0)
rk = ranking(); rank1 = sorted(range(100), key=lambda s: (-CP[SLOT[s]], -(TW[SLOT[s]][0][0] + 1) / (TW[SLOT[s]][0][1] + 2)))   # ties on points: game win rate
CP_H1 = dict(CP)
NEWS.append(["Transfer window", f"Halfway: {TEAMS[rk[0]]['name']} lead the circuit with {CP[rk[0]]} points, ahead of {TEAMS[rk[1]]['name']} ({CP[rk[1]]})."])
transfer_window(rank1)
HALF = 1
for t in SLOT: TEAMS[t]["rosters"].append(list(TEAMS[t]["roster"]))
for e in range(4, 8): run_event(e)
for t in TEAMS:
    if t["id"] in SLOT or any(t["id"] in x["field"] for x in EVENTS): TW[t["id"]] = [half_rec(t["id"], 0), half_rec(t["id"], 1)]

# ---------- TI: the top eight in circuit points are invited; eight more come through regional qualifiers ----------
final_rank = ranking(); season = sorted(range(100), key=lambda s: final_rank.index(SLOT[s]))
invited = final_rank[:8]; CUR_EV = 8; qualified = []; lcq = []; TIQ_POOLS = {}
for r, k_ in TIQ.items():
    pool = [t for t in final_rank if TEAMS[t]["region"] == r and t not in invited][:8]; TIQ_POOLS[r] = pool
    got, out = qualify(pool, k_, f"TI qualifiers · {r} qualifier", final_bo=5); qualified += got; lcq += pool
NEWS.append(["TI qualifiers", "Through the regional TI qualifiers: " + ", ".join(TEAMS[t]["name"] for t in qualified) + "."])
CUR_EV = 9
