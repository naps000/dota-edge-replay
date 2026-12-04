#!/usr/bin/env python3
"""Download the lane creeps, neutral creeps, couriers, Roshan, the Tormentor and the buildings from the same public dataset as fetch_models.py and add them to
parts.json, so build-heroes.mjs can shrink them like a hero (one model each, no item parts).
usage: fetch_units.py out_dir [name ...]   (no names = all)"""
import json, os, subprocess, sys
HF = "https://huggingface.co/datasets/Sqls1/dota2-models/resolve/main"
LANE = "models/creeps/lane_creeps/creep_2021_%s/creep_2021_%s_%s"
UNITS = {f"creep_{side}_{kind}": LANE % (side, side, kind) for side in ("radiant", "dire") for kind in ("melee", "ranged", "siege")}
UNITS.update({
    "roshan": "models/creeps/roshan/roshan",
    # couriers fly for nearly the whole match, so the winged model is the one used
    "courier_radiant": "models/props_gameplay/donkey_wings", "courier_dire": "models/props_gameplay/donkey_dire_wings",
    "tower_radiant": "models/props_structures/radiant_tower002", "tower_dire": "models/props_structures/dire_tower002",
    "barracks_radiant": "models/props_structures/radiant_melee_barracks001", "barracks_dire": "models/props_structures/dire_barracks_melee001",
    "ancient_radiant": "models/props_structures/radiant_ancient001", "ancient_dire": "models/props_structures/dire_ancient_base001",
})
# the game's own trees: leafy ones for the Radiant half of the map, bare red ones for the Dire half
UNITS.update({"tree_radiant_1": "models/props_tree/tree_oak_01", "tree_radiant_2": "models/props_tree/tree_oak_02", "tree_radiant_3": "models/props_tree/tree_pine_02",
              "tree_dire_1": "models/props_tree/dire_tree004", "tree_dire_2": "models/props_tree/dire_tree007", "tree_dire_3": "models/props_tree/dire_tree008"})
# neutral creeps and the Tormentor: the game's own unit -> model table, shared with the viewer
UNITS.update(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "web", "public", "data", "unit-models.json")))["models"])
out = sys.argv[1]
parts_path = os.path.join(out, "parts.json")
parts = json.load(open(parts_path)) if os.path.exists(parts_path) else {}
for name in (sys.argv[2:] or UNITS):
    src, base = UNITS[name], os.path.basename(UNITS[name])
    os.makedirs(os.path.join(out, name), exist_ok=True)
    glb = os.path.join(out, name, base + ".glb")
    if not os.path.exists(glb) or not os.path.getsize(glb):
        r = subprocess.run(f'curl -sfL "{HF}/{src}.glb.gz" | gunzip > "{glb}"', shell=True)
        if r.returncode or not os.path.getsize(glb):
            print(f"{name}: not in the dataset at {src}; the viewer keeps its simple shape"); os.remove(glb); continue
    seq = os.path.join(out, name, base + ".sequences.json")
    if subprocess.run(["curl", "-sfL", "-o", seq, f"{HF}/{src}.sequences.json"]).returncode or not os.path.exists(seq):
        open(seq, "w").write("{}")  # a building: nothing to animate
    parts[name] = [base]
    print(name, os.path.getsize(glb))
json.dump(parts, open(parts_path, "w"), indent=1)
