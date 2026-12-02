// DETL v2 decoder: the compact binary timeline container written by pipeline/dataset/timeline_codec.py.
// Returns the same schema-3 JSON shapes that parser/cmd/extract writes, so lib/load.ts treats both sources alike.
//
// Layout (little endian): "DETL" | u8 version=2 | u8 kind (1 core, 2 creeps) | u32 header_len | zstd(JSON header) | sections
// header.sections = [{name, dtype, shape, len, shuffle}] in blob order; each blob is zstd(raw array bytes),
// byte-plane transposed first when shuffle is true.
import { decompress } from "fzstd";

export const DETL_VERSION = 2;
export const KIND_CORE = 1;
export const KIND_CREEPS = 2;
export const SERIES = ["x", "y", "hp", "max_hp", "mana", "max_mana", "level", "alive", "net_worth", "gold", "xp", "lh", "dn"] as const;

type Section = { name: string; dtype: string; shape: number[]; len: number; shuffle: boolean };
type IntArray = Int8Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array;

const CTORS: Record<string, { new (b: ArrayBuffer): IntArray; BYTES_PER_ELEMENT: number }> = {
  int8: Int8Array, int16: Int16Array, int32: Int32Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array,
};

function unpack(buf: Uint8Array, kind: number): { hdr: any; arr: Record<string, { a: IntArray; shape: number[] }> } {
  if (buf.length < 10 || String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) !== "DETL") throw new Error("not a DETL file");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const ver = buf[4], k = buf[5], hl = dv.getUint32(6, true);
  if (ver !== DETL_VERSION || k !== kind) throw new Error(`DETL version ${ver} kind ${k}, expected version ${DETL_VERSION} kind ${kind}`);
  let off = 10;
  const hdr = JSON.parse(new TextDecoder().decode(decompress(buf.subarray(off, off + hl))));
  off += hl;
  const arr: Record<string, { a: IntArray; shape: number[] }> = {};
  for (const s of hdr.sections as Section[]) {
    const C = CTORS[s.dtype];
    if (!C) throw new Error(`DETL: unsupported dtype ${s.dtype}`);
    let raw = decompress(buf.subarray(off, off + s.len));
    off += s.len;
    const n = s.shape.reduce((p, v) => p * v, 1), w = C.BYTES_PER_ELEMENT;
    if (s.shuffle && w > 1) {
      const o = new Uint8Array(n * w);
      for (let b = 0; b < w; b++) for (let i = 0; i < n; i++) o[i * w + b] = raw[b * n + i];
      raw = o;
    } else {
      raw = raw.slice(); // own, aligned buffer
    }
    arr[s.name] = { a: new C(raw.buffer as ArrayBuffer), shape: s.shape };
  }
  return { hdr, arr };
}

function times(a: IntArray): number[] {
  const out = new Array<number>(a.length);
  let v = 0;
  for (let i = 0; i < a.length; i++) { v += a[i]; out[i] = Math.round(v) / 10; }
  return out;
}

// Core file -> schema-3 JSON minus creeps (hero series stay delta-encoded, exactly as in the JSON format).
export function decodeCoreJson(buf: Uint8Array): any {
  const { hdr, arr } = unpack(buf, KIND_CORE);
  const first = arr.hero_first;
  const H = first.shape[0];
  const heroes = [];
  for (let h = 0; h < H; h++) {
    const s: Record<string, number[]> = {};
    SERIES.forEach((k, j) => {
      const d = arr["d_" + k], m = d.shape[1];
      const v = new Array<number>(m + 1);
      v[0] = first.a[h * SERIES.length + j];
      for (let i = 0; i < m; i++) v[i + 1] = d.a[h * m + i];
      s[k] = v;
    });
    heroes.push(s);
  }
  return {
    schema: hdr.schema, meta: hdr.meta, heroes: hdr.heroes, static: hdr.static, wards: hdr.wards, events: hdr.events, inventory: hdr.inventory,
    frames: { t: times(arr.frames_t.a), heroes },
  };
}

// Creeps file -> schema-3 creeps object: {quant, t, tracks: [type, team, first_sample, dx[], dy[], dhp[]], unit_types}.
export function decodeCreepsJson(buf: Uint8Array): any {
  const { hdr, arr } = unpack(buf, KIND_CREEPS);
  const ty = arr.tr_type.a, tm = arr.tr_team.a, st = arr.tr_start.a, ln = arr.tr_len.a;
  const x = arr.s_x.a, y = arr.s_y.a, hp = arr.s_hp.a;
  const tracks: [number, number, number, number[], number[], number[]][] = [];
  let start = 0, o = 0;
  for (let i = 0; i < ty.length; i++) {
    start += st[i];
    const n = ln[i];
    tracks.push([ty[i], tm[i], start, Array.from(x.subarray(o, o + n)), Array.from(y.subarray(o, o + n)), Array.from(hp.subarray(o, o + n))]);
    o += n;
  }
  return { quant: hdr.quant, t: times(arr.creep_t.a), tracks, unit_types: hdr.unit_types };
}
