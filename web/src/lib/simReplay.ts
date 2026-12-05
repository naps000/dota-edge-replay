// Turns one simulated TI game from the model-training league into a replay the viewer can play. The map, buildings and creep
// waves come from a real reference replay; the heroes, fights, kills, buildings falling, Roshan, items, net worth and wards are
// generated so that they agree with the simulated game: its draft, kill totals, gold graph, objective minutes and winner.
import type { Creeps, GameEvent, InvChange, MatchData, SeriesKey, StaticEnt, Ward } from "./types";

// [radiant team, dire team, winner (0 radiant), seconds, radiant kills, dire kills, radiant heroes, dire heroes, bans, lead every 5 min (hundreds), roshan, towers, barracks, radiant first pick, stage, round, events,
// player lines [[player, k, d, a] x10], builds [[level 6 second, neutral item, [second, item, second, item, ...]] x10] (items index league.inames)]
export type SimBuild = [number, number, number[]];
export type SimGame = [number, number, number, number, number, number, number[], number[], number[], number[], number[], number[], number[], number, number, string | number, [number, string, number][]?, [number, number, number, number][]?, SimBuild[]?];

const KEYS: SeriesKey[] = ["x", "y", "hp", "max_hp", "mana", "max_mana", "level", "alive", "net_worth", "gold", "xp", "lh", "dn"];
const LANES: Record<string, [number, number][]> = {
  top: [[-6600, -3400], [-6400, 1900], [-6000, 5600], [-5200, 6000], [-100, 6000], [3600, 5800]],
  mid: [[-4600, -4100], [-1200, -1200], [800, 850], [4300, 3800]],
  bot: [[-3900, -6100], [4900, -6400], [6300, -5800], [6300, -2200], [6400, 400], [6300, 3000]],
};
const FOUNTAIN = [[-7000, -6500], [6700, 6150]];
const SHARE = [1.45, 1.3, 1.1, 0.62, 0.53], KW = [1.35, 1.25, 1, 0.7, 0.55], DW = [0.8, 0.9, 1, 1.15, 1.2], LH = [8, 7.5, 5.5, 1.5, 1];

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function along(path: [number, number][], f: number): [number, number] {
  const seg = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1])), total = seg.reduce((a, b) => a + b, 0);
  let d = Math.max(0, Math.min(1, f)) * total;
  for (let i = 0; i < seg.length; i++) { if (d <= seg[i]) { const k = d / seg[i]; return [path[i][0] + (path[i + 1][0] - path[i][0]) * k, path[i][1] + (path[i + 1][1] - path[i][1]) * k]; } d -= seg[i]; }
  return path[path.length - 1];
}

export function buildSimMatch(g: SimGame, o: { id: string; heroes: string[]; items: Record<string, string[]>; inames?: string[]; casts: Record<string, number>; teams: [string, string]; ref: MatchData; refCreeps: Creeps | null }): MatchData {
  const R = rng(g[3] * 7919 + g[0] * 31 + g[1]), rnd = (a: number, b: number) => a + (b - a) * R(), pick = <T,>(l: T[]) => l[Math.floor(R() * l.length)];
  const dur = g[3], T0 = -90, n = dur - T0 + 4, ts = Array.from({ length: n }, (_, i) => T0 + i);
  const keys = [...g[6], ...g[7]].map((h) => o.heroes[h]);
  const lead = (t: number) => { const m = t / 300, i = Math.floor(m), a = i <= 0 ? 0 : g[9][i - 1] ?? g[9][g[9].length - 1] ?? 0, b = g[9][i] ?? a; return (a + (b - a) * (m - i)) * 100; };
  const teamOf = (s: number) => (s < 5 ? 0 : 1), pos = (s: number) => s % 5;
  const level = (s: number, t: number) => { const m = Math.max(0, t / 60), l = 1 + 29 * (1 - Math.exp(-m / 26)); return Math.max(1, Math.min(30, Math.round(1 + (l - 1) * (pos(s) < 3 ? 1 : 0.85) + (teamOf(s) ? -1 : 1) * lead(t) / 9000))); };
  const nw = (s: number, t: number) => { const m = Math.max(0, t / 60), base = 600 + 380 * m + 2.2 * m * m, l = lead(t) * (teamOf(s) ? -1 : 1) / 5;
    return Math.max(600, Math.round((base + l) * SHARE[pos(s)] / 1.0)); };
  const lane = (s: number) => (pos(s) === 1 ? "mid" : (pos(s) === 0 || pos(s) === 4) === (teamOf(s) === 0) ? "bot" : "top");
  const front = (ln: string, t: number, side: number) => { const f = 0.5 + 0.17 * Math.tanh(lead(t) / 8000) + (side ? 0.05 : -0.05); return along(LANES[ln], f); };

  // ---- buildings: which ones fall, in what order, from the simulated objective minutes ----
  const st: StaticEnt[] = o.ref.static.map((e) => ({ ...e, death_t: undefined }));
  const byName = (nm: string) => st.find((e) => e.name === nm);
  const sideName = (team: number) => (team ? "badguys" : "goodguys"), raxName = (team: number) => (team ? "bad" : "good");
  const prog = [{ top: 0, mid: 0, bot: 0 } as Record<string, number>, { top: 0, mid: 0, bot: 0 } as Record<string, number>], rax = [{ top: 0, mid: 0, bot: 0 } as Record<string, number>, { top: 0, mid: 0, bot: 0 } as Record<string, number>];
  type Obj = { t: number; kind: "building" | "roshan" | "ancient"; w: number; ent?: StaticEnt; name?: string };
  const objs: Obj[] = [];
  const fall = (w: number, t: number, kind: "tower" | "rax" | "t4", ln?: string) => {   // team w destroys one of the other team's buildings
    const v = 1 - w, lanes = ["top", "mid", "bot"];
    if (kind === "tower") { const open = lanes.filter((l) => prog[v][l] < 3); if (!open.length) return fall(w, t, "rax"); const lo = Math.min(...open.map((l) => prog[v][l])); const l = ln ?? pick(open.filter((x) => prog[v][x] === lo)); prog[v][l]++;
      const nm = `dota_${sideName(v)}_tower${prog[v][l]}_${l}`; objs.push({ t, kind: "building", w, ent: byName(nm), name: `npc_${nm}` }); return; }
    if (kind === "rax") { const open = lanes.filter((l) => prog[v][l] === 3 && rax[v][l] < 2); if (!open.length) return fall(w, t, "tower"); const l = pick(open); const nm = `${raxName(v)}_rax_${rax[v][l]++ ? "range" : "melee"}_${l}`;
      objs.push({ t, kind: "building", w, ent: byName(nm), name: `npc_dota_${sideName(v)}_${nm.includes("melee") ? "melee" : "range"}_rax_${l}` }); return; }
    for (const l of ["top", "bot"]) { const nm = `dota_${sideName(v)}_tower4_${l}`; objs.push({ t: t + (l === "bot" ? 10 : 0), kind: "building", w, ent: byName(nm), name: `npc_${nm}` }); }
  };
  let fb = 0;
  for (const [m, what, w] of g[16] ?? []) {
    const t = m * 60 + Math.floor(rnd(2, 55));
    if (what.startsWith("tier")) fall(w, t, "tower"); else if (what === "barracks") fall(w, t, "rax"); else if (what === "Roshan") objs.push({ t, kind: "roshan", w }); else if (what === "first blood") fb = t;
  }
  const W = g[2], loser = 1 - W, beat = ["top", "mid", "bot"].sort((a, b) => prog[loser][b] - prog[loser][a])[0];
  let tt = dur - 110; while (prog[loser][beat] < 3) { fall(W, tt, "tower", beat); tt += 14; }
  fall(W, dur - 32, "t4"); objs.push({ t: dur - 1, kind: "ancient", w: W, ent: byName(`dota_${sideName(loser)}_fort`), name: `npc_dota_${sideName(loser)}_fort` });
  objs.sort((a, b) => a.t - b.t);

  // ---- fights: the simulated kill totals spread over fights, each fight's winner leaning to the side ahead at the time ----
  const total = g[4] + g[5], nf = Math.max(1, Math.ceil(total / 2.6)), start = fb || rnd(150, 330);
  const times = [start]; while (times.length < nf) { const t = rnd(start + 30, dur - 25), w = 1 + (t > 1200 ? 0.6 : 0) + (t > 1800 ? 0.5 : 0); if (R() * 2.1 < w) times.push(t); }
  times.sort((a, b) => a - b); for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1] + 28);
  const size = times.map(() => 1); for (let k = times.length; k < total; k++) size[Math.floor(R() * times.length)]++;
  let rem = [g[4], g[5]];
  // qualifier and TI games carry each player's K/D/A: draw killers, victims and assists from what is left of them so the replay ends on the scoreboard
  const box = g[17], remK = box?.map((b) => b[1]), remD = box?.map((b) => b[2]), remA = box?.map((b) => b[3]);
  const deaths: { t: number; v: number; k: number; x: number; y: number; as: number[] }[] = [];
  type Job = { t0: number; t1: number; x: number; y: number; who: number[] };
  const jobs: Job[] = [];
  const deadUntil = new Float64Array(10).fill(-1e9);
  const respawn = (s: number, t: number) => Math.min(100, 6 + 3.2 * level(s, t));
  const pit = st.find((e) => e.kind === "roshan_spawner") ?? { x: -3194, y: 2395 };
  times.forEach((t, fi) => {
    const near = objs.find((ob) => ob.t >= t && ob.t - t < 90 && ob.ent);
    let [x, y] = near?.ent ? [near.ent.x + rnd(-500, 500), near.ent.y + rnd(-500, 500)] : (() => { const [a, b] = front(pick(["top", "mid", "bot", "mid"]), t, 0); return [a + rnd(-700, 700), b + rnd(-700, 700)]; })();
    if (near?.kind === "roshan") [x, y] = [pit.x + rnd(-300, 300), pit.y + rnd(-300, 300)];
    const who: number[] = []; for (let s = 0; s < 10; s++) if (deadUntil[s] < t - 20 && R() < 0.8) who.push(s);
    jobs.push({ t0: t - 22, t1: t + 14, x, y, who });
    for (let k = 0; k < size[fi]; k++) {
      const wr = Math.exp(lead(t) / 12000), pR = (rem[0] * wr) / (rem[0] * wr + rem[1] / wr || 1), kt = R() < pR ? 0 : 1; if (!rem[kt]) continue;
      const tk = t + 3 + k * 2.6 + rnd(0, 2), vs = who.filter((s) => teamOf(s) !== kt && deadUntil[s] < tk), ks = who.filter((s) => teamOf(s) === kt && deadUntil[s] < tk);
      const vpool = remD ? [0, 1, 2, 3, 4].map((i) => i + (kt ? 0 : 5)).filter((s) => deadUntil[s] < tk).sort((p, q) => remD[q] - remD[p]).slice(0, Math.max(1, vs.length)) : vs.length ? vs : [0, 1, 2, 3, 4].map((i) => i + (kt ? 0 : 5)).filter((s) => deadUntil[s] < tk); if (!vpool.length) continue;
      const wpick = (l: number[], wt: number[], left?: number[]) => { const w = (s: number) => (left ? left[s] + 0.02 : wt[pos(s)]); let r = R() * l.reduce((a, s) => a + w(s), 0); for (const s of l) { r -= w(s); if (r <= 0) return s; } return l[0]; };
      const v = wpick(vpool, DW, remD), kpool = remK ? [0, 1, 2, 3, 4].map((i) => i + (kt ? 5 : 0)) : ks.length ? ks : [0, 1, 2, 3, 4].map((i) => i + (kt ? 5 : 0)), killer = wpick(remK ? kpool.filter((s) => deadUntil[s] < tk).concat(kpool.filter((s) => deadUntil[s] < tk).length ? [] : kpool) : kpool, KW, remK);
      deadUntil[v] = tk + respawn(v, tk); rem[kt]--;
      const as = remA ? kpool.filter((s) => s !== killer && remA[s] > 0 && R() < Math.min(0.97, remA[s] / Math.max(1, rem[kt] + 1))) : kpool.filter((s) => s !== killer && R() < 0.6);
      if (remK && remD && remA) { remK[killer] = Math.max(0, remK[killer] - 1); remD[v] = Math.max(0, remD[v] - 1); for (const a of as) remA[a]--; }
      deaths.push({ t: tk, v, k: killer, x: x + rnd(-250, 250), y: y + rnd(-250, 250), as });
    }
  });
  if (box) {   // make every player's kills, deaths and assists land exactly on the scoreboard
    const shuffle = <T,>(l: T[]) => { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
    for (const kt of [0, 1]) {
      const mine = [0, 1, 2, 3, 4].map((i) => i + kt * 5), theirs = [0, 1, 2, 3, 4].map((i) => i + (1 - kt) * 5), need = kt ? g[5] : g[4];
      let D = deaths.filter((d) => teamOf(d.k) === kt);
      while (D.length < need) { const base = D.length ? D[Math.floor(R() * D.length)] : { t: rnd(300, dur - 60), x: 0, y: 0 }; const d = { t: Math.min(dur - 8, base.t + rnd(2, 6)), v: theirs[0], k: mine[0], x: base.x + rnd(-200, 200), y: base.y + rnd(-200, 200), as: [] as number[] }; deaths.push(d); D.push(d); }
      while (D.length > need) { const d = D.pop()!; deaths.splice(deaths.indexOf(d), 1); }
      D.sort((p, q) => p.t - q.t);
      const kBag = shuffle(mine.flatMap((s) => Array(box[s][1]).fill(s))), vBag = shuffle(theirs.flatMap((s) => Array(box[s][2]).fill(s))), back = new Float64Array(10).fill(-1e9);
      D.forEach((d) => {
        let vi = vBag.findIndex((s) => back[s] <= d.t); if (vi < 0) vi = 0; d.v = vBag.splice(vi, 1)[0] ?? theirs[0]; back[d.v] = d.t + respawn(d.v, d.t);
        let ki = kBag.findIndex((s) => back[s] <= d.t); if (ki < 0) ki = 0; d.k = kBag.splice(ki, 1)[0] ?? mine[0]; d.as = [];
      });
      for (const s of mine) { const own = D.filter((d) => d.k !== s); shuffle(own).slice(0, box[s][3]).forEach((d) => d.as.push(s)); }
    }
  }
  for (const ob of objs) {   // the side taking an objective goes there first
    const team = ob.w, who = [0, 1, 2, 3, 4].map((i) => i + team * 5).filter((s) => ob.kind === "ancient" || R() < 0.8);
    const at = ob.kind === "roshan" ? pit : ob.ent; if (!at) continue;
    const f = FOUNTAIN[team], d = Math.hypot(f[0] - at.x, f[1] - at.y) || 1;
    jobs.push({ t0: ob.t - (ob.kind === "ancient" ? 45 : 32), t1: ob.t + 4, x: at.x + ((f[0] - at.x) / d) * 350, y: at.y + ((f[1] - at.y) / d) * 350, who });
  }

  // ---- hero tracks, second by second ----
  const series = Array.from({ length: 10 }, () => Object.fromEntries(KEYS.map((k) => [k, new Int32Array(n)])) as Record<SeriesKey, Int32Array>);
  const camps = st.filter((e) => e.kind === "neutral_camp"), myCamps = [camps.filter((c) => c.x + c.y < 0), camps.filter((c) => c.x + c.y >= 0)];
  const dead = deaths.slice().sort((a, b) => a.t - b.t);
  const deadAt = (s: number, t: number) => dead.some((d) => d.v === s && t >= d.t && t < d.t + respawn(s, d.t));
  const hurt = (s: number, t: number) => { const d = dead.find((x) => x.v === s && x.t > t && x.t - t < 8); if (d) return (d.t - t) / 8; return jobs.some((j) => j.who.includes(s) && t > j.t1 - 14 && t < j.t1) ? 0.45 + 0.4 * R() : 1; };
  const group = [{ t: -1, x: 0, y: 0 }, { t: -1, x: 0, y: 0 }];
  for (let s = 0; s < 10; s++) {
    const team = teamOf(s), f = FOUNTAIN[team]; let x = f[0], y = f[1], tx = x, ty = y, next = T0;
    const S = series[s];
    for (let i = 0; i < n; i++) {
      const t = ts[i], isDead = deadAt(s, t);
      if (isDead) { x = f[0]; y = f[1]; next = t; }
      else {
        const job = jobs.filter((j) => j.who.includes(s) && t >= j.t0 && t <= j.t1).pop();
        if (job) { tx = job.x + Math.sin(s * 7 + t / 9) * 260; ty = job.y + Math.cos(s * 5 + t / 7) * 260; }
        else if (t >= next) {
          next = t + rnd(22, 45);
          if (t < 600) { const [a, b] = front(lane(s), t, team); tx = a + rnd(-350, 350); ty = b + rnd(-350, 350); if (pos(s) === 3 && R() < 0.3) { const [c, e] = front("mid", t, team); tx = c; ty = e; } }
          else if (t > 2100 && R() < 0.6) { const gp = group[team]; if (t - gp.t > 60) { const [a, b] = front(pick(["top", "mid", "bot"]), t, team); Object.assign(gp, { t, x: a, y: b }); } tx = gp.x + rnd(-500, 500); ty = gp.y + rnd(-500, 500); }
          else if (pos(s) < 3 ? R() < 0.5 : R() < 0.3) { const [a, b] = front(pick(["top", "mid", "bot"]), t, team); tx = a + rnd(-300, 300); ty = b + rnd(-300, 300); }
          else { const c = pick(myCamps[team].length ? myCamps[team] : camps); tx = c.x + rnd(-250, 250); ty = c.y + rnd(-250, 250); }
        }
        const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy), v = 330 + 4 * level(s, t);
        if (d > v) { x += (dx / d) * v; y += (dy / d) * v; } else { x += dx * 0.5 + rnd(-40, 40); y += dy * 0.5 + rnd(-40, 40); }
      }
      const lv = level(s, t), str = pos(s) < 3 ? 1.25 : 1, mh = Math.round((580 + lv * 95) * str), mm = Math.round(300 + lv * 55 * (2.2 - str)), w = nw(s, t);
      S.x[i] = Math.round(x); S.y[i] = Math.round(y); S.level[i] = lv; S.alive[i] = isDead ? 0 : 1; S.max_hp[i] = mh; S.hp[i] = isDead ? 0 : Math.round(mh * Math.min(1, hurt(s, t)));
      S.max_mana[i] = mm; S.mana[i] = Math.round(mm * (0.55 + 0.45 * Math.abs(Math.sin(t / 47 + s)))); S.net_worth[i] = w; S.gold[i] = Math.round(150 + (w % 1700) * 0.4);
      S.xp[i] = Math.round(lv * lv * 70); S.lh[i] = Math.max(0, Math.round((LH[pos(s)] * Math.max(0, t) / 60) * (1 + 0.15 * Math.sin(s)))); S.dn[i] = Math.max(0, Math.round(Math.min(t, 900) / 60 * (pos(s) < 3 ? 0.6 : 0.2)));
    }
  }

  // ---- events, items and wards ----
  const ev: GameEvent[] = [{ t: -90, type: "roshan_spawn", hero: -1, target: -1, name: "roshan", team: 4, x: pit.x, y: pit.y }];
  for (const d of deaths) ev.push({ t: d.t, type: "kill", hero: d.k, target: d.v, name: `npc_dota_hero_${keys[d.v]}`, team: teamOf(d.k) + 2, x: Math.round(d.x), y: Math.round(d.y), extra: `assists=${d.as.join(",")}` });
  for (const ob of objs) {
    if (ob.kind === "roshan") { const c = ob.w * 5 + (R() < 0.6 ? 0 : 2); ev.push({ t: ob.t, type: "roshan_kill", hero: c, target: -1, name: "roshan", team: ob.w + 2 }, { t: ob.t + 0.5, type: "aegis_pickup", hero: c, target: -1, name: "aegis" }, { t: ob.t + rnd(480, 660), type: "roshan_spawn", hero: -1, target: -1, name: "roshan", team: 4, x: pit.x, y: pit.y }); continue; }
    if (ob.ent) ob.ent.death_t = ob.t; ev.push({ t: ob.t, type: "building_kill", hero: -1, target: -1, name: ob.name, team: ob.w + 2 });
  }
  const spells = (key: string) => Object.entries(o.casts).filter(([a]) => a.startsWith(key + "_"));
  for (const j of jobs) for (const s of j.who) {
    const sp = spells(keys[s]); if (!sp.length) continue; const ult = sp.find(([, slot]) => slot === 6), other = sp.filter(([, slot]) => slot >= 1 && slot <= 3);
    const at = j.t1 - 12 + rnd(0, 6); if (deadAt(s, at)) continue;
    const l6 = g[18]?.[s]?.[0] || 360;
    if (ult && at > l6) ev.push({ t: at, type: "ability", hero: s, target: -1, name: ult[0], x: Math.round(j.x), y: Math.round(j.y), extra: "lvl=1" });
    if (other.length) ev.push({ t: at - rnd(1, 3), type: "ability", hero: s, target: -1, name: pick(other)[0], x: Math.round(j.x), y: Math.round(j.y), extra: "lvl=3" });
  }
  const inventory: InvChange[][] = keys.map((k, s) => {
    const b = g[18]?.[s];
    if (b && o.inames) {   // a real 7.42a build: the final items at the times they were bought, plus the neutral item from 7:00
      const out: InvChange[] = [{ t: -88, items: ["", "", "", "", "", "", "", "", "", "tpscroll", "", ""] }];
      const add = (t: number, slot: number, it: string) => { const cur = [...out[out.length - 1].items]; cur[slot] = it; out.push({ t, items: cur }); ev.push({ t, type: "purchase", hero: s, target: -1, name: it }); };
      const timed: [number, number, string][] = [];
      for (let i = 0; i + 1 < b[2].length && i / 2 < 6; i += 2) timed.push([Math.max(-80, b[2][i] || -80), i / 2, o.inames[b[2][i + 1]]]);
      if (b[1] >= 0) timed.push([Math.min(dur - 30, 420 + (s % 5) * 20), 10, o.inames[b[1]]]);
      timed.sort((x, y) => x[0] - y[0]).forEach(([t, slot, it]) => add(t, slot, it));
      return out;
    }
    const items = (o.items[k] ?? []).slice(0, 6), out: InvChange[] = [{ t: -88, items: ["", "", "", "", "", "", "", "", "", "tpscroll", "", ""] }], end = nw(s, dur);
    items.forEach((it, i) => { const need = ((i + 1) / (items.length + 1)) * end * 0.95; const idx = ts.findIndex((t) => nw(s, t) >= need); const t = idx < 0 ? dur - 5 : ts[idx];
      const cur = [...out[out.length - 1].items]; cur[i] = it; out.push({ t, items: cur }); ev.push({ t, type: "purchase", hero: s, target: -1, name: it }); });
    return out;
  });
  const wards: Ward[] = [];
  for (let s = 0; s < 10; s++) if (pos(s) >= 3) for (let t = -40 + s * 9; t < dur; t += rnd(280, 380)) {
    const c = pick(myCamps[teamOf(s)].length ? myCamps[teamOf(s)] : camps), toMid = teamOf(s) ? -1 : 1;
    wards.push({ type: R() < 0.7 ? "obs" : "sentry", team: teamOf(s) + 2, x: Math.round(c.x + toMid * rnd(300, 1200)), y: Math.round(c.y + toMid * rnd(300, 1200)), t0: t, t1: Math.min(dur, t + 360), killed: R() < 0.3, owner: s });
  }
  ev.sort((a, b) => a.t - b.t);

  // the reference replay's creep waves and neutrals, without its Roshan and Tormentor
  let creeps = o.refCreeps ?? o.ref.creeps;
  if (creeps.kind.length) creeps = { ...creeps, bySample: creeps.bySample.map((ids) => ids.filter((id) => creeps.kind[id] !== 3 && creeps.kind[id] !== 4)) };

  return {
    meta: { ...o.ref.meta, match_id: o.id, patch: "7.42a", game_end_t: dur, focus_slot: -1, radiant_win: W === 0, tier: "pro", league: "Model training · The International (simulated)", teams: o.teams },
    heroes: keys.map((k, s) => ({ slot: s, name: `npc_dota_hero_${k}`, team: (teamOf(s) + 2) as 2 | 3, player_id: s })),
    frames: { t: ts, heroes: series }, creeps, static: st, wards, events: ev, inventory,
  };
}
