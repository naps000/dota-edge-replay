#!/usr/bin/env bash
# DOTA EDGE daily replay ingest. Idempotent and resumable: safe to rerun after an interruption or a failed push.
#
#   bash pipeline/dataset/daily_ingest.sh            # about 100 new replays
#   DAILY_N=30 bash pipeline/dataset/daily_ingest.sh # smaller run
#
# What it does (all output is also appended to $DOTA_EDGE_DATA/logs/daily_YYYYMMDD.log):
#   1. sync a dedicated clone of the repo ($DOTA_EDGE_DATA/daily_repo, never your working checkout) with origin/main
#   2. daily_select.py   pick about DAILY_N new 7.42a pro / Immortal / Divine matches not in the index, least-sampled heroes first
#   3. build_replays3.py download (direct, then the ReDota relay with retries), parse with the Manta extractor, delete the .dem files
#   4. convert_timelines.py   DETL v2 core + creeps, round trip verified
#   5. upload_blob.mjs        Vercel Blob (skips keys already uploaded)
#   6. features.py + publish_index.py   benchmarks and web/public/data/index.json
#   7. build_stats_from_replays.py, stats.py, profiles.py, builds.py, guides.py, site_data.py, dataset_log.py   derived data
#   8. check_data.py
#   9. commit as naps000 and push to main with a normal push (git pull --rebase first, never force).
#      If the rebase conflicts the run stops, leaves the commit local and says so in the log: nothing is overwritten.
# A lockfile makes a second run exit cleanly while one is in progress.
#
# Environment (all optional):
#   DAILY_N            target new replays (default 100)         PRO_MAX    max pro matches among them (default 10)
#   MAX_RUN_MIN        stop downloading after this many minutes (default 110)
#   DOTA_EDGE_DATA     dataset workspace (default /workspace/dota-edge-data)
#   BLOB_TOKEN_FILE    default /workspace/secrets/blob_token (read, never printed)
#   NO_PUSH=1          do everything except the push     SKIP_DRAFT is the default: draft.json is not derived from replays
#   OD_DAY_FLOOR       stop calling OpenDota when this many requests are left today (default 700)
set -uo pipefail

DATA="${DOTA_EDGE_DATA:-/workspace/dota-edge-data}"
CLONE="$DATA/daily_repo"
REMOTE="https://github.com/naps000/dota-edge-replay.git"
BLOB_BASE="${BLOB_BASE_URL:-https://ywuao49dfdwlnfhh.public.blob.vercel-storage.com/}"
TOKEN_FILE="${BLOB_TOKEN_FILE:-/workspace/secrets/blob_token}"
DAY="${DAILY_DATE:-$(date +%Y%m%d)}"   # DAILY_DATE: rerun an earlier day (resumes that day's selection)
LOG="$DATA/logs/daily_$DAY.log"
START=$(date +%s)
export DAILY_N="${DAILY_N:-100}" PRO_MAX="${PRO_MAX:-10}" DAILY_DATE="$DAY"
export DOTA_EDGE_DATA="$DATA" DOTA_EDGE_REPO="$CLONE" DOTA_EDGE_BIN="$DATA/bin_daily" PYTHONDONTWRITEBYTECODE=1
export DAILY_DEADLINE=$((START + ${MAX_RUN_MIN:-110} * 60))
PY="$DATA/.venv/bin/python"; [ -x "$PY" ] || PY=python3
mkdir -p "$DATA/logs"

# ---- lock: a second run exits cleanly; the lock is released by the kernel if this process dies ----
exec 9>"$DATA/.daily_ingest.lock"
if ! flock -n 9; then
  echo "DAILY INGEST $(date +%F): skipped, another run is in progress" | tee -a "$LOG"; exit 0
fi

exec > >(tee -a "$LOG") 2>&1
say() { echo "[$(date +%H:%M:%S)] $*"; }
ADDED=0; TOTAL=0; FAILS=0; STATUS="started"
finish() {
  local rc=$? mins=$(( ($(date +%s) - START) / 60 ))
  echo "DAILY INGEST $(date +%F): added=$ADDED total=$TOTAL failures=$FAILS time=${mins}m status=$STATUS"
  exit $rc
}
trap finish EXIT
die() { STATUS="$1"; say "ERROR: $2"; exit "${3:-1}"; }
say "daily ingest start: N=$DAILY_N, deadline $(date -d "@$DAILY_DEADLINE" +%H:%M), data=$DATA, log=$LOG"

# ---- 0. tools: parser binaries from the clone's parser/, token, node module ----
[ -r "$TOKEN_FILE" ] || die "no-token" "Blob token file $TOKEN_FILE not readable"
BLOB_READ_WRITE_TOKEN="$(tr -d '\n\r ' < "$TOKEN_FILE")"; export BLOB_READ_WRITE_TOKEN
[ -n "$BLOB_READ_WRITE_TOKEN" ] || die "no-token" "empty Blob token"

# ---- 1. sync the dedicated clone ----
if [ ! -d "$CLONE/.git" ]; then
  say "cloning $REMOTE -> $CLONE"; git clone -q "$REMOTE" "$CLONE" || die "clone-failed" "git clone failed"
fi
cd "$CLONE" || die "no-clone" "cannot enter $CLONE"
git config user.name naps000; git config user.email 261285276+naps000@users.noreply.github.com
git checkout -q main || die "git-failed" "cannot check out main in $CLONE"
git fetch -q origin || die "git-failed" "git fetch failed"
AHEAD=$(git rev-list --count origin/main..main)
if [ "$AHEAD" -gt 0 ]; then
  say "$AHEAD unpushed commit(s) from an earlier run: rebasing them on origin/main"
  git reset -q --hard HEAD   # generated, uncommitted files are rebuilt below
  git pull -q --rebase origin main || { git rebase --abort 2>/dev/null; STATUS="push-conflict-pending"; die "$STATUS" "rebase of the unpushed daily commit conflicts with origin/main; resolve by hand in $CLONE (nothing was overwritten)" 4; }
else
  git reset -q --hard origin/main || die "git-failed" "cannot reset to origin/main"
fi
BEFORE=$(git rev-parse HEAD)
if [ -z "${DAILY_REEXEC:-}" ] && ! cmp -s "$CLONE/pipeline/dataset/daily_ingest.sh" "$0"; then
  say "script updated on main: restarting with the new copy"; export DAILY_REEXEC=1; exec 9>&-
  exec bash "$CLONE/pipeline/dataset/daily_ingest.sh"
fi
ln -sfn "$DATA/tools/blob/node_modules" "$CLONE/pipeline/dataset/node_modules"   # @vercel/blob, kept out of git
[ -d "$CLONE/pipeline/dataset/node_modules/@vercel/blob" ] || die "no-node-module" "@vercel/blob missing: cd $DATA/tools/blob && npm install"
mkdir -p "$DOTA_EDGE_BIN"
(cd "$CLONE/parser" && go build -o "$DOTA_EDGE_BIN/extract" ./cmd/extract && go build -o "$DOTA_EDGE_BIN/decompress" ./cmd/decompress) || die "parser-build-failed" "go build of the replay parser failed"
N_BEFORE=$("$PY" -c "import json;print(len(json.load(open('web/public/data/index.json'))['matches']))")
say "index has $N_BEFORE replays at $(git rev-parse --short HEAD)"

step() { local name="$1"; shift; say "== $name"; "$@" || die "failed:$name" "$name failed (rerun is safe; it resumes)"; }

if [ "$AHEAD" -eq 0 ]; then
  # ---- 2-3. select, download, parse ----
  step select "$PY" -u pipeline/dataset/daily_select.py
  IDS="$DATA/derived/daily/$DAY.json"
  "$PY" -c "import json;json.dump(json.load(open('$IDS'))['ids'], open('$DATA/derived/daily/${DAY}_ids.json','w'))"
  say "== download + parse ($(wc -c < "$DATA/derived/daily/${DAY}_ids.json") bytes of ids)"
  "$PY" -u pipeline/dataset/build_replays3.py ids "$DATA/derived/daily/${DAY}_ids.json" || say "WARN: build_replays3 exited non-zero (continuing with what was built)"
  rm -f "$DATA"/replays_cache/*.dem "$DATA"/replays_cache/*.dem.compressed "$DATA"/replays_cache/*.part "$DATA"/replays_cache/*.extract.json 2>/dev/null
  FAILF="$DATA/derived/replays3/failures_${DAY}_ids.json"; [ -f "$FAILF" ] || FAILF="$DATA/derived/replays3/failures_${DAY}.json"
  FAILS=$("$PY" -c "import json,os;print(len(json.load(open('$FAILF'))) if os.path.exists('$FAILF') else 0)")
  # ---- 4-5. DETL, Blob ----
  step convert "$PY" -u pipeline/dataset/convert_timelines.py
  step upload node pipeline/dataset/upload_blob.mjs "$DATA/derived/detl" timelines/v2/ "$DATA/derived/blob_urls.json"
  # ---- 6. benchmarks + index ----
  step features "$PY" -u pipeline/dataset/features.py
  step publish "$PY" -u pipeline/dataset/publish_index.py --base "$BLOB_BASE" --urls "$DATA/derived/blob_urls.json"
  # ---- 7. derived data that depends on the replay set (same order as .github/workflows/ingest.yml; draft.py is left out on purpose) ----
  step stats-lines "$PY" -u pipeline/dataset/build_stats_from_replays.py
  step relabel-stats "$PY" -u pipeline/dataset/relabel_stats.py
  step benchmarks-companion "$PY" -u pipeline/stats.py --benchmarks
  step profiles "$PY" -u pipeline/profiles.py
  step builds "$PY" -u pipeline/builds.py
  step guides "$PY" -u pipeline/guides.py
  step site-data "$PY" -u pipeline/site_data.py
  step dataset-log "$PY" -u pipeline/dataset_log.py
  # ---- 8. check ----
  step check "$PY" -u pipeline/check_data.py
  # the Blob files really are readable: fetch one of the new timelines back and decode it
  "$PY" - <<'PYEOF' || die "failed:blob-readback" "a new timeline could not be read back from Blob"
import json, sys, urllib.request
sys.path.insert(0, "pipeline/dataset"); import timeline_codec as T
import subprocess
old = {m["match_id"] for m in json.loads(subprocess.check_output(["git", "show", "HEAD:web/public/data/index.json"]))["matches"]}
cur = json.load(open("web/public/data/index.json"))["matches"]
new = [m for m in cur if m["match_id"] not in old]
if new:
    m = new[0]; get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read()
    d = T.decode(get(m["core"]), get(m["creeps"])); print("blob readback ok:", m["match_id"], len(d["heroes"]), "heroes")
PYEOF
fi

# ---- 9. commit + push ----
N_AFTER=$("$PY" -c "import json;print(len(json.load(open('web/public/data/index.json'))['matches']))")
TOTAL=$N_AFTER; ADDED=$(( N_AFTER - N_BEFORE ))
if [ "$AHEAD" -gt 0 ]; then
  ADDED=$(git log origin/main..main --format=%s | sed -n 's/.*+\([0-9]*\) (total.*/\1/p' | paste -sd+ | bc 2>/dev/null || echo 0); TOTAL=$N_AFTER
fi
git add web/public/data data/stats companion/benchmarks.json companion/profiles.json companion/builds.json companion/draft.json companion/guides.json
if git diff --cached --quiet; then
  [ "$AHEAD" -gt 0 ] || { STATUS="nothing-to-commit"; say "no changes to commit"; exit 0; }
else
  git commit -q -m "Daily replay ingest: +$ADDED (total $TOTAL)" -m "Added by pipeline/dataset/daily_ingest.sh: new 7.42a pro / Immortal / Divine replays chosen to fill the least-sampled heroes and positions; timelines are on Vercel Blob. Failures this run: $FAILS." || die "commit-failed" "git commit failed"
  say "committed $(git rev-parse --short HEAD): Daily replay ingest: +$ADDED (total $TOTAL)"
fi
if [ -n "${NO_PUSH:-}" ]; then STATUS="committed-not-pushed (NO_PUSH)"; exit 0; fi
for attempt in 1 2 3; do
  git fetch -q origin || die "git-failed" "git fetch failed"
  if ! git rebase -q origin/main; then
    git rebase --abort 2>/dev/null; STATUS="push-conflict"
    die "$STATUS" "rebase onto origin/main conflicts (someone else changed the same data files). The daily commit is kept locally in $CLONE; nothing was overwritten or force-pushed. Resolve by hand, then rerun this script to push it." 4
  fi
  if git push -q origin main; then STATUS="pushed"; say "pushed $(git rev-parse --short HEAD) to origin/main"; exit 0; fi
  say "push rejected (attempt $attempt), refetching"; sleep 5
done
STATUS="push-failed"; die "$STATUS" "push failed 3 times; commit kept locally in $CLONE" 4
