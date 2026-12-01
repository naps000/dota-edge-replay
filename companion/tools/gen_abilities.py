#!/usr/bin/env python3
"""Regenerate companion/abilities.json: every hero's active abilities with their cooldown per level.

Source: OpenDota's export of the game's own data files (https://api.opendota.com/api/constants).
Run after a balance patch:  python3 companion/tools/gen_abilities.py
"""
import json, os, urllib.request
from datetime import date

OD = "https://api.opendota.com/api/constants/"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "abilities.json")
BIG = 40  # seconds: abilities with at least this cooldown get an enemy-tracking button
# Enemy items worth timing: defensive saves and fight-deciding actives.
ITEMS = ["black_king_bar", "aeon_disk", "sphere", "refresher", "lotus_orb", "satanic", "sheepstick", "abyssal_blade", "nullifier",
         "cyclone", "wind_waker", "glimmer_cape", "force_staff", "ghost", "manta", "shivas_guard", "guardian_greaves", "pipe",
         "crimson_guard", "bloodthorn", "hand_of_midas", "silver_edge", "blade_mail", "ethereal_blade", "helm_of_the_overlord"]


def get(name):
    req = urllib.request.Request(OD + name, headers={"User-Agent": "dota-edge-companion/0.2"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def cooldowns(v):
    out = []
    for x in v if isinstance(v, list) else [v]:
        try:
            out.append(round(float(x), 1))
        except (TypeError, ValueError):
            pass
    return [int(c) if c == int(c) else c for c in out if c > 0]


def main():
    abilities, hero_abilities, heroes, items = get("abilities"), get("hero_abilities"), get("heroes"), get("items")
    item_out = {}
    for key in ITEMS:
        it = items.get(key) or {}
        cd = cooldowns(it.get("cd"))
        if cd and it.get("dname"):
            item_out[key] = {"name": it["dname"], "cd": cd[0]}
        else:
            print(f"  skipped item {key}: no cooldown in the data")
    out = {}
    for h in sorted(heroes.values(), key=lambda h: h["localized_name"]):
        skills = []
        for name in hero_abilities.get(h["name"], {}).get("abilities", []):
            a = abilities.get(name) or {}
            cd = cooldowns(a.get("cd"))
            behavior = a.get("behavior") or []
            passive = "Passive" in (behavior if isinstance(behavior, list) else [behavior])
            if not cd or passive or a.get("is_innate") or not a.get("dname"):
                continue
            skills.append({"id": name, "name": a["dname"], "cd": cd})
        if not skills:
            continue
        # The data has no "ultimate" flag. Ultimates have three levels, so take the three-level ability with the
        # longest cooldown; failing that, the longest fixed cooldown of at least BIG seconds (Omnislash, Reverse Polarity).
        real = [s for s in skills if min(s["cd"]) >= 3]  # drops sub-abilities such as "Stop Freezing Field"
        three = [s for s in real if len(s["cd"]) == 3]
        fixed = [s for s in real if len(s["cd"]) == 1 and s["cd"][0] >= BIG]
        ult = max(three or fixed, key=lambda s: max(s["cd"]), default=None)
        longest = max(real or skills, key=lambda s: max(s["cd"]))
        for s in skills:
            s["ult"] = s is ult
            # every hero gets at least one button: its longest cooldown
            s["big"] = s is ult or min(s["cd"]) >= BIG or (ult is None and s is longest)
        out[h["name"].replace("npc_dota_hero_", "")] = {"name": h["localized_name"], "skills": skills}
    with open(OUT, "w") as f:
        json.dump({"generated": date.today().isoformat(), "source": "OpenDota constants (game data files)", "heroes": out, "items": item_out}, f, indent=1)
    n = sum(len(h["skills"]) for h in out.values())
    print(f"wrote {OUT}: {len(out)} heroes, {len(item_out)} items, {n} abilities, {sum(s['big'] for h in out.values() for s in h['skills'])} tracked as big")


if __name__ == "__main__":
    main()
