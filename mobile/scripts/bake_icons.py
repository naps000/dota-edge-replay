#!/usr/bin/env python3
"""Download the ability/item/hero pictures a match uses from Valve's CDN once and store small WebPs next to it,
so the phone never pulls Valve's full-size PNGs (some are 2 MB).
usage: bake_icons.py match.dat out_icons_dir"""
import gzip, json, sys, os, io, urllib.request
from PIL import Image
CDN = "https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react"
d = json.loads(gzip.open(sys.argv[1]).read())
out = sys.argv[2]
os.makedirs(f"{out}/ab", exist_ok=True); os.makedirs(f"{out}/it", exist_ok=True)
def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=30) as r:
        return Image.open(io.BytesIO(r.read())).convert("RGBA")
items = set(n for n, v in d["names"].items() if v["k"] == "i")
for inv in d["inventory"]:
    for c in inv: items.update(x for x in c["items"] if x)
abils = set(n for n, v in d["names"].items() if v["k"] == "a")
done = miss = 0
for kind, names, size in (("ab", abils, (56, 56)), ("it", items, (66, 48))):
    for n in sorted(names):
        f = f"{out}/{kind}/{n}.webp"
        if os.path.exists(f): continue
        try:
            im = get(f"{CDN}/{'abilities' if kind == 'ab' else 'items'}/{n}.png")
            im.resize(size, Image.LANCZOS).save(f, quality=80); done += 1
        except Exception as e:
            miss += 1
for h in d["hero_meta"]:
    s = h["short"]
    if not os.path.exists(f"{out}/{s}.webp"):
        get(f"{CDN}/heroes/icons/{s}.png").save(f"{out}/{s}.webp", quality=85)
    if not os.path.exists(f"{out}/{s}_p.webp"):
        get(f"{CDN}/heroes/{s}.png").convert("RGB").resize((128, 72), Image.LANCZOS).save(f"{out}/{s}_p.webp", quality=78)
print(f"icons: {done} new, {miss} missing on CDN")
