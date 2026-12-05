"""Model training league: a simulated pro Dota 2 season. 100 generated teams play two splits of a round robin (a double round robin,
sides swapped) with a transfer window between them; then 12 teams are invited to a TI-style event, 16 more play a last chance
qualifier for 4 places, and the 16 play groups and a double-elimination main event.
Everything is invented (teams, players, logos, games) but the model is fitted to real patch data: hero strength and roles from
Divine+ ranked games, synergy and counters from the same 380k games, each hero's power curve from how its net worth grows in
our 7.42a replays, and game length, kills, Roshan and side balance from our pro games.

  python3 pipeline/sim_league.py [--seed N]   ->  web/public/data/sim/league.json, games.json
"""
import json, math, random, statistics as st, sys, collections
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web/public/data/sim"
SEED = int(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else 742
rng = random.Random(SEED); npr = np.random.default_rng(SEED)

# ---------- what the real data says ----------
draft = json.load(open(ROOT / "web/public/data/draft.json")); site = json.load(open(ROOT / "web/public/data/site.json"))
H = draft["order"]; N = len(H); ix = {h: i for i, h in enumerate(H)}
name = {h["key"]: h["name"] for h in site["meta"]["heroes"]}
WIN = np.array([draft["heroes"][h]["win"] for h in H]); PICK = np.array([draft["heroes"][h]["pick"] for h in H])
VS = np.array(draft["vs"], float) / 1000; WITH = np.array(draft["with"], float) / 1000   # stored in tenths of a point
ROLE = np.zeros((N, 5)) + 0.01
for h in site["meta"]["heroes"]:
    if h["key"] in ix:
        for r, p in h["roles"].items(): ROLE[ix[h["key"]], int(r) - 1] += p
ROLE /= ROLE.sum(1, keepdims=True)

games = [json.loads(l) for l in open(ROOT / "data/stats/7.42a.jsonl")]
pro = [g for g in games if g["tier"] == "pro"]
# power curve: does this hero's net worth grow faster or slower than its position usually does between 15 and 40 minutes?
grow = collections.defaultdict(list); base = collections.defaultdict(list); items = collections.defaultdict(collections.Counter)
for g in games:
    for p in g["players"]:
        h = p["hero"].replace("npc_dota_hero_", ""); items[h].update(i for i in p.get("final", []) if i)
        if len(p["nw"]) > 40 and p["nw"][15] > 0 and p["nw"][40] > 0 and p.get("pos"):
            v = math.log(p["nw"][40] / p["nw"][15]); grow[h].append((p["pos"], v)); base[p["pos"]].append(v)
bmean = {k: st.mean(v) for k, v in base.items()}
LATE = np.zeros(N)
for h, l in grow.items():
    if h in ix: d = [v - bmean[p] for p, v in l]; LATE[ix[h]] = st.mean(d) * len(d) / (len(d) + 15)   # shrink small samples
LATE = np.clip(LATE / (LATE.std() or 1), -2.5, 2.5)                    # >0 scales late, <0 peaks early
TOP_ITEMS = {h: [i for i, _ in c.most_common(9) if not i.startswith(("ward", "tpscroll", "smoke", "dust"))][:6] for h, c in items.items()}
TEAMFIGHT = {ix[h] for h in "magnataur enigma faceless_void tidehunter earthshaker phoenix warlock dark_seer mars sand_king medusa jakiro winter_wyvern disruptor kunkka centaur primal_beast ravage puck".split() if h in ix}
GANK = {ix[h] for h in "riki bounty_hunter nyx_assassin spirit_breaker pudge slark bloodseeker clinkz storm_spirit void_spirit ember_spirit kez".split() if h in ix}
PUSH = {ix[h] for h in "lycan chen enchantress nature_prophet beastmaster lone_druid broodmother death_prophet leshrac shadow_shaman jakiro tinker visage".split() if h in ix}

def real(gs):
    d = [g["dur"] / 60 for g in gs]
    lead = [abs(sum((p["nw"][20] if len(p["nw"]) > 20 else p["nw"][-1]) * (1 if p["team"] == "radiant" else -1) for p in g["players"])) for g in gs if g["dur"] > 1300]
    rosh = [min(o[0] for o in g["objectives"] if "roshan" in o[1]) / 60 for g in gs if any("roshan" in o[1] for o in g["objectives"])]
    return {"games": len(gs), "dur_med": round(st.median(d), 1), "dur_p10": round(st.quantiles(d, n=10)[0], 1), "dur_p90": round(st.quantiles(d, n=10)[-1], 1),
            "kills": round(st.mean(sum(g["score"]) for g in gs), 1), "radiant_win": round(sum(g["win"] == "radiant" for g in gs) / len(gs), 3),
            "lead20": round(st.median(lead)), "first_rosh": round(st.median(rosh), 1) if rosh else None}
REAL_PRO, REAL_ALL = real(pro), real(games)

# ---------- teams ----------
STYLES = {  # aggression, greed (late), vision, rosh, push, fight, gank, cheese
    "Deathball":       dict(agg=.8, greed=-.9, rosh=.6, push=1, fight=.5, gank=0, cheese=0, blurb="Five-man pushes from minute 12; wants it over by 35."),
    "Late-game greed": dict(agg=-.6, greed=1, rosh=.2, push=-.3, fight=.2, gank=0, cheese=0, blurb="Farms two cores, gives up towers, wins the 50-minute fight."),
    "Smoke hunters":   dict(agg=1, greed=-.2, rosh=.3, push=0, fight=0, gank=1, cheese=0, blurb="Lives in smoke; looks for pickoffs before every objective."),
    "Roshan control":  dict(agg=.2, greed=.2, rosh=1, push=.2, fight=.4, gank=0, cheese=0, blurb="Vision around the pit and an Aegis on every timing."),
    "Split push":      dict(agg=-.3, greed=.5, rosh=0, push=.6, fight=-.6, gank=0, cheese=0, blurb="Avoids fights, pressures three lanes, wins on buildings."),
    "Teamfight":       dict(agg=.4, greed=.3, rosh=.4, push=.1, fight=1, gank=0, cheese=0, blurb="Combo ultimates and one decisive fight at a time."),
    "Lane bullies":    dict(agg=.5, greed=-.5, rosh=.3, push=.4, fight=.1, gank=.3, cheese=0, blurb="Wins every lane and snowballs the first 15 minutes."),
    "Cheese":          dict(agg=.6, greed=0, rosh=.1, push=.3, fight=.2, gank=.4, cheese=1, blurb="Off-meta picks the opponent has never prepared for."),
}
REGIONS = ["WEU", "EEU", "CN", "SEA", "NA", "SA", "MESWA"]
A = "Obsidian Crimson Hollow Ashen Iron Silent Feral Gilded Vermilion Pale Storm Rogue Last Cobalt Neon Grim Wild Lunar Solar Frozen Burning Velvet Ancient Broken Royal Rusty Black Electric Hidden Seventh".split()
B = "Wolves Covenant Ravens Lotus Vanguard Pact Serpents Order Jackals Tide Monarchs Owls Legion Rift Hounds Cartel Phoenix Embers Oath Mantis Titans Saints Vipers Union Spectres Coyotes Ronin Herons Dynasty Lanterns".split()
SYL = "ka ri zu mo ne xa vy lo dra ki sha to mi qu re zen ix ol ra bo yu fe ni gor sa lu dex vin ta mo".split()
def handle(): return (rng.choice(SYL) + rng.choice(SYL) + rng.choice(["", rng.choice(SYL), str(rng.randint(1, 99))])).capitalize()

def hero_fit(style):
    s = STYLES[style]
    f = s["greed"] * LATE * .6 + s["cheese"] * (-np.log(PICK + 1e-3)) * .02 - (1 - s["cheese"]) * np.maximum(0, .03 - PICK) * 20
    for grp, k in ((TEAMFIGHT, "fight"), (GANK, "gank"), (PUSH, "push")):
        f[list(grp)] += s[k] * .9
    return f

# ---------- players and teams ----------
PLAYERS = []
def new_player(pos, tier, style, region, age=None):
    score = np.log(ROLE[:, pos - 1]) + hero_fit(style) + npr.normal(0, .6, N)
    depth = rng.randint(5, 12); pool = [int(i) for i in np.argsort(-score)[:depth]]
    while (nm := handle()) in {p["name"] for p in PLAYERS}: pass
    p = {"id": len(PLAYERS), "name": nm, "pos": pos, "age": age or rng.randint(17, 29), "region": region, "skill": float(tier * .5 + npr.normal(0, .5)),
         "agg": round(rng.random(), 2), "pool": pool, "sig": pool[0], "teams": [], "s": [[0] * 5 for _ in range(2)], "h": collections.Counter(), "hw": collections.Counter()}
    PLAYERS.append(p); return p["id"]

def name_team(used):
    while (nm := f"{rng.choice(A)} {rng.choice(B)}") in used: pass
    used.add(nm); return nm
used = set(); TEAMS = []
def new_team(style, region, tier, roster=None):
    nm = name_team(used); t = {"id": len(TEAMS), "name": nm, "tag": "".join(w[0] for w in nm.split()) + rng.choice("XZKQV"), "region": region, "style": style,
        "org": float(npr.normal(0, .5)), "logo": [rng.randint(0, 4), f"hsl({rng.randint(0, 359)},70%,55%)", f"hsl({rng.randint(0, 359)},40%,18%)", rng.randint(0, 3)],
        "roster": roster or [new_player(pos, tier, style, region) for pos in range(1, 6)], "chem": .2, "rosters": [], "slot": None}
    for pid in t["roster"]:
        if pid is not None: PLAYERS[pid]["teams"].append(t["id"])
    TEAMS.append(t); return t["id"]
for i in range(100):
    new_team(list(STYLES)[i % len(STYLES)] if i < 80 else rng.choice(list(STYLES)), rng.choice(REGIONS), npr.normal(0, 1))
SLOT = list(range(100))   # which team currently holds each league slot
FREE = [new_player(1 + i % 5, npr.normal(-.6, .8), rng.choice(list(STYLES)), rng.choice(REGIONS)) for i in range(60)]

# ---------- draft (7.42 captain's mode order: F = first-pick side, S = second) ----------
ORDER = [("F", 0), ("F", 0), ("S", 0), ("S", 0), ("F", 0), ("S", 0), ("S", 0), ("F", 1), ("S", 1), ("F", 0), ("F", 0), ("S", 0), ("S", 1), ("F", 1),
         ("F", 1), ("S", 1), ("S", 1), ("F", 1), ("F", 0), ("S", 0), ("F", 0), ("S", 0), ("F", 1), ("S", 1)]
def comfort(t):
    c = np.zeros((5, N))
    for k, pid in enumerate(TEAMS[t]["roster"]): p = PLAYERS[pid]; c[k, p["pool"]] = 1; c[k, p["sig"]] = 1.6
    return c
CM = {}; FIT = {}
def refresh(t): CM[t] = comfort(t); FIT[t] = hero_fit(TEAMS[t]["style"])
for t in range(100): refresh(t)

def pick_value(t, mine, opp, open_pos):
    v = (WIN - .5) * 8 + FIT[t] * .35 + np.log(ROLE[:, open_pos].max(1) + 1e-3) * .5
    if mine: v += WITH[:, mine].sum(1) * 6
    if opp: v += VS[:, opp].sum(1) * 6
    return v + CM[t][open_pos].max(0) * 1.1

def run_draft(a, b):
    first = a if rng.random() < .5 else b; side = {"F": first, "S": b if first == a else a}
    taken = np.zeros(N, bool); picks = {a: [], b: []}; pos = {a: [], b: []}; bans = {a: [], b: []}
    for who, is_pick in ORDER:
        t = side[who]; o = b if t == a else a
        if is_pick:
            open_t = [p for p in range(5) if p not in pos[t]]
            v = pick_value(t, picks[t], picks[o], open_t) + npr.gumbel(0, .35, N); v[taken] = -1e9; h = int(np.argmax(v))
            p = max(open_t, key=lambda q: ROLE[h, q] + CM[t][q, h] * .3); picks[t].append(h); pos[t].append(p)
        else:   # ban what the opponent would most like to pick next
            open_o = [p for p in range(5) if p not in pos[o]]
            v = pick_value(o, picks[o], picks[t], open_o) + npr.gumbel(0, .5, N); v[taken] = -1e9; h = int(np.argmax(v)); bans[t].append(h)
        taken[h] = True
    return {t: [h for _, h in sorted(zip(pos[t], picks[t]))] for t in (a, b)}, bans, first

def draft_edge(r, d):
    s = (WIN[r] - .5).sum() - (WIN[d] - .5).sum()
    s += sum(WITH[i, j] for i in r for j in r if i < j) - sum(WITH[i, j] for i in d for j in d if i < j)
    s += sum(VS[i, j] for i in r for j in d)
    return s, LATE[r].mean() - LATE[d].mean()

PW = [.3, .26, .2, .12, .12]
def team_skill(t, lineup):
    T = TEAMS[t]; return sum(PW[k] * (PLAYERS[pid]["skill"] + CM[t][k, lineup[k]] * .15) for k, pid in enumerate(T["roster"])) * .55 + T["org"] * .12 + T["chem"] * .5

# ---------- the game: one step per minute ----------
KW, DW, KP = [1.35, 1.25, 1, .7, .55], [.8, .9, 1, 1.15, 1.2], [.45, .5, .6, .65, .62]
TT = collections.defaultdict(lambda: collections.defaultdict(float)); TPICK = collections.defaultdict(collections.Counter); TBAN = collections.defaultdict(collections.Counter)
DIFFS = []; GAMES = []
def play(ra, da, stage, label=0, keep_events=False):
    lineup, bans, first = run_draft(ra, da); R, D = lineup[ra], lineup[da]
    S = [STYLES[TEAMS[ra]["style"]], STYLES[TEAMS[da]["style"]]]
    edge, curve = draft_edge(R, D); skill = team_skill(ra, R) - team_skill(da, D)
    L = 0.0; kills = [0, 0]; towers = [0, 0]; rax = [0, 0]; rosh = [0, 0]; lead = []; ev = []; next_rosh = rng.gauss(24, 4) - (S[0]["rosh"] + S[1]["rosh"]) * 1.2; aegis = [0, 0]; fb = None; first_rosh = 0
    for m in range(1, 95):
        # drift: skill, draft, side, and the power curve (early heroes win the first half hour, late heroes the second)
        late = max(-.4, math.tanh((m - 31) / 8))
        drift = 60 * skill + 380 * edge + 18 + 120 * curve * late + 150 * (S[0]["greed"] - S[1]["greed"]) * max(0, late) - 25 * (S[0]["greed"] - S[1]["greed"]) * (m < 20) + 18 * (S[0]["agg"] - S[1]["agg"]) * (1 if m < 25 else -.5) + 35 * (S[0]["push"] - S[1]["push"]) * (1 if 15 < m < 45 else 0)
        drift *= 1 + m / 40
        rate = 1.0 + .35 * (S[0]["agg"] + S[1]["agg"]) / 2 + .25 * (S[0]["gank"] + S[1]["gank"]) / 2 + (.3 if m > 30 else 0)
        for _ in range(npr.poisson(rate * (.6 if m < 6 else 1))):   # a kill goes to the team ahead a bit more often
            w = 0 if rng.random() < 1 / (1 + math.exp(-(L / 9000 + drift / 900))) else 1; kills[w] += 1; L += (1 if w == 0 else -1) * (120 + 10 * m)
            if fb is None: fb = (m, w); keep_events and ev.append([m, "first blood", w])
        L += drift + npr.normal(0, 150 + 10 * m)
        if m >= 4 and rng.random() < .07 + abs(L) / 90000 + (S[0]["push"] + S[1]["push"]) * .015:   # a tower falls, usually to the side that is ahead
            w = 0 if rng.random() < 1 / (1 + math.exp(-L / 4000)) else 1
            if towers[w] < 9: towers[w] += 1; L += (1 if w == 0 else -1) * 500; keep_events and ev.append([m, f"tier {min(3, 1 + towers[w] // 3)} tower", w])
            elif rax[w] < 6 and m > 22: rax[w] += 1; L += (1 if w == 0 else -1) * 1200; keep_events and ev.append([m, "barracks", w])
        if m >= next_rosh:   # Roshan: the team ahead, or the one built for it, takes him
            w = 0 if rng.random() < 1 / (1 + math.exp(-(L / 6000 + (S[0]["rosh"] - S[1]["rosh"]) * .6))) else 1
            rosh[w] += 1; aegis[w] = m + 5; first_rosh = first_rosh or m; L += (1 if w == 0 else -1) * 1500; next_rosh = m + rng.uniform(8, 11); keep_events and ev.append([m, "Roshan", w])
        if m % 5 == 0: lead.append(round(L / 100))
        # the game ends when the leader breaks high ground; a big late fight can also end it outright, or throw it
        if m > 22:
            ahead = 0 if L > 0 else 1
            p_end = 1 / (1 + math.exp(-(abs(L) - (9500 + 260 * max(0, 45 - m))) / 3000)) * (.3 if rax[ahead] else .1) + max(0, m - 50) * .005
            if rng.random() < p_end:
                throw = .06 + .004 * max(0, m - 35) + (.05 if aegis[1 - ahead] > m else 0)
                win = 1 - ahead if rng.random() < throw else ahead
                if win != ahead: keep_events and ev.append([m, "throw: the fight turns", win])
                dur = m * 60 + rng.randint(0, 59); break
    else: win = 0 if L > 0 else 1; dur = 94 * 60
    # who did what: kills, deaths and assists shared out by role, aggression and comfort on the hero
    half = 0 if stage == 0 else 1
    for side, (t, lu, kf, ka) in enumerate(((ra, R, kills[0], kills[1]), (da, D, kills[1], kills[0]))):
        won = win == side; ro = TEAMS[t]["roster"]
        kw = np.array([KW[k] * (.7 + PLAYERS[pid]["agg"]) * (1 + .3 * CM[t][k, lu[k]]) for k, pid in enumerate(ro)]); dw = np.array([DW[k] * (.7 + PLAYERS[pid]["agg"]) for k, pid in enumerate(ro)])
        ks, ds = npr.multinomial(kf, kw / kw.sum()), npr.multinomial(ka, dw / dw.sum())
        for k, pid in enumerate(ro):
            p = PLAYERS[pid]; s = p["s"][half]; s[0] += 1; s[1] += won; s[2] += ks[k]; s[3] += ds[k]; s[4] += npr.binomial(max(0, kf - ks[k]), KP[k]); p["h"][lu[k]] += 1; p["hw"][lu[k]] += won
        T = TT[t]; T["g"] += 1; T["w"] += won; T["dur"] += dur; T["first_g"] += first == t; T["first_w"] += won and first == t; T["side_g" + str(side)] += 1; T["side_w" + str(side)] += won
        T["early_g"] += dur < 2100; T["early_w"] += won and dur < 2100; T["late_g"] += dur > 2700; T["late_w"] += won and dur > 2700
        mine = [v if side == 0 else -v for v in lead]; T["comeback"] += won and min(mine + [0]) <= -50; T["throw"] += (not won) and max(mine + [0]) >= 100
        if first_rosh: T["rosh_n"] += 1; T["rosh_m"] += first_rosh
        TPICK[t].update(lu); TBAN[t].update(bans[t])
        TEAMS[t]["chem"] = min(.3, TEAMS[t]["chem"] + .002)
    DIFFS.append((skill, win))
    g = [ra, da, win, dur, kills[0], kills[1], R, D, bans[ra] + bans[da], lead, rosh + [first_rosh], towers, rax, int(first == ra), stage, label]
    if keep_events: ev.append([dur // 60, "Ancient", win]); g.append(ev)
    GAMES.append(g); return g

def series(a, b, bo, stage, label):
    need = bo // 2 + 1; w = [0, 0]; gs = []; k = 0
    while (max(w) < need) if bo > 2 else k < bo:
        ra, da = (a, b) if k % 2 == 0 else (b, a); g = play(ra, da, stage, label, keep_events=stage >= 2); gs.append(len(GAMES) - 1)
        w[0 if (ra if g[2] == 0 else da) == a else 1] += 1; k += 1
    SERIES.append({"stage": stage, "round": label, "a": a, "b": b, "score": w, "bo": bo, "games": gs})
    return (a, b) if w[0] >= w[1] else (b, a)
SERIES = []; NEWS = []

# ---------- the league: two splits of a single round robin each, sides swapped, with a transfer window between them ----------
RR = [[0] * 100 for _ in range(2)]   # wins per slot per split
def split(n):
    for i in range(100):
        for j in range(i + 1, 100):
            a, b = (SLOT[i], SLOT[j]) if n == 0 else (SLOT[j], SLOT[i]); g = play(a, b, n)
            RR[n][i if (a if g[2] == 0 else b) == SLOT[i] else j] += 1
    for t in SLOT: TEAMS[t]["rosters"].append(list(TEAMS[t]["roster"]))
split(0)
rank1 = sorted(range(100), key=lambda s: -RR[0][s])
NEWS.append(["Split 1", f"{TEAMS[SLOT[rank1[0]]]['name']} top Split 1 at {RR[0][rank1[0]]}–{99 - RR[0][rank1[0]]}; {TEAMS[SLOT[rank1[-1]]]['name']} finish last at {RR[0][rank1[-1]]}–{99 - RR[0][rank1[-1]]}."])

# ---------- transfer window ----------
MOVES = []
def perf(pid):   # how well a player did in Split 1: winning plus kills and assists for deaths
    s = PLAYERS[pid]["s"][0]; return (s[1] / max(1, s[0])) * 2 + (s[2] + s[4]) / max(1, s[3]) / 6 + PLAYERS[pid]["skill"] * .3
def sign(t, pos, why):
    cands = [f for f in FREE if PLAYERS[f]["pos"] == pos] or FREE
    f = max(cands, key=lambda f: PLAYERS[f]["skill"] + (.15 if PLAYERS[f]["region"] == TEAMS[t]["region"] else 0) + npr.normal(0, .15)); FREE.remove(f)
    TEAMS[t]["roster"][pos - 1] = f; PLAYERS[f]["teams"].append(t); MOVES.append(["sign", f, None, t, why])
def release(t, k, why):
    pid = TEAMS[t]["roster"][k]; FREE.append(pid); MOVES.append(["release", pid, t, None, why]); TEAMS[t]["chem"] -= .12; return pid
for p in PLAYERS:   # a split of pro play: young players improve, veterans start to slip
    p["skill"] += (.12 if p["age"] < 21 else -.06 if p["age"] > 26 else .02) + npr.normal(0, .1)
# 1. three orgs at the bottom leave the league; new orgs buy their slots and their points
for s in rank1[-3:]:
    old = SLOT[s]; NEWS.append(["Transfer window", f"{TEAMS[old]['name']} disband after a {RR[0][s]}–{99 - RR[0][s]} split; their slot is sold."])
    for k in range(5): release(old, k, "team disbanded")
    nt = new_team(rng.choice(list(STYLES)), rng.choice(REGIONS), 0, roster=[None] * 5); TEAMS[nt]["roster"] = [None] * 5; TEAMS[nt]["chem"] = -.1; TEAMS[nt]["slot"] = s; TEAMS[old]["slot"] = s
    for pos in range(1, 6):
        if rng.random() < .4: pid = new_player(pos, -.2, TEAMS[nt]["style"], TEAMS[nt]["region"], age=rng.randint(16, 18)); TEAMS[nt]["roster"][pos - 1] = pid; PLAYERS[pid]["teams"].append(nt); MOVES.append(["debut", pid, None, nt, "academy call-up"])
        else: sign(nt, pos, "new team")
    SLOT[s] = nt; MOVES.append(["new team", None, old, nt, f"bought the slot of {TEAMS[old]['name']}"]); NEWS.append(["Transfer window", f"{TEAMS[nt]['name']} join the league in that slot, a {TEAMS[nt]['style'].lower()} team from {TEAMS[nt]['region']}."])
# 2. contenders buy upgrades from mid-table teams
for s in rank1[:10]:
    t = SLOT[s]; k = min(range(5), key=lambda k: PLAYERS[TEAMS[t]["roster"][k]]["skill"]); mine = TEAMS[t]["roster"][k]
    sellers = [SLOT[x] for x in rank1[25:75]]; best = max(sellers, key=lambda u: PLAYERS[TEAMS[u]["roster"][k]]["skill"])
    star = TEAMS[best]["roster"][k]
    if PLAYERS[star]["skill"] > PLAYERS[mine]["skill"] + .3:
        release(t, k, f"replaced by {PLAYERS[star]['name']}"); TEAMS[best]["roster"][k] = None; TEAMS[t]["roster"][k] = star; PLAYERS[star]["teams"].append(t); TEAMS[best]["chem"] -= .12
        MOVES.append(["transfer", star, best, t, "bought out"]); NEWS.append(["Transfer window", f"{TEAMS[t]['name']} buy {PLAYERS[star]['name']} ({['carry', 'mid', 'offlane', 'soft support', 'hard support'][k]}) from {TEAMS[best]['name']}."])
        sign(best, k + 1, f"replacing {PLAYERS[star]['name']}")
# 3. struggling teams cut their weakest performer
for s in rank1[55:97]:
    t = SLOT[s]; k = min(range(5), key=lambda k: perf(TEAMS[t]["roster"][k]))
    if rng.random() < .55: pid = release(t, k, "benched after Split 1"); sign(t, k + 1, f"replacing {PLAYERS[pid]['name']}")
# 4. a few straight swaps between mid-table teams
mid = [SLOT[x] for x in rank1[20:70]]; rng.shuffle(mid)
for a, b in list(zip(mid[::2], mid[1::2]))[:5]:
    k = rng.randrange(5); pa, pb = TEAMS[a]["roster"][k], TEAMS[b]["roster"][k]
    TEAMS[a]["roster"][k], TEAMS[b]["roster"][k] = pb, pa; PLAYERS[pa]["teams"].append(b); PLAYERS[pb]["teams"].append(a); TEAMS[a]["chem"] -= .1; TEAMS[b]["chem"] -= .1
    MOVES.append(["trade", pa, a, b, f"for {PLAYERS[pb]['name']}"]); MOVES.append(["trade", pb, b, a, f"for {PLAYERS[pa]['name']}"])
# 5. veterans who fell off retire
for pid in sorted(FREE, key=lambda f: -PLAYERS[f]["age"])[:3]:
    if PLAYERS[pid]["age"] >= 26: FREE.remove(pid); MOVES.append(["retire", pid, None, None, f"retires at {PLAYERS[pid]['age']}"])
for t in SLOT: refresh(t)
NEWS.append(["Transfer window", f"{sum(m[0] in ('transfer', 'sign', 'trade', 'debut') for m in MOVES)} signings and {sum(m[0] == 'release' for m in MOVES)} releases before Split 2."])

split(1)
season = sorted(range(100), key=lambda s: (-(RR[0][s] + RR[1][s]), -RR[1][s]))
r2 = max((s for s in range(100) if TEAMS[SLOT[s]]["slot"] is None), key=lambda s: RR[1][s] - RR[0][s])
NEWS.append(["Split 2", f"{TEAMS[SLOT[season[0]]]['name']} finish the season first at {RR[0][season[0]] + RR[1][season[0]]}–{198 - RR[0][season[0]] - RR[1][season[0]]}."])
NEWS.append(["Split 2", f"Most improved: {TEAMS[SLOT[r2]]['name']}, from {RR[0][r2]} wins in Split 1 to {RR[1][r2]} in Split 2."])

# ---------- TI: 12 direct invites, a last chance qualifier for 13th–28th, then groups and the main event ----------
invited = [SLOT[s] for s in season[:12]]; lcq = [SLOT[s] for s in season[12:28]]
r1 = [series(lcq[i], lcq[15 - i], 3, 2, "LCQ Round 1")[0] for i in range(8)]
qualified = [series(r1[i], r1[7 - i], 3, 2, "LCQ Round 2")[0] for i in range(4)]
NEWS.append(["Qualifiers", "Through the last chance qualifier: " + ", ".join(TEAMS[t]["name"] for t in qualified) + "."])
field = invited + qualified; groups = [field[0::4] + field[3::4], field[1::4] + field[2::4]]   # snake seeding
GROUPS = []
for gi, grp in enumerate(groups):
    pts = collections.Counter()
    for i in range(8):
        for j in range(i + 1, 8):
            series(grp[i], grp[j], 2, 3, f"Group {'AB'[gi]}"); s = SERIES[-1]; pts[grp[i]] += s["score"][0]; pts[grp[j]] += s["score"][1]
    order = sorted(grp, key=lambda t: (-pts[t], field.index(t))); GROUPS.append([[t, pts[t]] for t in order])
A_, B_ = [g[0] for g in GROUPS[0]], [g[0] for g in GROUPS[1]]
place = {}
ubq = [series(A_[0], B_[3], 3, 4, "Upper QF"), series(B_[1], A_[2], 3, 4, "Upper QF"), series(B_[0], A_[3], 3, 4, "Upper QF"), series(A_[1], B_[2], 3, 4, "Upper QF")]
lb1 = [series(A_[4], B_[7], 1, 4, "Lower R1"), series(B_[5], A_[6], 1, 4, "Lower R1"), series(B_[4], A_[7], 1, 4, "Lower R1"), series(A_[5], B_[6], 1, 4, "Lower R1")]
for _, l in lb1: place[l] = "13–16"
lb2 = [series(lb1[i][0], ubq[3 - i][1], 3, 4, "Lower R2") for i in range(4)]
for _, l in lb2: place[l] = "9–12"
ubs = [series(ubq[0][0], ubq[1][0], 3, 4, "Upper SF"), series(ubq[2][0], ubq[3][0], 3, 4, "Upper SF")]
lb3 = [series(lb2[0][0], lb2[1][0], 3, 4, "Lower R3"), series(lb2[2][0], lb2[3][0], 3, 4, "Lower R3")]
for _, l in lb3: place[l] = "7–8"
lbq = [series(lb3[0][0], ubs[1][1], 3, 4, "Lower QF"), series(lb3[1][0], ubs[0][1], 3, 4, "Lower QF")]
for _, l in lbq: place[l] = "5–6"
uf = series(ubs[0][0], ubs[1][0], 3, 4, "Upper Final"); lsf = series(lbq[0][0], lbq[1][0], 3, 4, "Lower SF"); place[lsf[1]] = "4"
lf = series(lsf[0], uf[1], 3, 4, "Lower Final"); place[lf[1]] = "3"
champ, runner = series(uf[0], lf[0], 5, 4, "Grand Final"); place[champ] = "1"; place[runner] = "2"
PRIZE = {"1": 45, "2": 13, "3": 9, "4": 6.5, "5–6": 4.5, "7–8": 3, "9–12": 2, "13–16": .875}
gf = SERIES[-1]; NEWS.append(["The International", f"{TEAMS[champ]['name']} win TI, {max(gf['score'])}–{min(gf['score'])} over {TEAMS[runner]['name']}" + (" after coming through the lower bracket." if champ == lf[0] else " without dropping to the lower bracket.")])
for t in qualified:
    if place[t] in ("1", "2", "3", "4", "5–6"): NEWS.append(["The International", f"Qualifier run: {TEAMS[t]['name']} reach {place[t]} place from the last chance qualifier."])

# ---------- season records ----------
d = np.array(DIFFS); k = 1.0
for _ in range(30):   # fit P(radiant win) = 1 / (1 + exp(-k * skill gap)) so upsets can be stated as a chance
    p = 1 / (1 + np.exp(-k * d[:, 0])); y = 1 - d[:, 1]; k += ((y - p) * d[:, 0]).sum() / max(1e-9, (p * (1 - p) * d[:, 0] ** 2).sum())
def chance(i):
    g = GAMES[i]; p = 1 / (1 + math.exp(-k * DIFFS[i][0])); return p if g[2] == 0 else 1 - p
up = sorted(range(len(GAMES)), key=chance)[:5]
comeback = sorted(range(len(GAMES)), key=lambda i: min([v if GAMES[i][2] == 0 else -v for v in GAMES[i][9]] + [0]))[:5]
RECORDS = {"upsets": [[i, round(chance(i), 3)] for i in up], "comebacks": [[i, -min([v if GAMES[i][2] == 0 else -v for v in GAMES[i][9]] + [0]) * 100] for i in comeback],
           "longest": sorted(range(len(GAMES)), key=lambda i: -GAMES[i][3])[:3], "fastest": sorted(range(len(GAMES)), key=lambda i: GAMES[i][3])[:3],
           "bloodiest": sorted(range(len(GAMES)), key=lambda i: -(GAMES[i][4] + GAMES[i][5]))[:3]}
streak = {}
for s in range(100):
    best = cur = 0
    for g in GAMES:
        if g[14] > 1: break
        t = SLOT[s]
        if t in (g[0], g[1]): cur = cur + 1 if (g[0] if g[2] == 0 else g[1]) == t else 0; best = max(best, cur)
    streak[SLOT[s]] = best
top = max(streak, key=streak.get); NEWS.insert(1, ["Split 1", f"Longest win streak of the league: {TEAMS[top]['name']}, {streak[top]} in a row."])

def pl(p):
    a = [sum(x) for x in zip(*p["s"])]; g = max(1, a[0])
    best = max((h for h in p["h"] if p["h"][h] >= 8), key=lambda h: p["hw"][h] / p["h"][h], default=None)
    return {"id": p["id"], "name": p["name"], "pos": p["pos"], "age": p["age"], "region": p["region"], "skill": round(p["skill"], 2), "agg": p["agg"], "games": a[0], "win": round(a[1] / g, 3),
            "k": round(a[2] / g, 1), "d": round(a[3] / g, 1), "a": round(a[4] / g, 1), "kda": round((a[2] + a[4]) / max(1, a[3]), 2), "sig": H[p["sig"]], "pool": len(p["h"]),
            "top": [[H[h], c, round(p["hw"][h] / c, 2)] for h, c in p["h"].most_common(4)], "best": [H[best], p["h"][best], round(p["hw"][best] / p["h"][best], 2)] if best is not None else None,
            "teams": p["teams"], "splits": p["s"]}
PL = [pl(p) for p in PLAYERS]
elig = [p for p in PL if p["games"] >= 120]
z = lambda v, l: (v - st.mean(l)) / (st.pstdev(l) or 1)
wins_, kdas = [p["win"] for p in elig], [p["kda"] for p in elig]
mvp = max(elig, key=lambda p: .6 * z(p["win"], wins_) + .4 * z(p["kda"], kdas))
ti_games = [g for g in GAMES if g[14] == 4]
AWARDS = [["Season MVP", mvp["id"], f"{mvp['win'] * 100:.0f}% wins, {mvp['kda']} KDA"],
          ["Most kills per game", (x := max(elig, key=lambda p: p["k"]))["id"], f"{x['k']} a game"],
          ["Best KDA", (x := max(elig, key=lambda p: p["kda"]))["id"], f"{x['kda']}"],
          ["Deepest hero pool", (x := max(elig, key=lambda p: p["pool"]))["id"], f"{x['pool']} heroes"],
          ["Rookie of the season", (x := max([p for p in elig if p["age"] <= 18] or elig, key=lambda p: p["win"] * 2 + p["kda"] / 6))["id"], f"age {x['age']}, {x['win'] * 100:.0f}% wins"]]

def tend(t):
    T = TT[t]; g = max(1, T["g"]); r = lambda a, b: round(T[a] / T[b], 3) if T[b] else None
    return {"games": int(T["g"]), "win": r("w", "g"), "min": round(T["dur"] / g / 60, 1), "first_pick_win": r("first_w", "first_g"), "radiant_win": r("side_w0", "side_g0"), "dire_win": r("side_w1", "side_g1"),
            "early_win": r("early_w", "early_g"), "late_win": r("late_w", "late_g"), "comebacks": int(T["comeback"]), "throws": int(T["throw"]), "first_rosh": round(T["rosh_m"] / T["rosh_n"], 1) if T["rosh_n"] else None,
            "picks": [[H[h], c] for h, c in TPICK[t].most_common(5)], "bans": [[H[h], c] for h, c in TBAN[t].most_common(5)]}
slot_of = {t: s for s in range(100) for t in [SLOT[s]]}
teams = []
for t in TEAMS:
    s = t["slot"] if t["slot"] is not None else slot_of.get(t["id"])
    teams.append({k: t[k] for k in ("id", "name", "tag", "region", "style", "logo")} | {"roster": t["roster"], "rosters": t["rosters"], "slot": s,
                  "split": [RR[0][s], RR[1][s]] if s is not None else None, "active": t["id"] in SLOT, "rank": season.index(s) + 1 if t["id"] in SLOT else None,
                  "ti": "Invited" if t["id"] in invited else "Qualifier" if t["id"] in qualified else "LCQ" if t["id"] in lcq else None, "place": place.get(t["id"]), "tend": tend(t["id"])})

def sim_stats(gs):
    d = [g[3] / 60 for g in gs]; l20 = [abs(g[9][3]) * 100 for g in gs if len(g[9]) > 3]
    return {"games": len(gs), "dur_med": round(st.median(d), 1), "dur_p10": round(st.quantiles(d, n=10)[0], 1), "dur_p90": round(st.quantiles(d, n=10)[-1], 1),
            "kills": round(st.mean(g[4] + g[5] for g in gs), 1), "radiant_win": round(sum(g[2] == 0 for g in gs) / len(gs), 3),
            "lead20": round(st.median(l20)), "first_rosh": round(st.median(g[10][2] for g in gs if g[10][2]), 1)}
style = collections.defaultdict(lambda: [0, 0, 0, 0]); hero = np.zeros((N, 3))
for g in GAMES:
    for side, t in enumerate(g[:2]):
        s = style[TEAMS[t]["style"]]; s[0] += g[2] == side; s[1] += 1; s[2] += g[3]; s[3] += g[4] + g[5]
        for h in g[6 + side]: hero[h, 0] += 1; hero[h, 1] += g[2] == side
    for h in g[8]: hero[h, 2] += 1
league = {"seed": SEED, "patch": "7.42a", "heroes": H, "names": {h: name.get(h, h) for h in H}, "items": {h: TOP_ITEMS.get(h, []) for h in H}, "teams": teams, "players": PL, "moves": MOVES, "news": NEWS,
          "series": SERIES, "groups": GROUPS, "champion": champ, "runner_up": runner, "prize": PRIZE, "pool": 2500000, "awards": AWARDS, "records": RECORDS,
          "styles": {k: {"blurb": v["blurb"], "win": round(s[0] / s[1], 3), "min": round(s[2] / 60 / s[1], 1), "kills": round(s[3] / s[1], 1)} for k, v in STYLES.items() for s in [style[k]]},
          "hero_meta": sorted([[H[i], int(hero[i, 0]), round(hero[i, 1] / hero[i, 0], 3) if hero[i, 0] else 0, int(hero[i, 2]), round(float(LATE[i]), 2)] for i in range(N)], key=lambda r: -(r[1] + r[3])),
          "calibration": {"sim": sim_stats([g for g in GAMES if g[14] < 2]), "real_pro": REAL_PRO, "real_all": REAL_ALL}}
OUT.mkdir(parents=True, exist_ok=True)
J = lambda o: int(o) if isinstance(o, np.integer) else float(o)
json.dump(league, open(OUT / "league.json", "w"), separators=(",", ":"), default=J)
json.dump(GAMES, open(OUT / "games.json", "w"), separators=(",", ":"), default=J)
print("champion", TEAMS[champ]["name"], "| moves", len(MOVES), "| games", len(GAMES))
print(json.dumps(league["calibration"]["sim"])); print(*[n[1] for n in NEWS], sep="\n")
print("sizes", (OUT / "league.json").stat().st_size // 1024, "KB", (OUT / "games.json").stat().st_size // 1024, "KB")
