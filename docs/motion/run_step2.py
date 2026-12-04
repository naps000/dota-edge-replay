import json, subprocess, time, gzip, os, sys
B="/workspace/dota-edge-motion/parser/bin"
ids=["9112853441","9118472112","9118357346","9118336412","9118311456","9118299600"]
os.makedirs("out", exist_ok=True)
rows=[]
def run(args):
    t=time.time(); subprocess.run(args, check=True, capture_output=True); return time.time()-t
for mid in ids:
    dem=f"dl/{mid}.dem"
    tb=run([f"{B}/extract-base","-in",dem,"-out",f"out/{mid}.base.json","-match",mid,"-patch","7.42","-focus-steam",""])
    tn=run([f"{B}/extract","-in",dem,"-out",f"out/{mid}.new.json","-match",mid,"-patch","7.42","-focus-steam",""])
    same=open(f"out/{mid}.base.json","rb").read()==open(f"out/{mid}.new.json","rb").read()
    tm=run([f"{B}/extract","-motion","-motion-stats",f"out/{mid}.stats.json","-in",dem,"-out",f"out/{mid}.motion.json","-match",mid,"-patch","7.42","-focus-steam",""])
    d=json.load(open(f"out/{mid}.motion.json")); mo=d["motion"]
    raw=json.dumps(mo,separators=(",",":")).encode()
    base_c=json.dumps({k:v for k,v in d.items() if k!="motion"},separators=(",",":")).encode()
    st=json.load(open(f"out/{mid}.stats.json"))
    rows.append(dict(match=mid, end=d["meta"]["game_end_t"], same=same, t_base=round(tb,1), t_new=round(tn,1), t_motion=round(tm,1),
        block_raw=len(raw), block_gz=len(gzip.compress(raw,9)), file_gz_before=len(gzip.compress(base_c,9)),
        sections={k:len(gzip.compress(json.dumps(mo[k],separators=(",",":")).encode(),9)) for k in ("units","attacks","damage","deaths","casts")}, **st))
    print(mid, "done", flush=True)
json.dump(rows, open("step2-results.json","w"), indent=1)
