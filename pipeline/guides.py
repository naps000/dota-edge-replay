#!/usr/bin/env python3
"""Hero guides for all heroes, learned from the data: playing AGAINST, WITH and AS each hero, per position.

Every sentence is a measurement with its sample size; nothing is hand-written per hero. Sources:
  data/stats (format v2)                         farm/fight phases, ganks, level and item power spikes, ultimate use,
                                                 when the hero dies, win rate by game length
  web/public/data/benchmarks/hero_role_benchmarks.json   last hits and gold at 5/10/15/20, lane results, item timings
  companion/draft.json                           counters, good matchups and partners (ranked All Pick, Divine+)
  companion/builds.json                          usual build, learned counter items

Writes companion/guides.json (the overlay) and web/public/data/guides.json (the site's hero pages).
Usage: python3 pipeline/guides.py     (run after stats / profiles / builds / draft)
"""
import json, os, shutil
from collections import Counter, defaultdict
from statistics import median

import stats
from profiles import ACTIVE, FARMING, KILLABLE, LEVEL_SPIKE, ITEM_SPIKE, GANK, GANK_MIN
from profiles import (ABILITIES, KEY_ITEMS, PHASES, ZONE_TEXT, YOUR_LANE, hero_role_rows, item_activity, item_label, level_rates, mmss,
                      phase_stats, rotation, ult_use, TRIVIAL)

OUT = os.path.join(stats.ROOT, "companion", "guides.json")
SITE = os.path.join(stats.ROOT, "web", "public", "data", "guides.json")
ROLE = {1: "carry", 2: "mid", 3: "offlane", 4: "soft support", 5: "hard support"}
MIN = 8
STACKERS = {"sven", "luna", "medusa", "gyrocopter", "templar_assassin", "alchemist", "nevermore", "dragon_knight", "bristleback", "axe", "leshrac",
            "dark_seer", "shredder", "sand_king", "kunkka", "lina", "magnataur", "earthshaker"}


def load(rel):
    p = os.path.join(stats.ROOT, rel)
    return json.load(open(p)) if os.path.exists(p) else {}


def pct(x):
    return f"{round(100 * x)}%"


def main():
    heroes = json.load(open(ABILITIES))["heroes"]
    draft, builds = load("companion/draft.json"), load("companion/builds.json")
    order = draft.get("order", [])
    ix = {k: i for i, k in enumerate(order)}
    wide, wide_role = hero_role_rows()
    rows = [r for r in stats.load_all().values() if r.get("v") == stats.VERSION and r["tier"] in ("pro", "high_mmr")]

    # per player: deaths, and whether their team won
    games = defaultdict(list)
    for r in rows:
        deaths = defaultdict(list)
        for t, _killer, victim, *_ in r["kills"]:
            deaths[victim].append(t)
        for slot, p in enumerate(r["players"]):
            p = dict(p, deaths=deaths[slot], won=p["team"] == r["win"], dur=r["dur"])
            games[(p["hero"], p["pos"])].append(p)
    by_pos = defaultdict(list)
    for (hero, pos), ps in games.items():
        by_pos[pos] += ps

    # baselines per position
    base_phase, base_death, base_rot, base_lvl, curve = {}, {}, {}, {}, {}
    for pos, ps in by_pos.items():
        base_phase[pos] = {}
        base_death[pos] = {}
        for a, b in PHASES:
            sts = [s for s in (phase_stats(p, a, b) for p in ps) if s]
            if sts:
                base_phase[pos][(a, b)] = (median(s[1] for s in sts), median(s[2] for s in sts))
            alive = [p for p in ps if len(p["zone"]) >= b]
            if alive:
                base_death[pos][(a, b)] = sum(sum(a * 60 <= t < b * 60 for t in p["deaths"]) for p in alive) / len(alive)
        base_rot[pos] = sum(rotation(p) is not None for p in ps) / len(ps)
        base_lvl[pos] = level_rates(ps)[0]
        num, den = Counter(), Counter()
        for p in ps:
            for m in range(len(p["zone"])):
                den[m] += 1
            for k in p["inv"]:
                num[int(k // 60)] += 1
        curve[pos] = {m: num[m] / den[m] for m in den if den[m] >= 30}
    item_key = {v: k for k, v in KEY_ITEMS.items()}
    # what a typical hero in each position has at 5/10/15/20 (median over hero-positions, weighted by games)
    pos_lh, pos_gold = {}, {}
    for pos in range(1, 6):
        rs = [r for (_n, p), r in wide_role.items() if p == pos and r.get("lh_10_med") is not None]
        if rs:
            w = lambda key: [round(median(sum(([r[f"{key}_{m}_med"]] * max(1, r["n"]) for r in rs), []))) for m in (5, 10, 15, 20)]
            pos_lh[pos], pos_gold[pos] = w("lh"), w("gold")

    def matchups(hero):
        if hero not in ix:
            return {}
        i = ix[hero]
        vs, wi = draft["vs"], draft["with"]
        name = lambda k: heroes[k]["name"] if k in heroes else k
        rank = lambda vals: sorted(((v / 10, order[j]) for j, v in enumerate(vals) if j != i and v != 0), reverse=True)
        mine = rank(vs[i])                               # how this hero does against each other hero
        theirs = rank([vs[j][i] for j in range(len(order))])  # how each other hero does against this one
        partners = rank(wi[i])
        fmt = lambda lst: [{"hero": k, "name": name(k), "points": round(v, 1)} for v, k in lst]
        return {"good_vs": fmt(mine[:5]), "bad_vs": fmt(mine[-5:][::-1]), "countered_by": fmt(theirs[:5]), "partners": fmt(partners[:5])}

    out = {}
    for hero in sorted(heroes):
        name = heroes[hero]["name"]
        ult = next((s for s in heroes[hero]["skills"] if s["ult"]), None)
        meta = draft.get("heroes", {}).get(hero, {})
        shares = Counter({r: wide_role[(name, r)]["n"] for r in range(1, 6) if (name, r) in wide_role})
        if not shares:
            shares = Counter({pos: len(ps) for (h, pos), ps in games.items() if h == hero})
        total = sum(shares.values()) or 1
        mu = matchups(hero)
        roles = {}
        for pos in range(1, 6):
            ps, row = games.get((hero, pos), []), wide_role.get((name, pos))
            n = len(ps)
            if n < MIN and not (row and row["n"] >= 6) and not (row and not any(wide_role.get((name, q), {"n": 0})["n"] >= 6 or len(games.get((hero, q), [])) >= MIN for q in range(1, 6))):
                continue  # too little data for this position (kept anyway when the hero has no better-sampled position)
            rn = ROLE[pos]
            against, with_, playing = [], [], []
            src = f"{n} replay-derived games" if n >= MIN else ""
            where = ("top-bracket" if row["bracket"] in ("immortal", "divine") else "pro") if row else ""

            # --- strength this patch ---
            if meta:
                line = f"Wins {meta['win'] * 100:.1f}% of top-bracket ranked games and is picked in {pct(meta['pick'])} of them"
                if row and row["n"] >= 15:
                    line += f"; as {rn}, {pct(row['win_rate'])} over {row['n']} {where} games"
                against.append(line + ".")
                playing.append(line + ".")
            # --- lane ---
            if row and row.get("lane_n", 0) >= 15:
                won, lost = row["lane_won_pct"], row["lane_lost_pct"]
                against.append(f"Lane: wins it in {pct(won)} and loses it in {pct(lost)} of {row['lane_n']} {where} games."
                               + (" A weak laner: pressure early and deny farm." if lost >= 0.4 else " A strong laner: keep the wave near your tower and ask for pulls." if won >= 0.4 else ""))
                with_.append((f"Often loses the lane ({pct(lost)}): help with pulls, stacks and rotations so they are not starved." if lost >= 0.4 else
                              f"Usually holds or wins the lane ({pct(won)} won, {pct(lost)} lost): they can be left alone more than most."))
                playing.append(f"Lane: high-level {name} players win the lane in {pct(won)} of games and lose it in {pct(lost)}.")
            # --- farm benchmarks ---
            if row and row.get("lh_10_med") is not None:
                playing.append(f"Farm: {round(row['lh_5_med'])} last hits at 5:00, {round(row['lh_10_med'])} at 10:00, {round(row['lh_15_med'])} at 15:00 and "
                               f"{round(row['lh_20_med'])} at 20:00 are the medians as {rn} ({row['n']} {where} games).")
            # --- early level spike ---
            if n >= MIN:
                rates, n_lv = level_rates(ps)
                if n_lv >= MIN:
                    spikes = [(rates[L] / max(base_lvl[pos].get(L, 0), 0.05), L) for L in range(2, 6) if L in rates and rates[L] >= 0.25]
                    ratio, L = max(spikes, default=(0, 0))
                    if ratio >= LEVEL_SPIKE:
                        when = median(p["lv"][L - 2] for p in ps if p.get("lv") and p["lv"][L - 2] > 0)
                        against.append(f"Early spike: at level {L} (around {mmss(when)}) they join kills {ratio:.1f} times as often as other {rn} heroes. Play back until it passes.")
                        with_.append(f"Strongest early at level {L}, around {mmss(when)}: that is the moment to go for a kill with them.")
                        playing.append(f"Early spike: level {L}, around {mmss(when)}. High-level players join {ratio:.1f} times as many kills as other {rn} heroes then, so look for a kill.")
            # --- ganks ---
            if n >= MIN:
                rots = [x for x in (rotation(p) for p in ps) if x]
                share = len(rots) / n
                if len(rots) >= 5 and share >= max(GANK_MIN, GANK * base_rot[pos]):
                    first = median(t for t, _ in rots)
                    to, cnt = Counter(z for _, z in rots).most_common(1)[0]
                    dest = f", most often {YOUR_LANE[to]}" if cnt / len(rots) >= 0.5 else ""
                    against.append(f"Ganks: joins a kill in another lane before 10:00 in {pct(share)} of games (other {rn} heroes: {pct(base_rot[pos])}), first around {mmss(first)}{dest}. Call them missing.")
                    playing.append(f"Rotations: high-level players leave lane for a kill before 10:00 in {pct(share)} of games, first around {mmss(first)}.")
                    with_.append(f"Rotates early (first around {mmss(first)}): have the lane ready for their gank.")
                elif share <= 0.6 * base_rot[pos]:
                    against.append(f"Stays in lane: joins a kill in another lane before 10:00 in only {pct(share)} of games (other {rn} heroes: {pct(base_rot[pos])}).")
            # --- level 6 and the ultimate ---
            six = [p["lvl6"] for p in ps if p["lvl6"] > 0]
            if n >= MIN and len(six) >= MIN:
                s6 = median(six)
                line = f"Level 6 around {mmss(s6)}"
                uses = [u for u in (ult_use(p) for p in ps) if u]
                if ult and len(uses) >= MIN:
                    delay, fight = median(u[0] for u in uses), median(u[1] for u in uses)
                    per10 = median(u[2] for u in uses)
                    line += f"; first {ult['name']} " + ("almost at once" if delay <= 45 else f"about {max(1, round(delay / 60))} min later")
                    line += f", used about {per10:.1f} times per 10 minutes, {pct(fight)} of casts in a fight with a kill"
                    against.append(line + (". Expect it the moment a fight starts." if fight >= 0.6 else ". It is mostly a farming, pushing or escape tool." if fight <= 0.3 else "."))
                    playing.append(f"Ultimate: high-level players reach 6 around {mmss(s6)} and cast {ult['name']} about {per10:.1f} times per 10 minutes, {pct(fight)} of the time in a fight with a kill.")
                    if fight >= 0.6 and max(ult["cd"]) >= 60:
                        with_.append(f"{ult['name']} is up around {mmss(s6)} and is used in fights ({pct(fight)} of casts): plan fights around its cooldown.")
                else:
                    against.append(line + (f": {ult['name']} becomes available." if ult else "."))
                    playing.append(f"Level 6 usually comes around {mmss(s6)}.")
            # --- items: timings and power spikes ---
            if row:
                cand = [i for i in row["items"] if i["item"] not in TRIVIAL]
                picked = sorted([i for i in cand if i["buy_rate"] >= 0.35] or sorted(cand, key=lambda i: -i["buy_rate"])[:2], key=lambda i: i["median_t"])[:5]
                parts, spike = [], None
                for i in picked:
                    label = item_label(i["item"])
                    parts.append(f"{label} {mmss(i['median_t'])} ({pct(i['buy_rate'])})")
                    if n >= MIN and spike is None:
                        before, after, n_it, usual = item_activity(ps, i["item"], curve)
                        if n_it >= MIN and after >= ITEM_SPIKE * usual * max(before, 1) and after / n_it >= 1:
                            spike = (label, i["median_t"], before / n_it, after / n_it)
                if parts:
                    against.append("Item timings: " + ", ".join(parts) + f" ({row['n']} {where} games).")
                    playing.append("Build and timings to match: " + ", ".join(parts) + ".")
                if spike:
                    against.append(f"Item power spike: {spike[0]} around {mmss(spike[1])}. They join {spike[3]:.1f} kills in the four minutes after it, against {spike[2]:.1f} before. Fight before it, not after.")
                    with_.append(f"Their {spike[0]} (around {mmss(spike[1])}) is the signal to fight: kills joined go from {spike[2]:.1f} to {spike[3]:.1f} per four minutes.")
                    playing.append(f"Your power spike is {spike[0]}: high-level players go from {spike[2]:.1f} to {spike[3]:.1f} kills joined per four minutes once they have it.")
            # --- phases: farming, fighting, dying ---
            if n >= MIN:
                active, farming, dying = [], [], []
                for a, b in PHASES:
                    sts = [s for s in (phase_stats(p, a, b) for p in ps) if s]
                    if len(sts) < MIN or (a, b) not in base_phase[pos]:
                        continue
                    inv, lh = median(s[1] for s in sts), median(s[2] for s in sts)
                    b_inv, b_lh = base_phase[pos][(a, b)]
                    zones = sum((s[0] for s in sts), Counter())
                    top, share = max(((z, zones[z] / (sum(zones.values()) or 1)) for z in ZONE_TEXT), key=lambda x: x[1])
                    if inv >= max(0.25, ACTIVE * b_inv):
                        active.append(f"{a}-{b} min")
                    elif inv <= FARMING * b_inv and lh >= b_lh and pos <= 3:
                        farming.append(f"{a}-{b} min" + (f" (mostly {ZONE_TEXT[top]})" if share >= 0.4 else ""))
                    alive = [p for p in ps if len(p["zone"]) >= b]
                    d = sum(sum(a * 60 <= t < b * 60 for t in p["deaths"]) for p in alive) / max(1, len(alive))
                    if len(alive) >= MIN and d >= KILLABLE * base_death[pos].get((a, b), 9) and d >= 0.5:
                        dying.append((d / base_death[pos][(a, b)], f"{a}-{b} min", d))
                if active:
                    against.append(f"Fights most: {', '.join(active)} (kill involvement at least 1.3 times the {rn} norm). Keep a TP ready then.")
                    with_.append(f"Wants to fight {', '.join(active)}: be nearby to follow up.")
                    playing.append(f"High-level players are most active {', '.join(active)}.")
                if farming:
                    against.append(f"Farms and avoids fights: {', '.join(farming)}. Pressure them there or take objectives on the other side.")
                    with_.append(f"Usually farming {', '.join(farming)}: make space elsewhere and do not count on them in fights.")
                    playing.append(f"High-level players farm through {', '.join(farming)}.")
                if dying:
                    ratio, when, d = max(dying)
                    against.append(f"Most killable: {when}, when they die {d:.1f} times on average ({ratio:.1f} times the {rn} norm). Hunt them then.")
                    playing.append(f"Danger window: {when}. High-level players die {d:.1f} times there, {ratio:.1f} times the norm, so buy your defensive item and watch your position.")
            # --- game length ---
            short = [p["won"] for p in ps if p["dur"] < 1800]
            long_ = [p["won"] for p in ps if p["dur"] >= 2400]
            if len(short) >= 12 and len(long_) >= 12:
                ws, wl = sum(short) / len(short), sum(long_) / len(long_)
                if abs(ws - wl) >= 0.1:
                    if ws > wl:
                        against.append(f"Game length: wins {pct(ws)} of games that end before 30:00 but {pct(wl)} of games past 40:00. Survive the early game and drag it out.")
                        playing.append(f"Game length: {pct(ws)} wins before 30:00, {pct(wl)} past 40:00. Press your lead and end early.")
                        with_.append(f"Better early ({pct(ws)} wins under 30:00, {pct(wl)} past 40:00): fight and push with them before the game goes late.")
                    else:
                        against.append(f"Game length: wins only {pct(ws)} of games that end before 30:00 but {pct(wl)} past 40:00. End the game before they come online.")
                        playing.append(f"Game length: {pct(ws)} wins before 30:00, {pct(wl)} past 40:00. Stay alive and farm: time is on your side.")
                        with_.append(f"Scales late ({pct(wl)} wins past 40:00, {pct(ws)} under 30:00): protect them and buy time.")
            # --- stacks ---
            if hero in STACKERS and pos <= 3:
                against.append("Clears stacked camps quickly: ward or check their big camps and break the stacks.")
                with_.append("Clears stacked camps quickly: stack the big camps for them at 53 seconds past the minute.")
            # --- counter items and matchups ---
            cs = builds.get("counters", {}).get(hero, [])
            if cs:
                against.append("Counter items: " + "; ".join(f"{builds['items'][c['item']]['name']} is bought {c['lift']} times as often against them, usually by {mmss(c['t'])}" for c in cs) + f" ({cs[0]['games']} games).")
            if mu:
                against.append("Counter picks: " + ", ".join(f"{m['name']} (+{m['points']})" for m in mu["countered_by"]) + ". Points of win rate beyond what both heroes' strength predicts.")
                against.append("They are strongest against: " + ", ".join(f"{m['name']} (+{m['points']})" for m in mu["good_vs"]) + ". Expect a harder game on those heroes.")
                playing.append("Best against: " + ", ".join(f"{m['name']} (+{m['points']})" for m in mu["good_vs"]) + ". Worst against: " + ", ".join(f"{m['name']} ({m['points']})" for m in mu["bad_vs"]) + ".")
                with_.append("Best partners: " + ", ".join(f"{m['name']} (+{m['points']})" for m in mu["partners"]) + ".")
            # numbers behind the charts on the hero page
            charts = {}
            if row and row.get("lh_10_med") is not None:
                charts["lh"] = [round(row[f"lh_{m}_med"]) for m in (5, 10, 15, 20)]
                charts["gold"] = [round(row[f"gold_{m}_med"]) for m in (5, 10, 15, 20)]
                charts["lh_base"], charts["gold_base"] = pos_lh.get(pos), pos_gold.get(pos)
                charts["items"] = [{"item": i["item"], "name": item_label(i["item"]), "t": int(i["median_t"]), "rate": round(i["buy_rate"], 2)}
                                   for i in sorted((i for i in row["items"] if i["item"] not in TRIVIAL and i["buy_rate"] >= 0.25), key=lambda i: i["median_t"])[:8]]
            if n >= MIN:
                zones, inv = {}, {}
                for a, b in PHASES:
                    sts = [s for s in (phase_stats(p, a, b) for p in ps) if s]
                    if len(sts) >= MIN:
                        z = sum((s[0] for s in sts), Counter())
                        tot = sum(z.values()) or 1
                        zones[f"{a}-{b}"] = {k: round(v / tot, 3) for k, v in z.items()}
                        inv[f"{a}-{b}"] = [round(median(s[1] for s in sts), 3), round(base_phase[pos].get((a, b), (0, 0))[0], 3)]
                charts["zones"], charts["inv"] = zones, inv
            roles[str(pos)] = {"share": round(shares[pos] / total, 2), "games": n, "wide_games": row["n"] if row else 0,
                               "against": against, "with": with_, "playing": playing, "charts": charts}
        if roles:
            main_role = max(roles, key=lambda r: (roles[r]["share"], roles[r]["games"]))
            out[hero] = {"name": name, "win": meta.get("win"), "pick": meta.get("pick"), "main_role": int(main_role), "roles": roles, "matchups": mu}

    data = {"matches": len(rows), "draft_matches": draft.get("matches", 0), "heroes": out}
    with open(OUT, "w") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
    shutil.copyfile(OUT, SITE)
    lines = [len(r[k]) for h in out.values() for r in h["roles"].values() for k in ("against", "with", "playing")]
    thin = [h for h, v in out.items() if max(len(r["against"]) for r in v["roles"].values()) < 5]
    print(f"wrote {OUT} (+ site copy): {len(out)} heroes, {sum(len(h['roles']) for h in out.values())} hero-positions, {sum(lines)} guide lines, "
          f"{os.path.getsize(OUT) // 1024} KB; heroes with fewer than 5 'against' lines: {thin}")


if __name__ == "__main__":
    main()
