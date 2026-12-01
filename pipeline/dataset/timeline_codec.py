#!/usr/bin/env python3
"""DETL v2: compact binary container for DOTA EDGE schema-3 match timelines (object storage, not git).

Two files per match, both lossless with respect to the schema-3 JSON written by parser/cmd/extract:
  <id>.core.detl    meta, heroes, static, wards, events, inventory (zstd JSON header) + hero series (binary)
  <id>.creeps.detl  creep / Roshan / Tormentor tracks (binary), loaded lazily by the viewer

Byte layout (little endian):
  magic "DETL" | u8 version (=2) | u8 kind (1 core, 2 creeps) | u32 header_len | header | section blobs...
  header   = zstd(JSON) with "sections": [{name, dtype, shape, len, shuffle}] in blob order
  section  = zstd(raw array bytes); if shuffle, the bytes are byte-plane transposed first
             (all bytes 0 of every element, then all bytes 1, ...), which zstd compresses much better.
  dtypes: int8 int16 int32 uint8 uint16 uint32 (numpy names), C order.

core sections
  frames_t    int  [F]        round(t*10), delta-encoded (first value absolute)
  hero_first  int32[H, 13]    first element of each schema-3 series (SERIES order)
  d_<series>  int  [H, F-1]   the remaining schema-3 delta values of that series
creeps header: {unit_types, quant, sections}; sections
  creep_t     int  [S]        round(t*10), delta-encoded
  tr_type, tr_team, tr_start (delta-encoded across tracks), tr_len    [N]
  s_x, s_y, s_hp              concatenated per-track schema-3 delta arrays (track i owns tr_len[i] values)
"""
import json, struct, sys, gzip
import numpy as np, zstandard as zstd
SERIES = ["x", "y", "hp", "max_hp", "mana", "max_mana", "level", "alive", "net_worth", "gold", "xp", "lh", "dn"]
VERSION, CORE, CREEPS = 2, 1, 2
SHUFFLE = {"d_x", "d_y", "d_xp", "s_x", "s_y"}

def _narrow(a, signed=True):
    a = np.asarray(a, dtype=np.int64)
    if a.size == 0: return a.astype(np.int8 if signed else np.uint8)
    lo, hi = int(a.min()), int(a.max())
    if not signed and lo >= 0:
        for t in (np.uint8, np.uint16, np.uint32):
            if hi <= np.iinfo(t).max: return a.astype(t)
    for t in (np.int8, np.int16, np.int32):
        if np.iinfo(t).min <= lo and hi <= np.iinfo(t).max: return a.astype(t)
    raise ValueError("value out of int32 range")

def _pack(kind, hdr, secs):
    blobs, meta = [], []
    C = zstd.ZstdCompressor(level=19)
    for name, arr in secs:
        a = np.ascontiguousarray(arr); sh = name in SHUFFLE and a.itemsize > 1
        b = a.view(np.uint8).reshape(-1, a.itemsize).T.tobytes() if sh else a.tobytes()
        c = C.compress(b); blobs.append(c)
        meta.append({"name": name, "dtype": str(a.dtype), "shape": list(a.shape), "len": len(c), "shuffle": sh})
    hdr["sections"] = meta
    hb = C.compress(json.dumps(hdr, separators=(",", ":")).encode())
    return b"DETL" + struct.pack("<BBI", VERSION, kind, len(hb)) + hb + b"".join(blobs)

def _unpack(buf, want_kind):
    if buf[:4] != b"DETL": raise ValueError("not a DETL file")
    ver, kind, hl = struct.unpack("<BBI", buf[4:10])
    if ver != VERSION or kind != want_kind: raise ValueError(f"DETL version {ver} kind {kind}")
    D = zstd.ZstdDecompressor(); off = 10
    hdr = json.loads(D.decompress(buf[off:off + hl])); off += hl
    arrs = {}
    for s in hdr["sections"]:
        raw = D.decompress(buf[off:off + s["len"]]); off += s["len"]
        dt = np.dtype(s["dtype"]); n = int(np.prod(s["shape"]))
        if s["shuffle"]: raw = np.frombuffer(raw, np.uint8).reshape(dt.itemsize, n).T.tobytes()
        arrs[s["name"]] = np.frombuffer(raw, dtype=dt).reshape(s["shape"])
    return hdr, arrs

def _t10(ts):
    t = np.round(np.asarray(ts, dtype=np.float64) * 10).astype(np.int64)
    assert np.allclose(t / 10, ts, atol=1e-9), "time axis is not on a 0.1 s grid"
    return _narrow(np.diff(t, prepend=0))

def encode_core(d):
    assert d["schema"] == 3
    H = d["frames"]["heroes"]
    hdr = {k: d[k] for k in ("schema", "meta", "heroes", "static", "wards", "events", "inventory")}
    secs = [("frames_t", _t10(d["frames"]["t"])),
            ("hero_first", np.array([[h[k][0] for k in SERIES] for h in H], dtype=np.int32))]
    for k in SERIES:
        secs.append(("d_" + k, _narrow(np.array([h[k][1:] for h in H], dtype=np.int64))))
    return _pack(CORE, hdr, secs)

def encode_creeps(d):
    c = d["creeps"]; T = c["tracks"]
    st = np.array([tr[2] for tr in T], dtype=np.int64)
    cat = lambda j: np.concatenate([np.asarray(tr[j], dtype=np.int64) for tr in T]) if T else np.zeros(0, np.int64)
    secs = [("creep_t", _t10(c["t"])),
            ("tr_type", _narrow([tr[0] for tr in T], signed=False)), ("tr_team", _narrow([tr[1] for tr in T], signed=False)),
            ("tr_start", _narrow(np.diff(st, prepend=0))), ("tr_len", _narrow([len(tr[3]) for tr in T], signed=False)),
            ("s_x", _narrow(cat(3))), ("s_y", _narrow(cat(4))), ("s_hp", _narrow(cat(5)))]
    return _pack(CREEPS, {"unit_types": c["unit_types"], "quant": c["quant"]}, secs)

def _t(a):
    return [round(v / 10, 1) for v in np.cumsum(a.astype(np.int64)).tolist()]

def decode_core(buf):
    hdr, A = _unpack(buf, CORE)
    out = {k: hdr[k] for k in ("schema", "meta", "heroes", "static", "wards", "events", "inventory")}
    first = A["hero_first"]
    out["frames"] = {"t": _t(A["frames_t"]),
                     "heroes": [{k: [int(first[h, j])] + A["d_" + k][h].tolist() for j, k in enumerate(SERIES)} for h in range(first.shape[0])]}
    return out

def decode_creeps(buf):
    hdr, A = _unpack(buf, CREEPS)
    st = np.cumsum(A["tr_start"].astype(np.int64)).tolist(); L = A["tr_len"].tolist()
    x, y, hp = A["s_x"].tolist(), A["s_y"].tolist(), A["s_hp"].tolist()
    tracks, o = [], 0
    for i, n in enumerate(L):
        tracks.append([int(A["tr_type"][i]), int(A["tr_team"][i]), st[i], x[o:o + n], y[o:o + n], hp[o:o + n]]); o += n
    return {"quant": hdr["quant"], "t": _t(A["creep_t"]), "tracks": tracks, "unit_types": hdr["unit_types"]}

def decode(core, creeps=None):
    d = decode_core(core)
    if creeps is not None: d["creeps"] = decode_creeps(creeps)
    return d

def verify(d, core, creeps):
    """Exact round trip: decoded JSON must equal the source schema-3 JSON."""
    r = decode(core, creeps)
    want = json.loads(json.dumps(d))
    for k in want:
        if r.get(k) != want[k]: raise AssertionError(f"DETL round trip mismatch in {k}")
    return True

if __name__ == "__main__":
    src, dst = sys.argv[1], sys.argv[2]  # writes <dst>.core.detl and <dst>.creeps.detl
    d = json.load(gzip.open(src)); a, b = encode_core(d), encode_creeps(d); verify(d, a, b)
    open(dst + ".core.detl", "wb").write(a); open(dst + ".creeps.detl", "wb").write(b)
    print(len(a), len(b))
