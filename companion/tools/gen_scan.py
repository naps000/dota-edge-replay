#!/usr/bin/env python3
"""Regenerate companion/scan.json: a small picture of every hero's top-bar portrait.

The overlay can read the ten hero portraits from a screenshot of the game's top bar, so nobody has to click the
enemy heroes in. This writes each hero's landscape portrait (the picture the top bar uses) at 48x27 pixels.

Source: the public Dota 2 image CDN. Run when a hero is added:  python3 companion/tools/gen_scan.py [cache dir]
Needs Pillow.
"""
import base64, io, json, os, sys, urllib.request
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CDN = "https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/%s.png"
W, H = 48, 27


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else ""
    heroes = json.load(open(os.path.join(ROOT, "abilities.json")))["heroes"]
    out, missing = {}, []
    for key in sorted(heroes):
        path = os.path.join(cache, key + ".png") if cache else ""
        try:
            if path and os.path.exists(path):
                raw = open(path, "rb").read()
            else:
                raw = urllib.request.urlopen(urllib.request.Request(CDN % key, headers={"User-Agent": "dota-edge-companion/0.2"}), timeout=30).read()
                if path:
                    open(path, "wb").write(raw)
            src = Image.open(io.BytesIO(raw)).convert("RGBA")
            im = Image.new("RGBA", src.size, (16, 18, 22, 255))  # see-through corners sit on the dark top bar
            im.alpha_composite(src)
            im = im.convert("RGB").resize((W, H), Image.LANCZOS)
            out[key] = base64.b64encode(im.tobytes()).decode()
        except Exception as e:  # a hero without a picture is simply not detected; it can still be clicked in
            missing.append(f"{key}: {e}")
    with open(os.path.join(ROOT, "scan.json"), "w") as f:
        json.dump({"w": W, "h": H, "heroes": out}, f, separators=(",", ":"))
    print(f"wrote scan.json: {len(out)} portraits" + (f", missing {missing}" if missing else ""))


if __name__ == "__main__":
    main()
