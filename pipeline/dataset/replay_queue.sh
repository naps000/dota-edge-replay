#!/bin/sh
# Resumable replay queue. Each step skips matches already in derived/replays3; failures are recorded and not retried unless listed again.
# Usage:
#   sh replay_queue.sh                         # batch-2 style: sample immortal/divine by offlane focus (IMM=/DIV=)
#   python3 build_replays3.py ids <ids.json>   # batch 3+: extract a list of match ids (carry/mid / thin-hero selection)
# After downloads: convert_timelines.py, then upload_blob.mjs, then publish_index.py --urls, then
#   python3 build_stats_from_replays.py && python3 ../check_data.py --dir $DOTA_EDGE_DATA/derived/detl
cd "$(dirname "$0")/../.."
# Honour DOTA_EDGE_DATA; the dataset tools live in this folder when run from the repo.
if [ -n "$B3_IDS" ]; then
  python3 -u pipeline/dataset/build_replays3.py ids "$B3_IDS"
else
  # These scripts are also in $DOTA_EDGE_DATA/tools; prefer that tree when present.
  ROOT="${DOTA_EDGE_DATA:-$(dirname "$PWD")/dota-edge-data}"
  cd "$ROOT"
  python3 -u tools/build_replays3.py sample immortal ${IMM:-170}
  python3 -u tools/build_replays3.py sample divine ${DIV:-90}
fi
