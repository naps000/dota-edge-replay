#!/usr/bin/env bash
# Build the small 3D models DOTA EDGE's replay view can use: every hero, the lane creeps, Roshan and the buildings.
#   scripts/build-all.sh <out_dir> [hero_short ...]      (no heroes named = all heroes in companion/abilities.json)
# Writes <out_dir>/<name>.glbz (gzipped glTF) and <out_dir>/manifest.json. The models are Valve's; they are built on demand and are
# never committed to this repository (see .github/workflows/models.yml, which publishes them to Blob storage).
set -euo pipefail
out=${1:?output directory}; shift || true
here=$(cd "$(dirname "$0")" && pwd); repo=$(dirname "$(dirname "$here")"); work="${WORK:-$here/.work}/models-src"
mkdir -p "$out" "$work"
[ -d "$here/node_modules" ] || (cd "$here" && npm install --silent)
heroes="$*"
[ -n "$heroes" ] || heroes=$(python3 -c "import json;print(' '.join(sorted(json.load(open('$repo/companion/abilities.json'))['heroes'])))")
python3 "$here/fetch_models.py" "$work" $heroes | grep -c . | xargs echo "hero folders fetched:"
python3 "$here/fetch_units.py" "$work" | grep -c . | xargs echo "unit models fetched:"
cd "$here"
built() { python3 -c "import json,sys;print(' '.join(k for k in json.load(open('$work/parts.json')) if k.startswith(sys.argv[1]) == (sys.argv[2]=='1')))" "$1" "$2"; }
units_creep=$(python3 -c "import json;print(' '.join(k for k in json.load(open('$work/parts.json')) if k.split('_')[0] in ('creep','courier','neutral')))")
units_tree=$(python3 -c "import json;print(' '.join(k for k in json.load(open('$work/parts.json')) if k.startswith('tree_')))")
units_big=$(python3 -c "import json;print(' '.join(k for k in json.load(open('$work/parts.json')) if k in ('roshan','tormentor') or (k.split('_')[0] in ('tower','barracks','ancient') and k.split('_')[-1] in ('radiant','dire'))))")
have=$(python3 -c "import json;p=json.load(open('$work/parts.json'));print(' '.join(h for h in '$heroes'.split() if h in p))")
[ -z "$have" ] || node build-heroes.mjs "$work" "$out" $have > "$out/.heroes.log" 2>&1 || { tail -5 "$out/.heroes.log"; exit 1; }
[ -z "$units_creep" ] || TRIS=900 TEX=128 node build-heroes.mjs "$work" "$out" $units_creep > "$out/.creeps.log" 2>&1 || { tail -5 "$out/.creeps.log"; exit 1; }
[ -z "$units_tree" ] || TRIS=500 TEX=256 node build-heroes.mjs "$work" "$out" $units_tree > "$out/.trees.log" 2>&1 || { tail -5 "$out/.trees.log"; exit 1; }
[ -z "$units_big" ] || TRIS=2200 TEX=256 node build-heroes.mjs "$work" "$out" $units_big > "$out/.big.log" 2>&1 || { tail -5 "$out/.big.log"; exit 1; }
rm -f "$out"/report.*.json "$out"/.*.log
# stored gzipped under a neutral name (.glbz): the viewer inflates them, so no host has to compress them
for f in "$out"/*.glb; do gzip -9 -c "$f" > "${f}z"; rm "$f"; done
python3 - "$out" <<'PY'
import json, os, sys
out = sys.argv[1]
names = sorted(f[:-5] for f in os.listdir(out) if f.endswith(".glbz"))
# a unit is Roshan, a creep, or anything owned by a side; ancient_apparition is a hero
unit = lambda n: n in ("roshan", "tormentor") or n.startswith(("creep_", "neutral_", "tree_")) or n.split("_")[-1] in ("radiant", "dire")
m = {"heroes": [n for n in names if not unit(n)], "units": [n for n in names if unit(n)], "bytes": sum(os.path.getsize(os.path.join(out, n + ".glbz")) for n in names)}
json.dump(m, open(os.path.join(out, "manifest.json"), "w"))
print(f"{len(m['heroes'])} heroes, {len(m['units'])} units, {m['bytes'] / 1e6:.1f} MB in {out}")
PY
