"""Decode the motion.paths block independently and compare hero positions with the base timeline's hero frames
(same match file). Usage: python check_paths.py out/<match>.json"""
import json, sys, numpy as np
d = json.load(open(sys.argv[1])); mo = d["motion"]; P = mo["paths"]["cols"]; U = mo["units"]
runs, ki, yi = [], 0, 0
t0s = np.cumsum(P["t0"])
for r in range(len(P["unit"])):
    n, yn, q = P["n"][r], P["yn"][r], P["q"][r]
    t = t0s[r] + np.cumsum(P["dt"][ki:ki + n]); x = np.cumsum(P["x"][ki:ki + n]) * q; y = np.cumsum(P["y"][ki:ki + n]) * q
    yt = t0s[r] + np.cumsum(P["yt"][yi:yi + yn]); yb = np.cumsum(P["yaw"][yi:yi + yn]) % 256
    ki += n; yi += yn
    runs.append((P["unit"][r], t, x, y, yt, yb))
assert ki == len(P["dt"]) and yi == len(P["yt"])
F = d["frames"]; ft = np.round(np.array(F["t"]) * 30)
errs = []
for h, H in enumerate(F["heroes"]):
    us = [i for i in range(len(U["slot"])) if U["slot"][i] == h and U["kind"][i] == 0]
    for (u, t, x, y, _, _) in runs:
        if u not in us or len(t) < 2: continue
        m = (ft >= t[0]) & (ft <= t[-1])
        px, py = np.interp(ft[m], t, x), np.interp(ft[m], t, y)
        bx, by = np.cumsum(H["x"])[m], np.cumsum(H["y"])[m]
        errs += list(np.hypot(px - bx, py - by))
e = np.array(errs)
print("over 100 units:", int((np.array(errs) > 100).sum()))
print("runs", len(runs), "hero frames compared", len(e), "median %.1f p90 %.1f p99 %.1f max %.0f" % (np.median(e), np.percentile(e, 90), np.percentile(e, 99), e.max()))
