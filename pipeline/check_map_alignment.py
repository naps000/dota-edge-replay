#!/usr/bin/env python3
"""Overlay replay building/objective coordinates on a backdrop image to check calibration.

Usage: python3 pipeline/check_map_alignment.py <match_id> [backdrop_id] [out.png]
Keep x0/y0/w/h in sync with web/src/lib/maps.ts when adding a backdrop for a new patch.
Requires Pillow.
"""
import gzip, json, os, sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKDROPS = {
    "7.40": {"src": "web/public/maps/7.40/map.webp", "x0": -19134 / 2 - 0.012 * 19134, "y0": -19134 / 2 + 0.003 * 19134, "w": 19134, "h": 19134},
    "7.42": {"src": "web/public/maps/7.42/map.webp", "x0": -9990, "y0": 10127 - 4096 * 5.1015, "w": 4096 * 4.878, "h": 4096 * 5.1015},
}
COL = {"tower": "cyan", "barracks": "blue", "ancient": "magenta", "fountain": "white", "outpost": "yellow", "twin_gate": "violet",
       "lotus_pool": "pink", "wisdom_shrine": "deepskyblue", "watcher": "white", "neutral_camp": "gold", "marker": "red"}


def main():
    mid = sys.argv[1]
    bd = BACKDROPS[sys.argv[2] if len(sys.argv) > 2 else "7.42"]
    out = sys.argv[3] if len(sys.argv) > 3 else f"align_{mid}.png"
    d = json.load(gzip.open(os.path.join(ROOT, "web/public/data/matches", f"{mid}.json.gz"), "rt"))
    im = Image.open(os.path.join(ROOT, bd["src"])).convert("RGB")
    W = im.size[0]
    dr = ImageDraw.Draw(im)
    for s in d["static"]:
        if s["kind"] not in COL:
            continue
        x = (s["x"] - bd["x0"]) / bd["w"] * im.size[0]
        y = im.size[1] - (s["y"] - bd["y0"]) / bd["h"] * im.size[1]
        r = max(4, W // 250)
        dr.ellipse([x - r, y - r, x + r, y + r], outline=COL[s["kind"]], width=max(2, W // 700))
    im.save(out)
    print("wrote", out)


if __name__ == "__main__":
    main()
