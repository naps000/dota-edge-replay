import { CreepKind, type Creeps, type MatchData, type MatchSummary, type SeriesKey } from "./types";
import { decodeCoreJson, decodeCreepsJson } from "./detl";

const SCHEMA = 3;

async function fetchJson(file: string): Promise<any> {
  const res = await fetch(`/data/${file}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${file}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  // If the host already decoded the file (Content-Encoding: gzip) the bytes are plain JSON.
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(buf));
  const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(ds).json();
}

function undelta(a: number[]): Int32Array {
  const o = new Int32Array(a.length);
  let v = 0;
  for (let i = 0; i < a.length; i++) { v += a[i]; o[i] = v; }
  return o;
}

function creepKind(name: string, team: number): CreepKind {
  if (name === "npc_dota_roshan") return CreepKind.Roshan;
  if (name === "npc_dota_miniboss") return CreepKind.Tormentor;
  if (name.includes("courier")) return CreepKind.Courier;
  if (team === 2) return CreepKind.Radiant;
  if (team === 3) return CreepKind.Dire;
  return CreepKind.Neutral;
}

// tracks: [unit_type_idx, team, first_sample, x[], y[], hp[]], arrays delta-encoded, x/y in units of `quant`.
function decodeCreeps(c: any): Creeps {
  const tracks: [number, number, number, number[], number[], number[]][] = c.tracks;
  const n = tracks.length, q = c.quant || 1;
  let total = 0;
  for (const tr of tracks) total += tr[3].length;
  const out: Creeps = {
    t: c.t, kind: new Uint8Array(n), big: new Uint8Array(n), ranged: new Uint8Array(n), team: new Uint8Array(n), utype: new Uint16Array(n), names: c.unit_types || [], start: new Int32Array(n), len: new Int32Array(n), off: new Int32Array(n),
    x: new Int16Array(total), y: new Int16Array(total), hp: new Uint8Array(total), bySample: [],
  };
  const counts = new Int32Array(c.t.length);
  let off = 0;
  tracks.forEach((tr, i) => {
    const name: string = c.unit_types[tr[0]] || "";
    out.kind[i] = creepKind(name, tr[1]);
    out.big[i] = name.includes("siege") ? 1 : 0; out.ranged[i] = name.includes("ranged") ? 1 : 0; out.team[i] = tr[1]; out.utype[i] = tr[0];
    out.start[i] = tr[2]; out.len[i] = tr[3].length; out.off[i] = off;
    let x = 0, y = 0, hp = 0;
    for (let k = 0; k < tr[3].length; k++) {
      x += tr[3][k]; y += tr[4][k]; hp += tr[5][k];
      out.x[off] = x * q; out.y[off] = y * q; out.hp[off] = hp; off++;
      counts[tr[2] + k]++;
    }
  });
  out.bySample = Array.from(counts, (k) => new Int32Array(k));
  counts.fill(0);
  for (let i = 0; i < n; i++) {
    for (let k = 0, s = out.start[i]; k < out.len[i]; k++, s++) out.bySample[s][counts[s]++] = i;
  }
  return out;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

function toMatch(j: any, creeps: Creeps): MatchData {
  if (j.schema !== SCHEMA) throw new Error(`match file has schema ${j.schema}, this viewer needs ${SCHEMA}; rebuild it with pipeline/build_matches.py`);
  return {
    meta: j.meta, heroes: j.heroes, static: j.static, wards: j.wards, events: j.events, inventory: j.inventory,
    frames: {
      t: j.frames.t,
      heroes: j.frames.heroes.map((h: Record<SeriesKey, number[]>) =>
        Object.fromEntries(Object.entries(h).map(([k, v]) => [k, undelta(v)])) as Record<SeriesKey, Int32Array>),
    },
    creeps,
  };
}

export const NO_CREEPS: Creeps = decodeCreeps({ t: [], tracks: [], unit_types: [], quant: 1 });

// Loads the hero/event timeline. Matches published as DETL (summary.core, on Vercel Blob) come back with no creeps:
// call loadCreeps() afterwards. Legacy schema-3 JSON files (summary.file under /data) include creeps.
export async function loadMatch(s: MatchSummary): Promise<MatchData> {
  if (s.core) return toMatch(decodeCoreJson(await fetchBytes(s.core)), NO_CREEPS);
  if (!s.file) throw new Error(`match ${s.match_id} has no timeline file`);
  const j = await fetchJson(s.file);
  return toMatch(j, decodeCreeps(j.creeps));
}

// Lazily loads the creep/Roshan/Tormentor layer of a DETL match.
export async function loadCreeps(s: MatchSummary): Promise<Creeps | null> {
  if (!s.creeps) return null;
  return decodeCreeps(decodeCreepsJson(await fetchBytes(s.creeps)));
}
