#!/usr/bin/env python3
"""Turn an extract JSON (parser/cmd/extract, -hero-every 10 -facing) into the mobile viewer's match file.

Adds what the phone needs and the parser does not know: display names, ability icons/radius,
OpenDota player names and K/D/A, and fight clusters. Output is gzip'd JSON, decompressed in the browser.
usage: build_match.py extract.json od_match.json od_constants_dir out.json.gz
"""
import gzip, json, sys, re

ext, odm, cdir, out = sys.argv[1:5]
d = json.load(open(ext))
od = json.load(open(odm))
heroes_c = json.load(open(f"{cdir}/od_heroes.json"))
abil_c = json.load(open(f"{cdir}/od_abilities.json"))
items_c = json.load(open(f"{cdir}/od_items.json"))
hero_by_name = {h["name"]: h for h in heroes_c.values()}
hero_abils = json.load(open(f"{cdir}/od_hero_abilities.json"))
own = set()
for h in d["heroes"]:
    own.update(hero_abils.get(h["name"], {}).get("abilities", []))

def first_num(v):
    if isinstance(v, list): v = v[0] if v else None
    try: return float(str(v).split()[0])
    except Exception: return None

names = {}
for e in d["events"]:
    n = e.get("name") or ""
    if e["type"] == "ability" and n not in names:
        a = abil_c.get(n, {})
        rad = None
        for at in a.get("attrib", []):
            if at.get("key") in ("radius", "area_of_effect", "aoe", "burrow_width", "width"):
                rad = first_num(at.get("value")); break
        cd = a.get("cd")
        cdv = first_num(cd) if cd else None
        names[n] = {"n": a.get("dname") or n.split("_", 1)[-1].replace("_", " ").title(),
                    "r": rad, "big": bool(cdv and cdv >= 60 and n in own), "k": "a"}
    elif e["type"] in ("item_use", "purchase") and n not in names:
        it = items_c.get(n, {})
        names[n] = {"n": it.get("dname") or n.replace("_", " ").title(), "k": "i"}

# OpenDota players -> our hero slots by hero id
players = {p["hero_id"]: p for p in od["players"]}
hero_meta = []
for h in d["heroes"]:
    c = hero_by_name.get(h["name"], {})
    p = players.get(c.get("id"), {})
    hero_meta.append({"slot": h["slot"], "short": h["name"].replace("npc_dota_hero_", ""), "dname": c.get("localized_name", h["name"]),
                      "attr": c.get("primary_attr"), "day": c.get("day_vision", 1800), "night": c.get("night_vision", 800),
                      "persona": p.get("personaname"), "k": p.get("kills"), "d": p.get("deaths"), "a": p.get("assists"),
                      "acct": p.get("account_id")})

# fights: hero kills (not reincarnations) chained when within 25 s and 3000 units of the previous one
kills = sorted([e for e in d["events"] if e["type"] == "kill" and "reincarnated" not in (e.get("extra") or "")], key=lambda e: e["t"])
fights = []
for k in kills:
    f = fights[-1] if fights else None
    if f and k["t"] - f["t1"] <= 25 and ((k["x"] - f["cx"]) ** 2 + (k["y"] - f["cy"]) ** 2) ** 0.5 <= 3000:
        f["kills"].append(k); f["t1"] = k["t"]
        f["cx"] = sum(x["x"] for x in f["kills"]) / len(f["kills"]); f["cy"] = sum(x["y"] for x in f["kills"]) / len(f["kills"])
    else:
        fights.append({"t0": k["t"], "t1": k["t"], "cx": k["x"], "cy": k["y"], "kills": [k]})
fight_out = []
for f in fights:
    rad = sum(1 for k in f["kills"] if k["team"] == 2); dire = len(f["kills"]) - rad
    fight_out.append({"t0": round(f["t0"] - 8, 1), "t1": round(f["t1"] + 4, 1), "x": round(f["cx"]), "y": round(f["cy"]),
                      "rk": rad, "dk": dire, "n": len(f["kills"])})

d["schema_mobile"] = 1
d["hero_meta"] = hero_meta
d["names"] = names
d["fights"] = fight_out
d["od"] = {"radiant_win": od.get("radiant_win"), "radiant_score": od.get("radiant_score"), "dire_score": od.get("dire_score"),
           "duration": od.get("duration"), "first_blood_time": od.get("first_blood_time"), "start_time": od.get("start_time"),
           "game_mode": od.get("game_mode"), "lobby_type": od.get("lobby_type")}
raw = json.dumps(d, separators=(",", ":")).encode()
with open(out, "wb") as f:
    f.write(gzip.compress(raw, 9))
print(f"{out}: {len(raw)} raw, {len(gzip.compress(raw, 9))} gz, fights={len(fight_out)} kills={len(kills)} names={len(names)}")
