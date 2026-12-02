#!/usr/bin/env python3
"""Hero profiles for the companion: how high-level players actually play each hero, learned from the stats dataset.

For every hero with enough pro / top-bracket games it works out, per phase of the game, where the hero spends
its time, how often it joins kills and how fast it farms, compared with other heroes in the same position.
From that it writes ready-to-speak notes ("mostly farms their own jungle between 10 and 15 minutes", "very active
between 5 and 10 minutes", "usually has Blink Dagger by 12:40") into companion/profiles.json.

Usage: python3 pipeline/profiles.py [--min-games 8]
"""
import json, os, sys
from collections import Counter, defaultdict
from statistics import median

import stats

OUT = os.path.join(stats.ROOT, "companion", "profiles.json")
ABILITIES = os.path.join(stats.ROOT, "companion", "abilities.json")
# Per hero+role medians from OpenDota-parsed matches (pipeline/dataset/features.py): the larger sample, used for
# item timings and lane results so that every hero has notes even before it has enough replay-derived games.
HERO_ROLE = os.path.join(stats.ROOT, "web", "public", "data", "benchmarks", "hero_role_benchmarks.json")


def hero_role_rows():
    """({hero name: best-sampled row}, {(hero name, position): best row}), preferring top-bracket 7.42a pubs, then pro games."""
    if not os.path.exists(HERO_ROLE):
        return {}, {}
    best, by_role = {}, {}
    order = {("immortal", "7.42a"): 3, ("divine", "7.42a"): 3, ("pro", "7.42+7.42a"): 1}
    for r in json.load(open(HERO_ROLE))["rows"]:
        rank = order.get((r["bracket"], r["patch_scope"]))
        if not rank:
            continue
        for table, key in ((best, r["hero"]), (by_role, (r["hero"], int(r["role"][-1])))):
            if key not in table or (rank, r["n"]) > table[key][0]:
                table[key] = ((rank, r["n"]), r)
    return {k: v[1] for k, v in best.items()}, {k: v[1] for k, v in by_role.items()}


PHASES = [(5, 10), (10, 15), (15, 20), (20, 30)]
ZONE_TEXT = {"J": "their own jungle", "E": "your side of the map", "S": "their safe lane", "O": "their off lane", "M": "mid lane"}
# Purchases that change what a hero can do; timings are announced for these.
KEY_ITEMS = {
    "blink": "Blink Dagger", "black_king_bar": "Black King Bar", "bfury": "Battle Fury", "radiance": "Radiance", "hand_of_midas": "Hand of Midas",
    "manta": "Manta Style", "ultimate_scepter": "Aghanim's Scepter", "desolator": "Desolator", "invis_sword": "Shadow Blade", "silver_edge": "Silver Edge",
    "sheepstick": "Scythe of Vyse", "refresher": "Refresher Orb", "sphere": "Linken's Sphere", "aeon_disk": "Aeon Disk", "orchid": "Orchid Malevolence",
    "armlet": "Armlet", "echo_sabre": "Echo Sabre", "maelstrom": "Maelstrom", "mjollnir": "Mjollnir", "dragon_lance": "Dragon Lance",
    "glimmer_cape": "Glimmer Cape", "force_staff": "Force Staff", "cyclone": "Eul's Scepter", "mekansm": "Mekansm", "pipe": "Pipe of Insight",
    "vladmir": "Vladmir's Offering", "blade_mail": "Blade Mail", "heart": "Heart of Tarrasque", "skadi": "Eye of Skadi", "butterfly": "Butterfly",
    "greater_crit": "Daedalus", "monkey_king_bar": "Monkey King Bar", "satanic": "Satanic", "harpoon": "Harpoon", "shivas_guard": "Shiva's Guard",
    "spirit_vessel": "Spirit Vessel", "lotus_orb": "Lotus Orb", "nullifier": "Nullifier", "abyssal_blade": "Abyssal Blade", "diffusal_blade": "Diffusal Blade",
}


KEY_ITEMS.update({"aghanims_shard": "Aghanim's Shard", "travel_boots": "Boots of Travel", "octarine_core": "Octarine Core", "kaya": "Kaya",
                  "meteor_hammer": "Meteor Hammer", "rod_of_atos": "Rod of Atos", "aether_lens": "Aether Lens", "arcane_boots": "Arcane Boots",
                  "urn_of_shadows": "Urn of Shadows", "solar_crest": "Solar Crest", "pavise": "Pavise", "tranquil_boots": "Tranquil Boots"})
# Early staples that say nothing about a hero's timing.
TRIVIAL = {"boots", "magic_wand", "null_talisman", "wraith_band", "bracer", "ring_of_basilius", "pers", "soul_ring", "phase_boots", "power_treads",
           "soul_booster", "mystic_staff", "oblivion_staff", "headdress", "buckler", "falcon_blade", "orb_of_corrosion"}


def item_label(key):
    return KEY_ITEMS.get(key) or " ".join(w.capitalize() for w in key.split("_"))


def mmss(t):
    return f"{int(t) // 60}:{int(t) % 60:02d}"


def phase_stats(p, a, b):
    """(zone counter, kill involvements per minute, last hits per minute) for minutes [a, b), or None if the game ended first."""
    if len(p["lh"]) <= b or len(p["zone"]) < b:
        return None
    zones = Counter(z for z in p["zone"][a:b] if z != "D")
    return zones, sum(a * 60 <= t < b * 60 for t in p["inv"]) / (b - a), (p["lh"][b] - p["lh"][a]) / (b - a)


# How far ahead of an event its note is spoken (seconds): tips should let the player anticipate, not react.
LEAD = {"phase": 75, "window": 60, "item": 120, "item_spike": 120, "own_item": 150, "spike": 60, "gank": 100, "ult": 75, "lane": 30}
# Thresholds shared with guides.py, relative to the norm for the hero's position.
ACTIVE, FARMING, KILLABLE = 1.3, 0.7, 1.3   # kill involvement above / below the norm; deaths above the norm
LEVEL_SPIKE, ITEM_SPIKE = 1.5, 1.5          # kill involvement at a level / after an item, against the norm
GANK, GANK_MIN = 1.2, 0.2                   # share of games with an early rotation kill: ratio to the norm, and floor

LANES = "SMO"
# An enemy's lane seen from the listener's side of the map.
YOUR_LANE = {"S": "their safe lane, which is your off lane", "O": "their off lane, which is your safe lane", "M": "mid lane"}


def rotation(p):
    """(time, destination lane) of the hero's first kill involvement in another lane before 10:00, or None.

    The hero's own lane is where it spends minutes 1-4. Jungle and river kills next to the lane do not count.
    """
    early = Counter(z for z in p["zone"][1:5] if z in LANES)
    if not early:
        return None
    home = early.most_common(1)[0][0]
    for t in sorted(p["inv"]):
        m = int(t // 60)
        if 120 <= t < 600 and m < len(p["zone"]) and p["zone"][m] in LANES and p["zone"][m] != home:
            return t, p["zone"][m]
    return None


def ult_use(p):
    """(delay of the first ultimate after level 6, share of ultimate casts within 15 s of a kill the hero joined), or None."""
    if not p.get("ult") or p["lvl6"] <= 0:
        return None
    casts = [t for t in p["ult"] if t >= p["lvl6"] - 5]
    if not casts:
        return None
    fights = sum(any(abs(t - k) <= 15 for k in p["inv"]) for t in casts)
    return casts[0] - p["lvl6"], fights / len(casts), len(casts) / max(1, (len(p["zone"]) * 60 - p["lvl6"]) / 600)


def level_rates(ps):
    """Kill involvements per minute while at each level 1-6, over the players that carry level-up times."""
    num, den = Counter(), Counter()
    for p in ps:
        if not p.get("lv"):
            continue
        for L in range(1, 7):
            a, b = (p["lv"][L - 2] if L >= 2 else 0), p["lv"][L - 1]
            if a < 0 or b <= a:
                continue
            den[L] += (b - a) / 60
            num[L] += sum(a <= k < b for k in p["inv"])
    return {L: num[L] / den[L] for L in den if den[L] >= 5}, sum(1 for p in ps if p.get("lv"))


def item_activity(ps, item, curve, window=240):
    """Kill involvements in the four minutes before and after the hero first carries `item`, summed over games,
    with what a typical hero in the same position would show over the same minutes (everyone fights more as the
    game goes on, so only a jump beyond that counts as a spike)."""
    before = after = n = 0
    exp_before = exp_after = 0.0
    for p in ps:
        t = next((t for t, i in p["items"] if i == item), None)
        if t is None or t < window or t + window > len(p["zone"]) * 60:
            continue
        n += 1
        before += sum(t - window <= k < t for k in p["inv"])
        after += sum(t <= k < t + window for k in p["inv"])
        c = curve[p["pos"]]
        exp_before += sum(c.get(m, 0) for m in range(int((t - window) // 60), int(t // 60)))
        exp_after += sum(c.get(m, 0) for m in range(int(t // 60), int((t + window) // 60)))
    return before, after, n, (exp_after / exp_before if exp_before > 0 else 1)


def main():
    min_games = int(sys.argv[sys.argv.index("--min-games") + 1]) if "--min-games" in sys.argv else 8
    rows = [r for r in stats.load_all().values() if r.get("v") == stats.VERSION and r["tier"] in ("pro", "high_mmr")]
    heroes = json.load(open(ABILITIES))["heroes"]
    games = defaultdict(list)
    for r in rows:
        died = defaultdict(list)
        for t, _killer, victim, *_ in r["kills"]:
            died[victim].append(t)
        for slot, p in enumerate(r["players"]):
            p["deaths"] = died[slot]
            games[p["hero"]].append(p)
    death_base = defaultdict(dict)
    for pos in range(1, 6):
        for a, b in PHASES:
            alive = [p for r in rows for p in r["players"] if p["pos"] == pos and len(p["zone"]) >= b]
            if alive:
                death_base[pos][(a, b)] = sum(sum(a * 60 <= t < b * 60 for t in p["deaths"]) for p in alive) / len(alive)

    # baseline per position and phase: what a typical hero in that position does
    base = defaultdict(lambda: defaultdict(list))
    for r in rows:
        for p in r["players"]:
            for a, b in PHASES:
                st = phase_stats(p, a, b)
                if st:
                    base[p["pos"]][(a, b)].append(st[1:])
    avg = {pos: {ph: (median(x[0] for x in v), median(x[1] for x in v)) for ph, v in d.items()} for pos, d in base.items()}

    by_pos = defaultdict(list)
    for r in rows:
        for p in r["players"]:
            by_pos[p["pos"]].append(rotation(p) is not None)
    rot_base = {pos: sum(v) / len(v) for pos, v in by_pos.items() if v}

    # typical kill involvements per minute of the game, by position
    inv_curve = {}
    for pos in range(1, 6):
        num, den = Counter(), Counter()
        for r in rows:
            for p in r["players"]:
                if p["pos"] == pos:
                    for m in range(len(p["zone"])):
                        den[m] += 1
                    for k in p["inv"]:
                        num[int(k // 60)] += 1
        inv_curve[pos] = {m: num[m] / den[m] for m in den if den[m] >= 30}
    lvl_base = {pos: level_rates([p for r in rows for p in r["players"] if p["pos"] == pos])[0] for pos in range(1, 6)}
    item_key = {v: k for k, v in KEY_ITEMS.items()}

    out = {}
    wide, wide_role = hero_role_rows()
    ROLE_NAME = {1: "carry", 2: "mid", 3: "offlane", 4: "soft support", 5: "hard support"}

    def notes(hero, name, ps, row, pos, role_label=""):
        """(enemy, own, ally) timed notes for one hero in position `pos`, from its replay-derived games `ps` and wide-sample row.

        Every note is spoken BEFORE the thing it describes (see LEAD), so the player can prepare instead of react.
        Each carries "t", the usual time of the event, and "at" = t minus its lead.
        """
        enemy, own, ally = [], [], []

        def add(lst, kind, t, short, text):
            """short = the one-line form shown on screen; text = the full sentence, spoken."""
            lst.append({"at": max(0, int(t) - LEAD[kind]), "t": int(t), "kind": kind, "short": short, "text": text})

        n = len(ps)
        if n < min_games:
            ps = []  # too few replay-derived games for behaviour notes; item and lane notes below still apply
        # phases: fighter or farmer, and when the hero dies most, compared with the same position
        phase_notes, deaths = [], []
        for a, b in PHASES:
            sts = [s for s in (phase_stats(p, a, b) for p in ps) if s]
            if len(sts) < min_games or (a, b) not in avg.get(pos, {}):
                continue
            inv, lh = median(s[1] for s in sts), median(s[2] for s in sts)
            zones = sum((s[0] for s in sts), Counter())
            total = sum(zones.values()) or 1
            base_inv, base_lh = avg[pos][(a, b)]
            where, share = max(((z, zones[z] / total) for z in ZONE_TEXT), key=lambda x: x[1])
            if inv >= max(0.25, ACTIVE * base_inv):
                every = "minute" if round(1 / inv) <= 1 else f"{round(1 / inv)} minutes"
                phase_notes.append((inv / max(base_inv, 0.05), a * 60, f"{name}: very active {a}-{b} min, keep a TP ready", f"From {a}:00 {name} usually gets very active: until {b}:00 they join a kill about every {every}. "
                                    f"Expect ganks, keep a TP ready and do not farm alone"))
            elif inv <= FARMING * base_inv and lh >= base_lh and pos <= 3:
                spot = f", {round(100 * share)}% of the time in {ZONE_TEXT[where]}" if share >= 0.4 else ""  # only a clear favourite area
                phase_notes.append((base_inv / max(inv, 0.02), a * 60, f"{name}: farming {a}-{b} min, pressure them", f"From {a}:00 to {b}:00 {name} usually farms and rarely fights{spot}. "
                                    f"Plan pressure on them now, or an objective on the other side"))
            alive = [p for p in ps if len(p["zone"]) >= b]
            d = sum(sum(a * 60 <= t < b * 60 for t in p["deaths"]) for p in alive) / max(1, len(alive))
            if len(alive) >= min_games and d >= 0.5 and d >= KILLABLE * death_base[pos].get((a, b), 9):
                deaths.append((d / death_base[pos][(a, b)], a, b, d))
        for _, t, short, text in sorted(phase_notes, reverse=True)[:2]:
            add(enemy, "phase", t, short, f"{text} ({n} high-level games)")
        if deaths:
            ratio, a, b, d = max(deaths)
            add(enemy, "window", a * 60, f"{name}: most killable {a}-{b} min, set up a kill", f"From {a}:00 to {b}:00 {name} is at their most killable: they die {d:.1f} times in that window, {ratio:.1f} times the "
                f"{ROLE_NAME[pos]} norm. Set up a kill on them ({n} games)")
            add(own, "window", a * 60, f"You: danger window {a}-{b} min, play safe", f"Your danger window is {a}:00 to {b}:00: high-level {name} players die {d:.1f} times there, {ratio:.1f} times the norm. "
                f"Watch your position and finish a defensive item")
        # item timings and lane results from the wide sample, else from the replay-derived games
        items = []
        if row:
            cand = [i for i in row["items"] if i["item"] not in TRIVIAL]
            picked = [i for i in cand if i["buy_rate"] >= 0.4] or sorted(cand, key=lambda i: -i["buy_rate"])[:2]  # always something
            items = sorted(((i["median_t"], item_label(i["item"]), i["buy_rate"], row["n"]) for i in picked), key=lambda x: x[0])
            where = "top-bracket" if row["bracket"] in ("immortal", "divine") else "pro"
            if row.get("lane_n", 0) >= 15:
                if row["lane_lost_pct"] >= 0.4:
                    add(enemy, "lane", 60, f"{name}: weak laner ({round(100 * row['lane_lost_pct'])}% lost), pressure early", f"{name} loses the lane in {round(100 * row['lane_lost_pct'])}% of {row['lane_n']} {where} games. Pressure them from the first wave")
                elif row["lane_won_pct"] >= 0.4:
                    add(enemy, "lane", 60, f"{name}: strong laner ({round(100 * row['lane_won_pct'])}% won), farm near your tower", f"{name} wins the lane in {round(100 * row['lane_won_pct'])}% of {row['lane_n']} {where} games. "
                        f"Keep the wave near your tower, farm safely and ask your support for pulls")
        elif ps:
            timings = defaultdict(list)
            for p in ps:
                for t, item in p["items"]:
                    if item in KEY_ITEMS:
                        timings[item].append(t)
            items = sorted(((median(ts), KEY_ITEMS[i], len(ts) / n, n) for i, ts in timings.items() if len(ts) / n >= 0.4), key=lambda x: x[0])
        for t, label, share, games_n in items[:3]:
            text = f"Coming up: {name} usually has {label} around {mmss(t)} ({round(100 * share)}% of {games_n} games)"
            # item power spike: does the hero start fighting once it has the item?
            before, after, n_it, usual = item_activity(ps, item_key.get(label, ""), inv_curve)
            spike = n_it >= min_games and after >= ITEM_SPIKE * usual * max(before, 1) and after / n_it >= 1
            if spike:
                text += f". It is a power spike: they join {after / n_it:.1f} kills in the four minutes after it, against {before / n_it:.1f} before. Fight before it lands"
            add(enemy, "item_spike" if spike else "item", t, f"{name}: {label} ~{mmss(t)}" + (", power spike: fight before it" if spike else ""), text)
            if len(ally) < 2:  # what a teammate should know: when this ally's key items land
                add(ally, "item", t, f"Ally {name}: {label} ~{mmss(t)}" + (", group up then" if spike else ""), f"Your {name} usually has {label} around {mmss(t)}."
                    + (" They fight much more once they have it: be ready to group up" if spike else " Plan your next fight around it"))
            add(own, "own_item", t, f"You: {label} by {mmss(t)} is the usual pace", f"High-level {name} players have {label} by {mmss(t)}")
        # early power spike: the level (2-5) at which the hero joins kills far more often than others in its position
        rates, n_lv = level_rates([p for p in ps if p["pos"] == pos])  # only games in this position, against its own baseline
        if n_lv >= min_games:
            spikes = [(rates[L] / max(lvl_base[pos].get(L, 0), 0.05), L) for L in range(2, 6) if L in rates and rates[L] >= 0.25]
            ratio, L = max(spikes, default=(0, 0))
            if ratio >= LEVEL_SPIKE:
                when = median(p["lv"][L - 2] for p in ps if p["pos"] == pos and p.get("lv") and p["lv"][L - 2] > 0)
                weak = next((x for x in enemy if x["kind"] == "lane" and "weak laner" in x["short"]), None)
                if weak:  # a weak laner with one strong level: say both in one breath, so the two notes do not contradict each other
                    weak["text"] = weak["text"].rstrip(". ") + f". The exception is level {L}, around {mmss(when)}: back off for that level, then pressure again"
                add(enemy, "spike", when, f"{name}: brief spike at level {L} (~{mmss(when)}), back off for it" if weak else f"{name}: dangerous at level {L} (~{mmss(when)}), play back", f"Careful soon: {name} reaches level {L} around {mmss(when)} and is dangerous then, joining kills "
                    f"{ratio:.1f} times as often as other {ROLE_NAME[pos]} heroes at that level. "
                    + ("They are a weak laner otherwise, so only back off for this level, then go back to pressuring them" if weak else "Play back until it passes") + f" ({n_lv} games)")
                add(own, "spike", when, f"You: spike at level {L} (~{mmss(when)}), look for a kill", f"Your early spike is level {L}, around {mmss(when)}: high-level {name} players join {ratio:.1f} times as many kills as other "
                    f"{ROLE_NAME[pos]} heroes then. Set up a kill for it")
        # ganks: how often and when the hero shows up for a kill in another lane during the laning stage
        if len(ps) >= min_games:
            rots = [x for x in (rotation(p) for p in ps) if x]
            share = len(rots) / len(ps)
            if share >= max(GANK_MIN, GANK * rot_base.get(pos, 1)) and len(rots) >= 5:  # clearly more than others in that position
                first = median(t for t, _ in rots)
                to, cnt = Counter(z for _, z in rots).most_common(1)[0]
                where = f", most often to {YOUR_LANE[to]}" if cnt / len(rots) >= 0.5 else ""
                add(enemy, "gank", first, f"{name}: ganks from ~{mmss(first)}" + (f", {YOUR_LANE[to].split(', which is ')[-1]}" if cnt / len(rots) >= 0.5 else "") + ", call missing", f"{name} usually starts ganking around {mmss(first)}: in {round(100 * share)}% of {len(ps)} high-level games they join a kill "
                    f"in another lane before 10:00{where}. Ward the river and call them missing")
        # level 6 and the ultimate, for heroes whose ultimate is worth a warning
        six = [p["lvl6"] for p in ps if p["lvl6"] > 0]
        big_ult = any(s["ult"] and max(s["cd"]) >= 60 for s in heroes[hero]["skills"])
        if big_ult and ps and len(six) >= min_games:
            ult = next(s["name"] for s in heroes[hero]["skills"] if s["ult"])
            s6 = median(six)
            text = f"{name} usually reaches level 6 around {mmss(s6)}. {ult} will be available"
            short = f"{name}: level 6 ~{mmss(s6)}, {ult} up"
            # how the ultimate is actually used, from games with a full timeline
            casts = [[t for t in p["ult"] if t >= p["lvl6"] - 5] for p in ps if p.get("ult") is not None and p["lvl6"] > 0]
            used = [c for c in casts if c]
            if len(used) >= min_games:
                first = median(c[0] for c in used)
                mark = 600 if first < 480 else 900 if first < 780 else 1200   # the next round number after the first cast
                by_mark = median(sum(t < mark for t in c) for c, p in zip(casts, [p for p in ps if p.get("ult") is not None and p["lvl6"] > 0]) if len(p["zone"]) * 60 >= mark)
                uses = [u for u in (ult_use(p) for p in ps) if u]
                in_fight = median(u[1] for u in uses)
                text = (f"{name} usually reaches level 6 around {mmss(s6)} and casts the first {ult} around {mmss(first)}. "
                        f"By {mark // 60}:00 they have typically used it {by_mark:g} time{'s' if by_mark != 1 else ''}")
                if in_fight >= 0.6:
                    text += f", {round(100 * in_fight)}% of casts in a fight with a kill: expect it the moment a fight starts"
                elif in_fight <= 0.3:
                    text += f", only {round(100 * in_fight)}% of casts with a kill: it is mostly a farming, pushing or escape tool"
                text += f" ({len(used)} games)"
                short = f"{name}: level 6 ~{mmss(s6)}, first {ult} ~{mmss(first)}"
            add(enemy, "ult", s6, short, text)
            add(ally, "ult", s6, f"Ally {name}: level 6 ~{mmss(s6)}, fight around {ult}", f"Your {name} usually reaches level 6 around {mmss(s6)}. {ult} will be up: set up a fight for it")
        return sorted(enemy, key=lambda x: x["at"]), sorted(own, key=lambda x: x["at"]), sorted(ally, key=lambda x: x["at"])

    for hero in sorted(heroes):
        ps = games.get(hero, [])
        name = heroes[hero]["name"]
        row = wide.get(name)
        if len(ps) < min_games and not row:
            continue
        pos = Counter(p["pos"] for p in ps).most_common(1)[0][0] if ps else int(row["role"][-1])
        enemy, own, ally = notes(hero, name, ps, row, pos)
        # how often the hero is played in each position (wide sample first), and notes specific to a position
        counts = Counter({r: wide_role[(name, r)]["n"] for r in range(1, 6) if (name, r) in wide_role}) or Counter(p["pos"] for p in ps)
        total = sum(counts.values()) or 1
        by_role = {}
        for r in range(1, 6):
            rps, rrow = [p for p in ps if p["pos"] == r], wide_role.get((name, r))
            if len(rps) < min_games and not (rrow and rrow["n"] >= 6):
                continue
            e, o, _ = notes(hero, name, rps, rrow, r)
            if e or o:
                tag = f" as {ROLE_NAME[r]}"
                by_role[str(r)] = {"games": len(rps), "enemy": [dict(x, text=x["text"].replace(name, name + tag, 1)) for x in e], "own": o}
        if enemy or own:
            out[hero] = {"name": name, "games": len(ps), "wide_games": row["n"] if row else 0, "position": pos,
                         "role_share": {str(r): round(c / total, 2) for r, c in sorted(counts.items())},
                         "enemy": enemy, "own": own, "ally": ally, "by_role": by_role}

    # team habit: first Smoke of Deceit
    firsts = []
    for r in rows:
        for team in ("radiant", "dire"):
            ts = [t for p in r["players"] if p["team"] == team for t in p["smokes"] if t > 0]
            if ts:
                firsts.append(min(ts))
    general = {}
    if len(firsts) >= 20:
        general["first_smoke"] = int(median(firsts))
    # When things usually happen in high-level games; tips.json refers to these so its timing follows the data.
    towers = [min(t for t, kind, *_ in r["objectives"] if kind == "building_kill") for r in rows if any(o[1] == "building_kill" for o in r["objectives"])]
    for key, kind in (("first_roshan", "roshan_kill"), ("first_tormentor", "tormentor_kill")):
        ts = [min(o[0] for o in r["objectives"] if o[1] == kind) for r in rows if any(o[1] == kind for o in r["objectives"])]
        if len(ts) >= 20:
            general[key] = int(median(ts))
    if len(towers) >= 20:
        general["first_tower"] = int(median(towers))
    # the minute a carry settles into the jungle: first run of two jungle minutes in a row
    starts = []
    for r in rows:
        for p in r["players"]:
            i = p["zone"].find("JJ") if p["pos"] == 1 else -1
            if i >= 0:
                starts.append(i * 60)
    if len(starts) >= 20:
        general["carry_jungle_start"] = int(median(starts))
    # usual purchase time of each item, over every hero that buys it (wide sample: n-weighted median of hero medians)
    per_item = defaultdict(list)
    for row in wide_role.values():
        for i in row["items"]:
            per_item[i["item"]] += [i["median_t"]] * max(1, int(i["n"]))
    general["item_t"] = {k: int(median(v)) for k, v in sorted(per_item.items()) if len(v) >= 30}
    with open(OUT, "w") as f:
        json.dump({"matches": len(rows), "min_games": min_games, "general": general, "heroes": out}, f, indent=1, ensure_ascii=False)
    behaviour = sum(h["games"] >= min_games for h in out.values())
    print(f"wrote {OUT}: {len(out)} heroes with notes ({behaviour} with behaviour notes from {len(rows)} replay-derived matches, "
          f"min {min_games} games); general: {general}")


if __name__ == "__main__":
    main()
