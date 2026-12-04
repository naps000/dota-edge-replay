"""Step 3 measurements: byte-identity of the default output, sizes before / after in the stored encoding (DETL v2:
zstd-19 per column, numpy-narrowed, byte-shuffled) and gzip JSON, and the motion stats, for each variant.
Run from the data dir with the codec venv: python run_step3.py [match ...]"""
import json, subprocess, time, gzip, os, sys, struct
import numpy as np, zstandard as zstd
sys.path.insert(0, "/workspace/dota-edge-motion/pipeline/dataset")
import timeline_codec as T

B = "/workspace/dota-edge-motion/parser/bin"
ids = sys.argv[1:] or ["9112853441", "9118472112", "9118357346", "9118336412", "9118311456", "9118299600"]
VARIANTS = {"full_damage": ["-motion-full-damage"], "hits": [], "near2500": ["-motion-near", "2500"], "near1500": ["-motion-near", "1500"]}
C = zstd.ZstdCompressor(level=19)

def col_bytes(a):
    a = T._narrow(np.asarray(a, dtype=np.int64)) if len(a) else np.zeros(0, np.int8)
    plain = len(C.compress(a.tobytes()))
    if a.itemsize > 1:
        sh = len(C.compress(a.view(np.uint8).reshape(-1, a.itemsize).T.tobytes()))
        return min(plain, sh)
    return plain

def motion_detl(mo):
    """prototype of a third DETL file (motion.detl): header = zstd JSON of the small parts, every column its own blob"""
    sec, hdr = {}, {}
    for k, v in mo.items():
        if isinstance(v, dict) and isinstance(v.get("cols", v), dict) and k != "tolerance":
            cols = v.get("cols", v)
            sec[k] = sum(col_bytes(c) + 40 for c in cols.values())  # ~40 bytes of section metadata each
            hdr[k] = {kk: vv for kk, vv in v.items() if kk != "cols"} if "cols" in v else {}
        else:
            hdr[k] = v
    sec["header"] = len(C.compress(json.dumps(hdr, separators=(",", ":")).encode()))
    return sec

def run(args):
    t = time.time(); subprocess.run(args, check=True, capture_output=True); return time.time() - t

if __name__ == "__main__":
    rows = []
    for mid in ids:
        dem = f"dl/{mid}.dem"; common = ["-in", dem, "-match", mid, "-patch", "7.42", "-focus-steam", ""]
        tb = run([f"{B}/extract-base", "-out", f"out/{mid}.base.json"] + common)
        tn = run([f"{B}/extract", "-out", f"out/{mid}.new.json"] + common)
        same = open(f"out/{mid}.base.json", "rb").read() == open(f"out/{mid}.new.json", "rb").read()
        base = json.load(open(f"out/{mid}.base.json"))
        core, creeps = T.encode_core(base), T.encode_creeps(base); T.verify(base, core, creeps)
        base_json = json.dumps(base, separators=(",", ":")).encode()
        r = dict(match=mid, end=base["meta"]["game_end_t"], same=same, t_base=round(tb, 1), t_new=round(tn, 1),
                 before_detl=len(core) + len(creeps), before_core=len(core), before_creeps=len(creeps), before_gz=len(gzip.compress(base_json, 9)), v={})
        for name, extra in VARIANTS.items():
            tm = run([f"{B}/extract", "-motion", "-motion-stats", f"out/{mid}.{name}.stats.json", "-out", f"out/{mid}.{name}.json"] + extra + common)
            mo = json.load(open(f"out/{mid}.{name}.json"))["motion"]
            raw = json.dumps(mo, separators=(",", ":")).encode()
            sec = motion_detl(mo)
            st = json.load(open(f"out/{mid}.{name}.stats.json"))
            r["v"][name] = dict(t_motion=round(tm, 1), motion_detl=sum(sec.values()), sections_detl=sec, motion_gz=len(gzip.compress(raw, 9)),
                                sections_gz={k: len(gzip.compress(json.dumps(v, separators=(",", ":")).encode(), 9)) for k, v in mo.items() if isinstance(v, dict)},
                                total_detl=r["before_detl"] + sum(sec.values()), stats=st)
            os.remove(f"out/{mid}.{name}.json") if name != "hits" else None
        rows.append(r)
        print(mid, "done", same, r["before_detl"], {k: v["total_detl"] for k, v in r["v"].items()}, flush=True)
    json.dump(rows, open("step3-results.json" if len(sys.argv) == 1 else "step3-partial.json", "w"), indent=1)
