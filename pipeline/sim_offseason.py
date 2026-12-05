# The offseason between two simulated seasons. Run by sim_league.py (exec, in its namespace) when --season is 2 or more,
# right after last season's world is loaded: everyone gets a year older, veterans retire, banned players leave their teams,
# the bottom four are relegated and four orgs come up, a rookie class arrives, teams reshuffle their rosters after TI,
# and coaches are fired, rehired and bring their own style. Stories go to OFFNEWS and become reports in the wiki layer.
rc = random.Random(SEED + 5000 + SEASON)
OFFNEWS = []
def onews(*a): OFFNEWS.append(a)
_POS = ["carry", "mid", "offlaner", "soft support", "hard support"]
_nm = lambda t: TEAMS[t]["name"]; _poss = lambda x: x + ("'" if x.endswith("s") else "'s"); _pn = lambda p: PLAYERS[p]["name"]
_order = PREV["season_order"]; _rank = {t: i + 1 for i, t in enumerate(_order)}
_champ, _runner = PREV["champ"], PREV["runner"]
_role = lambda p: _POS[PLAYERS[p]["pos"] - 1]
def offmove(kind, p, frm, to, why): OFFMOVES.append([kind, p, frm, to, why])

for p in PLAYERS:   # a fresh season of stats
    p["s"] = [[0] * 5 for _ in range(2)]; p["h"] = collections.Counter(); p["hw"] = collections.Counter()
for t in TEAMS: t["rosters"] = []; t["slot"] = None
_before = {t: list(TEAMS[t]["roster"]) for t in SLOT}

# 1. a year older: young players grow, veterans slip
for p in PLAYERS:
    if p["id"] in RETIRED: continue
    p["age"] += 1
    p["skill"] += (.16 if p["age"] <= 20 else .06 if p["age"] <= 23 else 0 if p["age"] <= 26 else -.09) + float(npr.normal(0, .12))
    p["agg"] = round(min(1, max(0, p["agg"] + rng.uniform(-.08, .08) - (.03 if p["age"] > 26 else 0))), 2)

# 2. banned players are gone from their teams
_banned = {b["player"] for b in BANS if not b.get("served")}
_ban_team = {}
for t in SLOT:
    for k, pid in enumerate(TEAMS[t]["roster"]):
        if pid in _banned: TEAMS[t]["roster"][k] = None; _ban_team.setdefault(t, []).append(pid)
FREE[:] = [f for f in FREE if f not in _banned]

# 3. retirements
_retired = []
for t in SLOT:
    for k, pid in enumerate(TEAMS[t]["roster"]):
        if pid is None: continue
        p = PLAYERS[pid]
        if (p["age"] >= 30 and rng.random() < .3) or (p["age"] >= 28 and p["skill"] < -.9 and rng.random() < .35):
            TEAMS[t]["roster"][k] = None; offmove("retire", pid, t, None, f"retires at {p['age']}"); _retired.append(pid)
for f in list(FREE):
    p = PLAYERS[f]
    if (p["age"] >= 28 and rng.random() < .25) or (p["skill"] < -1.7 and p["age"] > 23): FREE.remove(f); offmove("retire", f, None, None, f"retires at {p['age']}"); _retired.append(f)
_gone = set(_retired)

# 3b. from season 4: players step away (a break, burnout, streaming, an analyst desk). They keep their status and some come back a year later.
_away = []; ra = random.Random(SEED + 7000 + SEASON)
if SEASON >= 4:
    _back = [p for p in sorted(AWAY) if ra.random() < .4]
    for p in _back: AWAY.discard(p); FREE.append(p); offmove("return", p, None, None, "back after a year away")
    _why = ["taking a break", "burnout", "moving to streaming", "personal reasons", "joining an analyst desk", "family reasons"]
    for t in SLOT:
        for k, pid in enumerate(TEAMS[t]["roster"]):
            if pid is None: continue
            p = PLAYERS[pid]
            if ra.random() < .06 + (.06 if p["age"] >= 25 else 0) + (.05 if p["skill"] < -.3 else 0):
                TEAMS[t]["roster"][k] = None; AWAY.add(pid); _away.append(pid); offmove("step away", pid, t, None, ra.choice(_why))
    for f in list(FREE):
        if f in _back: continue
        if ra.random() < .3: FREE.remove(f); AWAY.add(f); _away.append(f); offmove("step away", f, None, None, ra.choice(["no offers", "taking a break", "moving to streaming", "back to university"]))

# 4. relegation: the bottom four lose their slots; four orgs come up from the second division qualifier
_releg = _order[-4:]; _promoted = []
if SEASON == 4:   # contraction: the scene shrinks to 75 teams; the 25 weakest organisations fold and nobody replaces them
    _releg = [t for t in _order if t in SLOT][-(len(SLOT) - 75):]
    for t in _releg:
        for k, pid in enumerate(TEAMS[t]["roster"]):
            if pid is not None: FREE.append(pid); offmove("release", pid, t, None, "org folded")
            TEAMS[t]["roster"][k] = None
        SLOT.remove(t)
for t in (_releg if SEASON != 4 else []):
    s_ = SLOT.index(t)
    for k, pid in enumerate(TEAMS[t]["roster"]):
        if pid is not None: FREE.append(pid); offmove("release", pid, t, None, "team relegated" if not CIRCUIT else "org left the scene")
        TEAMS[t]["roster"][k] = None
    nt = new_team(rng.choice(list(STYLES)), rng.choice(REGIONS), 0, roster=[None] * 5); TEAMS[nt]["roster"] = [None] * 5; TEAMS[nt]["founded"] = 2025 + SEASON
    SLOT[s_] = nt; _promoted.append(nt); offmove("new team", None, t, nt, f"promoted, taking the slot of relegated {_nm(t)}" if not CIRCUIT else f"new org, replacing {_nm(t)}")

# 5. a rookie class
_rookies = []
for i in range(30 if SEASON < 4 else 18):
    pid = new_player(1 + i % 5, float(npr.normal(-.35, .7)), rng.choice(list(STYLES)), rng.choice(REGIONS), age=rng.randint(16, 18)); FREE.append(pid); _rookies.append(pid)
_prospect = max(_rookies, key=lambda p: PLAYERS[p]["skill"])

# 6. the post-TI shuffle
_buyouts = []; _requests = []
def _weakest(t): return min((k for k in range(5) if TEAMS[t]["roster"][k] is not None), key=lambda k: PLAYERS[TEAMS[t]["roster"][k]]["skill"], default=None)
for t in [x for x in _order if x in SLOT]:
    r = _rank[t]
    n = (0 if rng.random() < .7 else 1) if t == _champ else (1 if rng.random() < .5 else 0) if r <= 12 else ((rng.random() < .6) + (rng.random() < .15)) if r <= 40 else ((rng.random() < .75) + (rng.random() < .35) + (rng.random() < .1))
    for _ in range(n):
        k = _weakest(t)
        if k is None: break
        pid = TEAMS[t]["roster"][k]; TEAMS[t]["roster"][k] = None; FREE.append(pid); offmove("release", pid, t, None, "offseason shuffle")
    if r <= 12 and rng.random() < .45:   # contenders buy a star from a team further down
        k = rng.randrange(5); mine = TEAMS[t]["roster"][k]; base = PLAYERS[mine]["skill"] if mine is not None else -9
        sellers = [u for u in SLOT if _rank.get(u, 99) > 30 and TEAMS[u]["roster"][k] is not None]
        if sellers:
            u = max(sellers, key=lambda u: PLAYERS[TEAMS[u]["roster"][k]]["skill"]); star = TEAMS[u]["roster"][k]
            if PLAYERS[star]["skill"] > base + .35:
                if mine is not None: FREE.append(mine); offmove("release", mine, t, None, f"replaced by {_pn(star)}")
                TEAMS[u]["roster"][k] = None; TEAMS[t]["roster"][k] = star; PLAYERS[star]["teams"].append(t); offmove("transfer", star, u, t, "bought out"); _buyouts.append((star, u, t))
# stars on weak teams ask to leave
_top = sorted(PLAYERS[p]["skill"] for t in _order[:12] if t in SLOT for p in TEAMS[t]["roster"] if p is not None)
_bar = _top[len(_top) // 2] if _top else 9
for t in [x for x in _order[40:] if x in SLOT]:
    best = max((k for k in range(5) if TEAMS[t]["roster"][k] is not None), key=lambda k: PLAYERS[TEAMS[t]["roster"][k]]["skill"], default=None)
    if best is None: continue
    star = TEAMS[t]["roster"][best]
    if PLAYERS[star]["skill"] > _bar and rng.random() < .6:
        dest = [u for u in _order[:20] if u in SLOT and u != t and (TEAMS[u]["roster"][best] is None or PLAYERS[TEAMS[u]["roster"][best]]["skill"] < PLAYERS[star]["skill"] - .2)]
        if dest:
            u = dest[0]; old = TEAMS[u]["roster"][best]
            if old is not None: FREE.append(old); offmove("release", old, u, None, f"replaced by {_pn(star)}")
            TEAMS[t]["roster"][best] = None; TEAMS[u]["roster"][best] = star; PLAYERS[star]["teams"].append(u); offmove("transfer", star, t, u, "requested a move"); _requests.append((star, t, u))
# fill every empty seat: free agents, last season's released players and rookies
# from season 3 the league runs a draft-style order for free agents (weakest teams choose first) and shares revenue with the bottom
for t in sorted(SLOT, key=lambda t: _rank.get(t, 99), reverse=SEASON >= 3):
    for k in range(5):
        if TEAMS[t]["roster"][k] is not None: continue
        c = [f for f in FREE if PLAYERS[f]["pos"] == k + 1] or FREE
        f = max(c, key=lambda f: PLAYERS[f]["skill"] + (.15 if PLAYERS[f]["region"] == TEAMS[t]["region"] else 0) + float(npr.normal(0, .15)))
        FREE.remove(f); TEAMS[t]["roster"][k] = f; PLAYERS[f]["teams"].append(t)
        offmove("debut" if f in _rookies else "sign", f, None, t, "rookie" if f in _rookies else ("replacing a banned player" if t in _ban_team else "offseason"))

# 6b. from season 3: superteams. The champions and the richest orgs buy stars; one mid-table org gets an investor and goes all in.
# Balance: they swap a player back in each deal, start with little chemistry, and the bottom of the league gets a revenue share.
_super = []
if SEASON >= 3:
    _cands = [t for t in SLOT if t not in _promoted]
    _rich = list(dict.fromkeys([_champ] + sorted(_cands, key=lambda t: -EARN_T[t])[:3]))[:3]
    _inv = rc.choice([t for t in _order[15:50] if t in SLOT and t not in _rich]); _rich.append(_inv)
    for t in _rich:
        signed = []
        for _ in range(2 if t == _inv else 1 + (rc.random() < .5)):
            done = {PLAYERS[x]["pos"] - 1 for x in signed}   # never replace a star just signed
            k = min((k for k in range(5) if k not in done), key=lambda k: PLAYERS[TEAMS[t]["roster"][k]]["skill"])
            mine = TEAMS[t]["roster"][k]
            pool = [(u, TEAMS[u]["roster"][k]) for u in SLOT if u not in _rich and TEAMS[u]["roster"][k] is not None]
            u, star = max(pool, key=lambda x: PLAYERS[x[1]]["skill"])
            if PLAYERS[star]["skill"] < PLAYERS[mine]["skill"] + .2: break
            TEAMS[u]["roster"][k] = mine; PLAYERS[mine]["teams"].append(u); offmove("transfer", mine, t, u, f"sent the other way for {_pn(star)}")
            TEAMS[t]["roster"][k] = star; PLAYERS[star]["teams"].append(t); offmove("transfer", star, u, t, "superteam signing"); signed.append(star)
        TEAMS[t]["org"] += .2 if t == _inv else .12
        _super.append((t, signed))
    for t in _order[60:]:
        if t in SLOT: TEAMS[t]["org"] += .06

# 7. coaches: bad seasons cost jobs; free coaches with good records get hired first; a new coach can change how a team plays
_FN = "Alex Marco Ivan Chen Daniel Lukas Mateo Arjun Kim Omar Rafael Nikita Jonas Wei Tomas Diego Elias Hugo Leon Bao Samir Pavel Felix Andrei Yusuf".split()
_LN = "Novak Silva Petrov Wang Kowalski Santos Ivanov Lee Schmidt Nguyen Haddad Costa Fischer Popescu Tan Reyes Lindqvist Moreau Sato Kaya Horvat".split()
def _coach(t, note):
    c = {"id": len(COACHES), "name": (rc.choice(SYL) + rc.choice(SYL) + rc.choice(["", rc.choice(SYL)])).capitalize(), "real": f"{rc.choice(_FN)} {rc.choice(_LN)}", "age": rc.randint(27, 46),
         "region": TEAMS[t]["region"], "past": rc.choice(["former offlaner", "former support player", "former mid player", "analyst turned coach", "former carry", "long-time tournament analyst"]), "teams": [t], "note": note}
    COACHES.append(c); return c["id"]
_held = {TEAMS[t]["coach"][-1] for t in SLOT if TEAMS[t].get("coach")}
_avail = [c["id"] for c in COACHES if c["id"] not in _held]
_fired = []; _hired = []; _switch = []
for t in _releg:
    if TEAMS[t].get("coach"): _avail.append(TEAMS[t]["coach"][-1])
for t in SLOT:
    if t in _promoted: continue
    r = _rank.get(t, 99)
    if (r > 60 and rc.random() < .5) or (30 < r <= 60 and rc.random() < .2):
        old = TEAMS[t]["coach"][-1]; COACHES[old]["note"] = f"left {_nm(t)} after finishing #{r}"; _avail.append(old); _fired.append((t, old))
_best_free = sorted(set(_avail), key=lambda c: min((_rank.get(x, 99) for x in COACHES[c]["teams"]), default=99))
for t in [x for x, _ in _fired] + _promoted:
    if _best_free and rc.random() < .6: c = _best_free.pop(0); COACHES[c]["teams"].append(t); COACHES[c]["note"] = f"hired by {_nm(t)} for Season {SEASON}"
    else: c = _coach(t, f"first job, hired by {_nm(t)} for Season {SEASON}")
    TEAMS[t].setdefault("coach", []).append(c); _hired.append((t, c))
    if t not in _promoted and rc.random() < .45:
        old_style = TEAMS[t]["style"]; TEAMS[t]["style"] = rc.choice([x for x in STYLES if x != old_style]); _switch.append((t, old_style, c))

# 8. continuity is worth something: unchanged rosters keep their chemistry, the champions' org grows
for t in SLOT:
    kept = sum(p in _before.get(t, []) for p in TEAMS[t]["roster"])
    TEAMS[t]["chem"] = round(.05 + .05 * kept, 3) if t not in _promoted else -.05
    if t == _champ: TEAMS[t]["org"] += .1

# 9. stories
ch_lost = [p for p in _before[_champ] if p not in TEAMS[_champ]["roster"]]
onews("Offseason", f"{_nm(_champ)} {'run it back with the title-winning five' if not ch_lost else 'change the title-winning roster'}",
      f"The Season {SEASON - 1} champions " + ("keep all five players and coach " + COACHES[TEAMS[_champ]['coach'][-1]]['name'] + " for the title defence." if not ch_lost else
      "part with " + " and ".join(_pn(p) for p in ch_lost) + " and bring in " + " and ".join(_pn(p) for p in TEAMS[_champ]["roster"] if p not in _before[_champ]) + "."), [_champ], ch_lost)
for star, u, t in sorted(_buyouts, key=lambda x: -PLAYERS[x[0]]["skill"])[:3]:
    onews("Offseason", f"{_nm(t)} buy {_pn(star)} from {_nm(u)}", f"A contender's move: {_nm(t)} (#{_rank[t]} last season) pay out {_poss(_pn(star))} contract to fix their {_POS[PLAYERS[star]['pos'] - 1]} spot. {_nm(u)} finished #{_rank.get(u, '–')}.", [t, u], [star])
for star, t, u in _requests[:3]:
    onews("Offseason", f"{_pn(star)} asks out of {_nm(t)} and lands at {_nm(u)}", f"After a #{_rank.get(t, '–')} finish, {_poss(_nm(t))} best player requested a move. {_nm(u)} (#{_rank.get(u, '–')}) make room at {_POS[PLAYERS[star]['pos'] - 1]}.", [t, u], [star])
for pid in sorted(_retired, key=lambda p: -EARN_P[p])[:2]:
    p = PLAYERS[pid]; onews("Offseason", f"{_pn(pid)} retires", f"{_pn(pid)}, {p['age']}, retires after playing for {', '.join(dict.fromkeys(_nm(t) for t in p['teams'])) or 'no team'}, with ${EARN_P[pid]:,.0f} in prize money.", p["teams"][-1:], [pid])
if SEASON >= 4:
    onews("Offseason", f"The scene contracts: {len(_releg)} organisations fold, {len(SLOT)} teams left", f"Sponsors pulled out after a year without a league. {', '.join(_nm(t) for t in _releg[:6])} and {len(_releg) - 6} more close their doors; their players are free agents. "
          "The new season copies the real 2024–25 calendar: fifteen events from different organisers, TI invites and regional qualifiers in June, and three more events before TI.", _releg[:6])
    if _away:
        _ka = sorted(_away, key=lambda p: -PLAYERS[p]["skill"])[:3]
        onews("Offseason", f"{len(_away)} players step away, including {' and '.join(_pn(p) for p in _ka[:2])}", "Not retirements, but breaks: " + "; ".join(f"{_pn(p)} ({next(m[4] for m in OFFMOVES if m[0] == 'step away' and m[1] == p)})" for p in _ka) + f". {sum(1 for m in OFFMOVES if m[0] == 'return')} players who stepped away earlier are back." if any(m[0] == 'return' for m in OFFMOVES) else "Not retirements, but breaks: " + "; ".join(f"{_pn(p)} ({next(m[4] for m in OFFMOVES if m[0] == 'step away' and m[1] == p)})" for p in _ka) + ". Some may be back next season.", [], _ka)
elif CIRCUIT: onews("Offseason", f"No more league: Season {SEASON} is an open circuit of eight events", "The league is gone. Like the real scene, teams now chase invites and circuit points across four majors and four minors run by different organisers, each with regional qualifiers; the top eight in points go straight to TI and eight more come through regional TI qualifiers. "
    "Without a guaranteed slot, " + ", ".join(_nm(t) for t in _releg) + " lose their sponsors and fold. New organisations: " + ", ".join(_nm(t) for t in _promoted) + ".", _releg + _promoted)
else: onews("Offseason", "Relegated: " + ", ".join(_nm(t) for t in _releg), "The bottom four of last season lose their league slots and their players become free agents. Promoted from the second division qualifier: " + ", ".join(_nm(t) for t in _promoted) + ".", _releg + _promoted)
for t, pids in _ban_team.items():
    onews("Offseason", f"{_nm(t)} rebuild after the ban", f"With {' and '.join(_pn(p) for p in pids)} banned, {_nm(t)} sign " + ", ".join(_pn(p) for k, p in enumerate(TEAMS[t]["roster"]) if p not in _before[t]) + " and try to move on.", [t], [p for p in TEAMS[t]["roster"] if p not in _before[t]])
for t, old in _fired[:4]:
    c = TEAMS[t]["coach"][-1]
    onews("Offseason", f"{_nm(t)} replace coach {COACHES[old]['name']} with {COACHES[c]['name']}", f"{_nm(t)} finished #{_rank[t]} last season. {COACHES[c]['name']} ({COACHES[c]['past']}" + (f", previously with {_nm(COACHES[c]['teams'][-2])}" if len(COACHES[c]['teams']) > 1 else "") + ") takes over.", [t])
for t, old_style, c in _switch[:2]:
    onews("Offseason", f"New coach, new identity: {_nm(t)} go from {old_style.lower()} to {TEAMS[t]['style'].lower()}", f"{COACHES[c]['name']} has rebuilt how {_nm(t)} play: {STYLES[TEAMS[t]['style']]['blurb'].lower()}", [t])
pt = next((t for t in SLOT if _prospect in TEAMS[t]["roster"]), None)
onews("Offseason", f"Rookie class: {_pn(_prospect)} is the prospect everyone wanted", f"{len(_rookies)} players aged 16 to 18 entered the scene. The most talked-about, {_pn(_prospect)} ({_POS[PLAYERS[_prospect]['pos'] - 1]}, {PLAYERS[_prospect]['age']}), " + (f"signs with {_nm(pt)}." if pt is not None else "is still unsigned."), [pt] if pt is not None else [], [_prospect])
_mh = [H[i] for i in np.argsort(-PREV["ti_meta"])[:3]]
onews("Offseason", "The post-TI meta: everyone wants " + ", ".join(name.get(h, h) for h in _mh), f"Teams spent the break copying what won at The International. Expect {', '.join(name.get(h, h) for h in _mh)} in most drafts, and fewer heroes played out of position: the league tightened its drafts.", [_champ])
for t, signed in _super:
    if not signed: continue
    onews("Offseason", f"Superteam: {_nm(t)} add {' and '.join(_pn(p) for p in signed)}", (f"{_nm(t)} have a new investor and went all in" if t == _inv else f"{_nm(t)}, " + ("the defending champions" if t == _champ else f"with ${EARN_T[t]:,.0f} in career prize money") + ", spent big") +
          f": {', '.join(f'{_pn(p)} ({_role(p)})' for p in signed)} join. The roster on paper is the best {'in the league' if not CIRCUIT else 'on the circuit'}; the question is whether five stars become a team before TI.", [t], signed)
if _super and CIRCUIT: onews("Offseason", "Organisers answer the superteams with open qualifiers in every region", "Every event this season keeps most of its places for regional closed qualifiers, two of them open to anyone, and the weakest teams choose first from the free agent pool. Stars can stack; they still have to get through " + ("eight events." if SEASON == 3 else "the whole calendar."), [])
elif _super: onews("Offseason", "The league answers the superteams with revenue sharing and a free agent draft", "The bottom 40 teams get a bigger share of league revenue, and from this season the weakest teams choose first from the free agent pool. The aim: stars can stack, but nobody runs away with the league.", [])
_ns = sum(m[0] in ("sign", "transfer", "debut") for m in OFFMOVES); _nr = sum(m[0] == "release" for m in OFFMOVES)
onews("Offseason", f"Offseason in numbers: {_ns} signings, {_nr} releases, {len(_retired)} retirements", f"{sum(1 for t in SLOT if t not in _promoted and set(TEAMS[t]['roster']) == set(_before.get(t, [])))} teams kept the same five. {len(_fired)} coaches lost their jobs.", [])
