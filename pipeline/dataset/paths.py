"""Where the dataset lives. Scripts run either from <repo>/pipeline/dataset or from a standalone data checkout's tools/.
DOTA_EDGE_DATA: data folder (raw/, derived/, logs/; never committed). Default: ../dota-edge-data next to the repo.
DOTA_EDGE_REPO: the dota-edge-replay checkout (for web/public/data). Default: the repo containing this file."""
import os
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get("DOTA_EDGE_REPO") or os.path.dirname(os.path.dirname(HERE))
ROOT = os.environ.get("DOTA_EDGE_DATA") or os.path.join(os.path.dirname(REPO), "dota-edge-data")
WEB_DATA = os.path.join(REPO, "web", "public", "data")
