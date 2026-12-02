#!/usr/bin/env python3
"""Item data for the companion: usual builds per hero and position, and counter items per enemy hero.

Writes companion/builds.json:
  items       {key: {name, cost}}                 every item (OpenDota constants = the game's data files)
  components  {key: [all components, recursive]}  to see that owning Mjollnir covers Maelstrom, and what is left to pay
  builds      {hero: {position: [{item, t, rate}]}}   items bought in at least 35% of games, in buying order
                                                    (web/public/data/benchmarks/hero_role_benchmarks.json)
  counters    {enemy hero: [{item, lift, bought, games, t}]}   t = usual time opponents have the item  items opponents buy clearly more often than those same heroes
                                                    usually do (data/stats, pro and top-bracket matches)

Usage: python3 pipeline/builds.py        (needs network for the item list)
"""
import json, os, urllib.request
from collections import Counter, defaultdict

import stats
from profiles import ABILITIES, HERO_ROLE

OUT = os.path.join(stats.ROOT, "companion", "builds.json")
SKIP = {"boots", "magic_wand", "ring_of_basilius", "soul_ring", "aghanims_shard"}  # too early or not an inventory item
# Situational items that answer a specific enemy; counters are only looked for among these.
COUNTER_ITEMS = ["monkey_king_bar", "silver_edge", "spirit_vessel", "shivas_guard", "nullifier", "black_king_bar", "lotus_orb", "sphere", "ghost",
                 "force_staff", "cyclone", "heavens_halberd", "orchid", "bloodthorn", "sheepstick", "blade_mail", "pipe", "crimson_guard",
                 "diffusal_blade", "manta", "aeon_disk", "glimmer_cape", "mage_slayer", "eternal_shroud", "wind_waker", "abyssal_blade", "skadi",
                 "assault", "hurricane_pike", "butterfly", "radiance", "gem", "mekansm", "solar_crest", "pavise", "disperser"]


def main():
    req = urllib.request.Request("https://api.opendota.com/api/constants/items", headers={"User-Agent": "dota-edge-companion/0.3"})
    with urllib.request.urlopen(req, timeout=60) as r:
        const = json.load(r)
    items = {k: {"name": v["dname"], "cost": v.get("cost") or 0} for k, v in const.items() if v.get("dname") and not k.startswith("recipe")}

    def parts(k, seen=()):
        out = []
        for c in (const.get(k, {}).get("components") or []):
            if c not in seen:
                out += [c] + parts(c, seen + (k,))
        return out
    components = {k: sorted(set(parts(k))) for k in items if const[k].get("components")}

    heroes = json.load(open(ABILITIES))["heroes"]
    key_of = {h["name"]: k for k, h in heroes.items()}
    order = {("immortal", "7.42a"): 3, ("divine", "7.42a"): 3, ("pro", "7.42+7.42a"): 1}
    best = {}
    for r in json.load(open(HERO_ROLE))["rows"]:
        rank, key = order.get((r["bracket"], r["patch_scope"])), (key_of.get(r["hero"]), r["role"][-1])
        if rank and key[0] and (key not in best or (rank, r["n"]) > best[key][0]):
            best[key] = ((rank, r["n"]), r)
    builds = defaultdict(dict)
    for (hero, role), (_, r) in sorted(best.items()):
        picked = [i for i in r["items"] if i["item"] in items and i["item"] not in SKIP and i["buy_rate"] >= 0.35]
        # drop a component when the item it builds into is also in the list (Perseverance when Battle Fury is there)
        names = {i["item"] for i in picked}
        picked = [i for i in picked if not any(i["item"] in components.get(o, []) for o in names)]
        if picked:
            builds[hero][role] = {"games": r["n"], "items": [{"item": i["item"], "t": int(i["median_t"]), "rate": round(i["buy_rate"], 2)}
                                                             for i in sorted(picked, key=lambda i: i["median_t"])[:7]]}

    # counters: observed purchases by a hero's opponents against what those opponents' heroes normally buy
    rows = [r for r in stats.load_all().values() if r["tier"] in ("pro", "high_mmr")]
    base, games = defaultdict(Counter), Counter()
    for r in rows:
        for p in r["players"]:
            games[p["hero"]] += 1
            base[p["hero"]].update({x[1] for x in p["items"]})
    obs, exp, faced = defaultdict(Counter), defaultdict(Counter), Counter()
    when = defaultdict(lambda: defaultdict(list))  # enemy hero -> item -> times opponents first carried it
    for r in rows:
        for team in ("radiant", "dire"):
            targets = [p for p in r["players"] if p["team"] == team]
            buyers = [p for p in r["players"] if p["team"] != team]
            for e in targets:
                faced[e["hero"]] += 1
                for f in buyers:
                    have = {x[1]: x[0] for x in f["items"]}
                    for i in COUNTER_ITEMS:
                        exp[e["hero"]][i] += base[f["hero"]][i] / games[f["hero"]]
                        obs[e["hero"]][i] += i in have
                        if i in have:
                            when[e["hero"]][i].append(have[i])
    counters = {}
    for hero in sorted(obs):
        found = sorted(((obs[hero][i] / exp[hero][i], i) for i in COUNTER_ITEMS
                        if i in items and faced[hero] >= 30 and exp[hero][i] >= 6 and obs[hero][i] - exp[hero][i] >= 6 and obs[hero][i] / exp[hero][i] >= 1.8), reverse=True)[:2]
        if found and hero in heroes:
            counters[hero] = [{"item": i, "lift": round(l, 1), "bought": obs[hero][i], "games": faced[hero],
                               "t": int(sorted(when[hero][i])[len(when[hero][i]) // 2])} for l, i in found]

    with open(OUT, "w") as f:
        json.dump({"matches": len(rows), "items": items, "components": components, "builds": builds, "counters": counters}, f, separators=(",", ":"), ensure_ascii=False)
    print(f"wrote {OUT}: builds for {len(builds)} heroes ({sum(len(v) for v in builds.values())} hero-positions), "
          f"counter items for {len(counters)} enemy heroes from {len(rows)} matches, {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    main()
