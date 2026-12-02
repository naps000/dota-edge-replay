// Match file -> typed arrays + lookups the views share.
// The file is the parser's columnar JSON (delta-encoded series) plus names/fights/OpenDota summary.

// Asset folder (data, models, icons). Set at build time so the path is not in the repo.
export const ASSET = import.meta.env.VITE_ASSET_BASE || '/a/dev';

// Files are stored gzip'd under a neutral extension so no server adds Content-Encoding; some
// still might, so sniff the gzip magic and only inflate when it is there.
export async function inflate(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;
  if ('DecompressionStream' in window) {
    try {
      const ds = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(ds).arrayBuffer());
    } catch (e) { /* fall back */ }
  }
  const { gunzipSync } = await import('fflate');
  return gunzipSync(u8);
}

async function readAll(res, onProgress) {
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !onProgress || !total) return res.arrayBuffer();
  const reader = res.body.getReader();
  const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length; onProgress(Math.min(1, got / total));
  }
  const out = new Uint8Array(got); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}

function undelta(a) {
  const o = new Int32Array(a.length);
  let s = 0;
  for (let i = 0; i < a.length; i++) { s += a[i]; o[i] = s; }
  return o;
}

export async function loadMatch(id, onProgress) {
  const res = await fetch(`${ASSET}/m/${id}.dat`);
  if (!res.ok) throw new Error(`Replay ${id} is not on this site yet (${res.status})`);
  const bytes = await inflate(await readAll(res, onProgress));
  return new Match(JSON.parse(new TextDecoder().decode(bytes)));
}

export class Match {
  constructor(d) {
    this.raw = d;
    this.id = d.meta.match_id;
    this.end = d.meta.game_end_t;
    this.heroes = d.heroes.map((h, i) => ({ ...h, ...d.hero_meta[i] }));
    this.T = Float64Array.from(d.frames.t);
    this.H = d.frames.heroes.map(s => {
      const o = {};
      for (const k of Object.keys(s)) o[k] = undelta(s[k]);
      return o;
    });
    // creeps: [typeIdx, team, firstSample, x[], y[], hp[]] (x/y in units of quant)
    const q = d.creeps.quant;
    this.CT = Float64Array.from(d.creeps.t);
    this.creepTypes = d.creeps.unit_types;
    this.creeps = d.creeps.tracks.map(tr => {
      const x = undelta(tr[3]), y = undelta(tr[4]), hp = undelta(tr[5]);
      for (let i = 0; i < x.length; i++) { x[i] *= q; y[i] *= q; }
      const type = this.creepTypes[tr[0]];
      return { type, team: tr[1], s: tr[2], n: x.length, x, y, hp,
        kind: type === 'npc_dota_roshan' ? 'roshan' : /creep_(good|bad)guys|siege|flagbearer/.test(type) ? 'lane' : 'neutral' };
    });
    this.statics = d.static;
    this.buildings = d.static.filter(s => ['tower', 'barracks', 'ancient', 'filler', 'outpost'].includes(s.kind));
    this.wards = d.wards;
    this.names = d.names;
    this.fights = d.fights;
    this.od = d.od;
    this.events = d.events.slice().sort((a, b) => a.t - b.t);
    this.kills = this.events.filter(e => e.type === 'kill' && !(e.extra || '').includes('reincarnated'));
    this.casts = this.events.filter(e => e.type === 'ability' || e.type === 'item_use');
    this.inv = d.inventory;
    this.focus = d.meta.focus_slot;
  }

  // frame index i and fraction f with T[i] <= t < T[i+1]
  frameAt(t) {
    const T = this.T;
    let lo = 0, hi = T.length - 1;
    if (t <= T[0]) return [0, 0];
    if (t >= T[hi]) return [hi, 0];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    const dt = T[lo + 1] - T[lo];
    return [lo, dt > 0 ? (t - T[lo]) / dt : 0];
  }

  // interpolated state of one hero; snaps across teleports/respawns/sample gaps
  hero(slot, t, out = {}) {
    const [i, f] = this.frameAt(t);
    const s = this.H[slot];
    const j = Math.min(i + 1, this.T.length - 1);
    let x = s.x[i], y = s.y[i];
    const dx = s.x[j] - x, dy = s.y[j] - y;
    const gap = this.T[j] - this.T[i];
    const snap = gap > 1.5 || dx * dx + dy * dy > 900 * 900 || s.alive[i] !== s.alive[j];
    if (!snap) { x += dx * f; y += dy * f; }
    out.x = x; out.y = y;
    out.hp = s.hp[i]; out.maxhp = s.max_hp[i]; out.mana = s.mana[i]; out.maxmana = s.max_mana[i];
    out.level = s.level[i]; out.alive = s.alive[i] === 1; out.nw = s.net_worth[i];
    out.lh = s.lh[i]; out.dn = s.dn[i];
    // facing (degrees, shortest arc)
    if (s.yaw) {
      let a = s.yaw[i], b = s.yaw[j];
      let d = ((b - a + 540) % 360) - 180;
      out.yaw = snap ? a : a + d * f;
    } else out.yaw = 0;
    // speed over the surrounding sample, world units/s (used for run/idle)
    out.speed = snap || gap <= 0 ? 0 : Math.hypot(dx, dy) / gap;
    return out;
  }

  creepsAt(t, cb) {
    const T = this.CT;
    if (t < T[0]) return;
    let lo = 0, hi = T.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    const f = Math.min(1, Math.max(0, (t - T[lo]) / ((T[lo + 1] - T[lo]) || 1)));
    for (const c of this.creeps) {
      const k = lo - c.s;
      if (k < 0 || k >= c.n) continue;
      let x = c.x[k], y = c.y[k];
      if (k + 1 < c.n) { x += (c.x[k + 1] - x) * f; y += (c.y[k + 1] - y) * f; }
      cb(c, x, y, c.hp[k]);
    }
  }

  buildingAlive(b, t) { return b.death_t == null || t < b.death_t; }
  wardsAt(t) { return this.wards.filter(w => t >= w.t0 && (w.t1 == null || t < w.t1)); }

  score(t) {
    let r = 0, d = 0;
    for (const k of this.kills) { if (k.t > t) break; if (k.team === 2) r++; else d++; }
    return [r, d];
  }

  kda(slot, t) {
    let k = 0, dd = 0, a = 0;
    for (const e of this.kills) {
      if (e.t > t) break;
      if (e.hero === slot) k++;
      if (e.target === slot) dd++;
      const m = /assists=([\d,]+)/.exec(e.extra || '');
      if (m && m[1].split(',').map(Number).includes(slot)) a++;
    }
    return [k, dd, a];
  }

  items(slot, t) {
    const l = this.inv[slot];
    let cur = null;
    for (const c of l) { if (c.t > t) break; cur = c.items; }
    return cur || [];
  }

  name(key) { return this.names[key]?.n || key.replace(/_/g, ' '); }
  isDay(t) { return t < 0 || Math.floor(t / 300) % 2 === 0; }
}

export function clock(t) {
  const s = Math.abs(Math.trunc(t));
  return `${t < 0 ? '-' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const TEAM = { 2: 'radiant', 3: 'dire' };
export const CDN = 'https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react';

export function where(x, y) {
  if (Math.hypot(x + 3194, y - 2395) < 900 || Math.hypot(x - 2831, y + 2740) < 900) return 'Roshan pit';
  if (x < -5000 && y < -4500) return 'Radiant base';
  if (x > 4500 && y > 4000) return 'Dire base';
  if (y > 5200 || x < -5800) return 'Top lane';
  if (y < -5200 || x > 5800) return 'Bot lane';
  if (Math.abs(y - x) < 1400) return 'Mid';
  if (Math.abs(x + y) < 900) return 'River';
  return x + y < 0 ? 'Radiant jungle' : 'Dire jungle';
}
