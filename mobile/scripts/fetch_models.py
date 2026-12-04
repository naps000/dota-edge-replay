#!/usr/bin/env python3
"""Download the base model + default item parts for some heroes from the public Sqls1/dota2-models
dataset on Hugging Face (glTF exports made with ValveResourceFormat) and write parts.json for build-heroes.mjs.
usage: fetch_models.py out_dir hero_short [hero_short ...]   (hero_short = npc name without npc_dota_hero_)"""
import json, os, re, sys, subprocess, urllib.request
HF = "https://huggingface.co/datasets/Sqls1/dota2-models/resolve/main"
# model folders whose name differs from the hero's internal name
ALIAS = {"riki": "rikimaru", "witch_doctor": "witchdoctor", "gyrocopter": "gyro", "shadow_shaman": "shadowshaman",
         "nevermore": "shadow_fiend", "skeleton_king": "wraith_king", "zuus": "zeus", "doom_bringer": "doom",
         "vengefulspirit": "vengeful", "drow_ranger": "drow", "templar_assassin": "lanaya", "night_stalker": "nightstalker",
         "nyx_assassin": "nerubian_assassin", "tusk": "tuskarr", "bloodseeker": "blood_seeker", "treant": "treant_protector",
         "winter_wyvern": "winterwyvern", "tiny": "tiny_01", "naga_siren": "siren", "largo": "bard"}
# base models whose file name follows none of the usual patterns (Largo is filed as "bard" with a "bard_frog_" prefix)
BASE = {"largo": "bard_frog_base"}
# default item parts bigger than the usual size cap that the hero would look naked without
EXTRA = {"largo": ["bard_frog_lowerbody", "bard_frog_sandal", "bard_frog_upperbody", "bard_frog_weapon"]}
SKIP = re.compile(r"arcana|persona|_fx|fx_|deathsim|ward|_lod|lod_|_old|_alt|statue|debris|pedestal|refit|effigy|immortal|loadout|_ice|summon|illusion|spirit_bear|/mesh/")
files = json.load(urllib.request.urlopen(f"{HF}/files.json", timeout=60))["files"]
out = sys.argv[1]
parts_path = os.path.join(out, "parts.json")
parts = json.load(open(parts_path)) if os.path.exists(parts_path) else {}
for short in sys.argv[2:]:
    folder = ALIAS.get(short, short)
    pre = f"models/heroes/{folder}/"
    glbs = {p[len(pre):-4]: s for p, s in files if p.startswith(pre) and p.endswith(".glb") and "/" not in p[len(pre):]}
    base = next((b for b in (BASE.get(short, ""), folder, short, folder + "_base", short + "_base", folder + "_v2") if b in glbs), None)
    if not base:
        print(f"{short}: no model folder found (tried {folder}); viewer will use a placeholder"); continue
    # default item parts are small separate meshes; skip big ones (summons, alternate bodies, previews)
    keep = [base] + sorted(n for n, s in glbs.items() if n != base and s < 900_000 and not SKIP.search(n) and "previs" not in n)
    keep += [n for n in EXTRA.get(short, []) if n in glbs and n not in keep]
    os.makedirs(os.path.join(out, short), exist_ok=True)
    for n in keep:
        f = os.path.join(out, short, n + ".glb")
        if not os.path.exists(f):
            subprocess.run(f'curl -sfL "{HF}/{pre}{n}.glb.gz" | gunzip > "{f}"', shell=True, check=True)
    subprocess.run(["curl", "-sfL", "-o", os.path.join(out, short, base + ".sequences.json"), f"{HF}/{pre}{base}.sequences.json"], check=True)
    parts[short] = keep
    print(short, keep)
json.dump(parts, open(parts_path, "w"), indent=1)
