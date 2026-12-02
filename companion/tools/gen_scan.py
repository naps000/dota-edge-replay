#!/usr/bin/env python3
"""Regenerate companion/scan.json: small pictures of every hero's top-bar portrait, arcana and persona looks included.

The overlay can read the ten hero portraits from a screenshot of the game's top bar, so nobody has to click the
enemy heroes in. This writes each hero's landscape portrait (the picture the top bar uses) at 48x27 pixels.

Sources: the public Dota 2 image CDN for the standard portrait, and Dotabase's copy of the game's own image files
for the alternative ones (an arcana or persona replaces the portrait: <hero>_alt1, _alt2, _persona1 ...).
Run when a hero, arcana or persona is added:  python3 companion/tools/gen_scan.py [cache dir]
Needs Pillow.
"""
import base64, io, json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CDN = "https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/%s.png"
W, H = 48, 27


ALT = "https://dotabase.dillerm.io/dota-vpk/panorama/images/heroes/npc_dota_hero_%s_%s_png.png"
VARIANTS = ["alt1", "alt2", "alt3", "persona1", "persona2"]


def fetch(url, path):
    """The picture's bytes, from the cache folder when it is there; None when the picture does not exist."""
    if path and os.path.exists(path):
        raw = open(path, "rb").read()
        return raw or None
    try:
        raw = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "dota-edge-companion/0.2"}), timeout=30).read()
    except Exception:
        raw = b""
    if path:
        open(path, "wb").write(raw)  # an empty file remembers "does not exist"
    return raw or None


def small(raw):
    src = Image.open(io.BytesIO(raw)).convert("RGBA")
    im = Image.new("RGBA", src.size, (16, 18, 22, 255))  # see-through corners sit on the dark top bar
    im.alpha_composite(src)
    return im.convert("RGB").resize((W, H), Image.LANCZOS)


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else ""
    heroes = sorted(json.load(open(os.path.join(ROOT, "abilities.json")))["heroes"])
    jobs = [(k, "", CDN % k) for k in heroes] + [(k, v, ALT % (k, v)) for k in heroes for v in VARIANTS]
    with ThreadPoolExecutor(12) as pool:
        raws = list(pool.map(lambda j: fetch(j[2], os.path.join(cache, f"{j[0]}{'_' + j[1] if j[1] else ''}.png") if cache else ""), jobs))
    out, missing, extra = {}, [], 0
    for (key, variant, _), raw in zip(jobs, raws):
        if not raw:
            if not variant:
                missing.append(key)  # a hero without a picture is simply not detected; it can still be clicked in
            continue
        try:
            pic = small(raw)
        except Exception:
            continue
        looks = out.setdefault(key, [])
        data = pic.tobytes()
        # an alternative that is the same picture again adds nothing
        if any(sum(abs(a - b) for a, b in zip(data, base64.b64decode(o))) / len(data) < 6 for o in looks):
            continue
        looks.append(base64.b64encode(data).decode())
        extra += bool(variant)
    with open(os.path.join(ROOT, "scan.json"), "w") as f:
        json.dump({"w": W, "h": H, "heroes": out}, f, separators=(",", ":"))
    print(f"wrote scan.json: {len(out)} heroes, {extra} alternative portraits" + (f", missing {missing}" if missing else ""))


if __name__ == "__main__":
    main()
