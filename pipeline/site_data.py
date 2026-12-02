#!/usr/bin/env python3
"""Small data files the website needs beyond the index and the guides. Run after guides.py.

web/public/data/site.json
  totals   replays, analysed (stats dataset), draft (matches behind the matchup data), all = analysed + draft, heroes,
           patch, newest_match (date of the newest analysed match), built (date this file was written)
  roles    {match_id: "1234512345"}  estimated position of each of the ten heroes, in index order (for the replay finder)
  notes    {hero: {position: [[t, kind, short]]}}  timed notes shown in the viewer while a replay plays ("0" = any position)
  bench    {position: {minute: median last hits}}
  hero_ids {OpenDota hero id: hero key}
  meta     heroes [{key, name, win, pick, games, role, roles}] and items [{item, name, rate, t}] for the meta page
web/public/data/draft.json   copy of companion/draft.json (matchup matrices) for the sortable tables on hero pages
"""
import json, os, shutil
from datetime import datetime, timezone
from collections import defaultdict
from statistics import median

import stats
from profiles import hero_role_rows, item_label, TRIVIAL

OUT = os.path.join(stats.ROOT, "web", "public", "data")


def load(rel):
    p = os.path.join(stats.ROOT, rel)
    return json.load(open(p)) if os.path.exists(p) else {}


def main():
    index = load("web/public/data/index.json").get("matches", [])
    rows = stats.load_all()
    guides, profiles, draft = load("companion/guides.json"), load("companion/profiles.json"), load("companion/draft.json")
    roles = {}
    for m in index:
        r = rows.get(int(m["match_id"]))
        if r and all("pos" in p for p in r["players"]):
            roles[m["match_id"]] = "".join(str(p["pos"]) for p in r["players"])
    notes = {}
    for hero, h in profiles.get("heroes", {}).items():
        per = {"0": [[n["t"], n["kind"], n["short"]] for n in h.get("enemy", [])]}
        for role, v in h.get("by_role", {}).items():
            per[role] = [[n["t"], n["kind"], n["short"]] for n in v.get("enemy", [])]
        notes[hero] = per
    heroes = []
    for key, g in guides.get("heroes", {}).items():
        d = draft.get("heroes", {}).get(key, {})
        heroes.append({"key": key, "name": g["name"], "win": d.get("win"), "pick": d.get("pick"), "games": d.get("games", 0),
                       "role": g["main_role"], "roles": {r: v["share"] for r, v in g["roles"].items()}})
    # items: how often an item is bought across hero-positions (weighted by games), and when
    _, wide_role = hero_role_rows()
    bought, times, total = defaultdict(float), defaultdict(list), 0
    for row in wide_role.values():
        total += row["n"]
        for i in row["items"]:
            if i["item"] not in TRIVIAL:
                bought[i["item"]] += i["buy_rate"] * row["n"]
                times[i["item"]] += [i["median_t"]] * max(1, int(i["n"]))
    items = sorted(({"item": k, "name": item_label(k), "rate": round(v / total, 3), "t": int(median(times[k]))} for k, v in bought.items()), key=lambda x: -x["rate"])[:40]
    # OpenDota hero id -> our hero key, for the review page (it reads matches straight from OpenDota)
    key_of = {g["name"]: k for k, g in guides.get("heroes", {}).items()}
    hero_ids = {str(r["hero_id"]): key_of[r["hero"]] for r in load("web/public/data/benchmarks/hero_role_benchmarks.json").get("rows", []) if r["hero"] in key_of}
    analysed = len(rows)
    newest = max((r["start"] for r in rows.values() if r.get("start")), default=0)
    totals = {"replays": len(index), "analysed": analysed, "draft": draft.get("matches", 0), "all": analysed + draft.get("matches", 0), "heroes": len(heroes),
              "patch": max((m["patch"] for m in index if m.get("patch")), default=""),
              "newest_match": datetime.fromtimestamp(newest, timezone.utc).strftime("%Y-%m-%d") if newest else "", "built": datetime.now(timezone.utc).strftime("%Y-%m-%d")}
    with open(os.path.join(OUT, "site.json"), "w") as f:
        json.dump({"totals": totals, "typical": {k: v for k, v in profiles.get("general", {}).items() if isinstance(v, (int, float))}, "roles": roles, "notes": notes, "bench": load("companion/benchmarks.json").get("last_hits", {}),
                   "meta": {"heroes": heroes, "items": items}, "hero_ids": hero_ids}, f, separators=(",", ":"), ensure_ascii=False)
    shutil.copyfile(os.path.join(stats.ROOT, "companion", "draft.json"), os.path.join(OUT, "draft.json"))
    print(f"wrote site.json ({os.path.getsize(os.path.join(OUT, 'site.json')) // 1024} KB): totals {totals}, roles for {len(roles)} replays, notes for {len(notes)} heroes, {len(items)} items")


if __name__ == "__main__":
    main()
