#!/usr/bin/env bash
# Add one replay to the mobile viewer.
#   scripts/add-match.sh <match_id> [focus_steam_id64]
# Needs: go, python3 (+Pillow), node. Works from any network that can reach Valve's replay CDN
# (or falls back to ReDota's public HTTPS proxy). Valve keeps replays for about 1-2 weeks.
# Output goes to public/$VITE_ASSET_BASE (git-ignored): m/<id>.dat, icons, models/<hero>.glb, m/index.json.
set -euo pipefail
id=${1:?match id}; focus=${2:-0}   # no default account: pass your own steam id64 to mark your hero
here=$(cd "$(dirname "$0")" && pwd); app=$(dirname "$here"); repo=$(dirname "$app")
base=$(grep -E '^VITE_ASSET_BASE=' "$app/.env.local" | cut -d= -f2)
out="$app/public$base"; work="${WORK:-$app/.work}"; mkdir -p "$out/m" "$out/icons" "$out/models" "$work"

echo "1/6 OpenDota lookup"
curl -sf "https://api.opendota.com/api/matches/$id" -o "$work/od_$id.json"
if ! python3 -c "import json,sys;d=json.load(open(sys.argv[1]));sys.exit(0 if d.get('replay_salt') else 1)" "$work/od_$id.json"; then
  echo "   no replay salt yet; asking OpenDota to parse (takes a few minutes), then re-run"; curl -sf -X POST "https://api.opendota.com/api/request/$id" >/dev/null; exit 2
fi
for c in heroes abilities items hero_abilities; do [ -s "$work/od_$c.json" ] || curl -sf "https://api.opendota.com/api/constants/$c" -o "$work/od_$c.json"; done
cp "$work/od_$id.json" "$work/od_match.json"

echo "2/6 replay download"
if [ ! -s "$work/$id.dem" ]; then
  url=$(python3 -c "import json,sys;d=json.load(open(sys.argv[1]));print(f\"http://replay{d['cluster']}.valve.net/570/{d['match_id']}_{d['replay_salt']}.dem.bz2\")" "$work/od_$id.json")
  curl -sf -o "$work/$id.dem.compressed" "$url" || curl -sSf -o "$work/$id.dem.compressed" "https://redota.timkurvers.workers.dev/?replay=$url"
  (cd "$repo/parser" && go run ./cmd/decompress "$work/$id.dem.compressed" "$work/$id.dem")
fi

echo "3/6 parse (manta, heroes at 3 Hz)"
(cd "$repo/parser" && go run ./cmd/extract -in "$work/$id.dem" -out "$work/$id.json" -match "$id" -focus-steam "$focus" -hero-every 10 -facing)

echo "4/6 match file"
python3 "$here/build_match.py" "$work/$id.json" "$work/od_match.json" "$work" "$out/m/$id.dat"

echo "5/6 icons"
python3 "$here/bake_icons.py" "$out/m/$id.dat" "$out/icons"

echo "6/6 hero models (only heroes not built yet)"
need=$(python3 - "$out/m/$id.dat" "$out/models" <<'PY'
import gzip, json, os, sys
d = json.loads(gzip.open(sys.argv[1]).read())
print(" ".join(h["short"] for h in d["hero_meta"] if not os.path.exists(os.path.join(sys.argv[2], h["short"] + ".glb"))))
PY
)
if [ -n "$need" ]; then
  [ -d "$here/node_modules" ] || (cd "$here" && npm install --silent)
  python3 "$here/fetch_models.py" "$work/models-src" $need
  (cd "$here" && node build-heroes.mjs "$work/models-src" "$out/models" $need)
  mv "$out"/models/report.*.json "$work"/ 2>/dev/null || true
fi
for f in "$out"/models/*.glb; do [ -s "${f%.glb}.glbz" ] || gzip -9 -c "$f" > "${f%.glb}.glbz"; done

python3 - "$out/m" "$id" <<'PY'
import gzip, json, os, sys
mdir, mid = sys.argv[1], sys.argv[2]
idx_path = os.path.join(mdir, "index.json")
idx = json.load(open(idx_path)) if os.path.exists(idx_path) else []
d = json.loads(gzip.open(os.path.join(mdir, mid + ".dat")).read())
od = d["od"]; f = d["hero_meta"][d["meta"]["focus_slot"]] if d["meta"].get("focus_slot", -1) >= 0 else None
label = f"{mid} · {f['dname'] if f else ''} · {'Radiant' if od['radiant_win'] else 'Dire'} won {max(od['radiant_score'], od['dire_score'])}–{min(od['radiant_score'], od['dire_score'])}"
idx = [x for x in idx if x["id"] != mid] + [{"id": mid, "label": label}]
json.dump(idx, open(idx_path, "w"))
print("added", label)
PY
echo "done. build + deploy: npm run build && scripts/deploy.sh"
