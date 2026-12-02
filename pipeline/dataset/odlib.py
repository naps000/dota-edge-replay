"""Shared OpenDota client: polite rate limiting (<=1 req/1.1s), retries, manifest logging."""
import json, os, time, urllib.request, urllib.parse, urllib.error
from datetime import datetime, timezone
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paths import ROOT, WEB_DATA
OD = "https://api.opendota.com/api"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 dota-edge-data/0.2"}
MANIFEST = os.path.join(ROOT, "logs", "requests.jsonl")
DAY_FLOOR = int(os.environ.get("OD_DAY_FLOOR", "700"))  # leave quota for other agents on this IP
_last = [0.0]
state = {"day_remaining": None}

def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")

def log(rec):
    with open(MANIFEST, "a") as f:
        f.write(json.dumps(rec) + "\n")

class QuotaStop(Exception):
    pass

def req(path, params=None, method="GET", tries=4, gap=1.1):
    url = OD + path + ("?" + urllib.parse.urlencode(params) if params else "")
    if state["day_remaining"] is not None and state["day_remaining"] < DAY_FLOOR:
        raise QuotaStop(f"daily quota floor reached ({state['day_remaining']})")
    for a in range(tries):
        wait = gap - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers=UA, method=method, data=b"" if method == "POST" else None), timeout=90)
            body = r.read()
            dr = r.headers.get("x-rate-limit-remaining-day")
            if dr is not None:
                state["day_remaining"] = int(dr)
            log({"t": now(), "method": method, "url": url[:300], "status": r.status, "bytes": len(body), "day_remaining": dr})
            return json.loads(body)
        except urllib.error.HTTPError as e:
            log({"t": now(), "method": method, "url": url[:300], "status": e.code, "err": str(e)})
            if e.code == 404:
                return None
            if e.code == 429:
                time.sleep(20 + 20 * a)
            else:
                time.sleep(3 + 3 * a)
        except Exception as e:
            log({"t": now(), "method": method, "url": url[:300], "status": None, "err": repr(e)[:200]})
            time.sleep(3 + 3 * a)
    return None

def sql(q):
    d = req("/explorer", {"sql": q})
    if d is None or d.get("err"):
        raise RuntimeError(f"explorer error: {d and d.get('err')}")
    return d["rows"]

def wjson(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(tmp, path)
