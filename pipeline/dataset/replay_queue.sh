#!/bin/sh
# Resumable replay queue: each step skips matches already in derived/replays3; failures are recorded and not retried.
# Usage: sh tools/replay_queue.sh   (rerun any time; extend counts to grow the sample)
cd "$(dirname "$0")"
python3 -u build_replays3.py sample immortal ${IMM:-170}
python3 -u build_replays3.py sample divine ${DIV:-90}
python3 convert_timelines.py | tail -3
