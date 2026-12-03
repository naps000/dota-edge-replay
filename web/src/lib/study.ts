// Study tools for the replay viewer: fights, key moments and per-hero timelines, all derived from the match itself.
import type { GameEvent, MatchData } from "./types";
import { heroAt, idxAt } from "./timeline";

export interface Fight {
  t0: number; t1: number;
  x: number; y: number;        // centre of the kills
  kills: [number, number];     // kills by Radiant, by Dire
  swing: number;               // net worth advantage change (Radiant positive) from just before to just after
  where: string;
  text: string;
}

// Rough name of a map area from world coordinates (Radiant bottom-left, Dire top-right).
export function areaName(d: MatchData, x: number, y: number): string {
  for (const s of d.static) {
    if (s.kind === "marker" && /roshan_location/.test(s.name) && Math.hypot(s.x - x, s.y - y) < 1500) return "at the Roshan pit";
    if (s.kind === "marker" && /miniboss_location/.test(s.name) && Math.hypot(s.x - x, s.y - y) < 1500) return "at the Tormentor";
  }
  if (x + y < -9800) return "in the Radiant base";
  if (x + y > 9800) return "in the Dire base";
  if (y < -5200 || x > 5600) return "in the bottom lane";
  if (x < -5600 || y > 5200) return "in the top lane";
  if (Math.abs(x - y) < 1300) return "in mid";
  if (Math.abs(x + y) < 1300) return "in the river";
  return x + y < 0 ? "in the Radiant jungle" : "in the Dire jungle";
}

// A fight is a run of kills close in time and space: each kill within 18 s and 3000 units of the fight so far, at least 3 kills.
export function findFights(d: MatchData, kills: GameEvent[], nwAdv: number[]): Fight[] {
  const out: Fight[] = [];
  let cur: GameEvent[] = [];
  const close = () => {
    if (cur.length >= 3) {
      const t0 = cur[0].t, t1 = cur[cur.length - 1].t;
      const x = cur.reduce((a, e) => a + (e.x ?? 0), 0) / cur.length, y = cur.reduce((a, e) => a + (e.y ?? 0), 0) / cur.length;
      const rad = cur.filter((e) => d.heroes[e.target]?.team === 3).length, dire = cur.length - rad;
      const T = d.frames.t, swing = nwAdv[idxAt(T, t1 + 15)] - nwAdv[idxAt(T, t0 - 8)];
      const where = areaName(d, x, y);
      const result = rad === dire ? "an even trade" : `${rad > dire ? "Radiant" : "Dire"} wins it ${Math.max(rad, dire)} for ${Math.min(rad, dire)}`;
      out.push({ t0, t1, x, y, kills: [rad, dire], swing, where,
        text: `Fight ${where}: ${result}` + (Math.abs(swing) >= 500 ? `, ${swing > 0 ? "Radiant" : "Dire"} +${Math.abs(Math.round(swing / 100) * 100).toLocaleString("en")} gold` : "") });
    }
    cur = [];
  };
  for (const e of kills) {
    if (cur.length) {
      const last = cur[cur.length - 1];
      const cx = cur.reduce((a, k) => a + (k.x ?? 0), 0) / cur.length, cy = cur.reduce((a, k) => a + (k.y ?? 0), 0) / cur.length;
      if (e.t - last.t > 18 || Math.hypot((e.x ?? cx) - cx, (e.y ?? cy) - cy) > 3000) close();
    }
    cur.push(e);
  }
  close();
  return out;
}

// Smoke of Deceit, from the game's item data: 50 seconds, applied to allies within 1200, broken within 1025 of an
// enemy hero or tower; allies who come within 300 of a still-smoked caster get it too.
const SMOKE = { duration: 50, apply: 1200, breaks: 1025, join: 300 };
export interface Smoke { t: number; user: number; team: number; x: number; y: number; heroes: { slot: number; from: number; to: number }[]; end: number }

// Every Smoke of Deceit used: who was under it and for how long. The replay records the use, not when the smoke
// broke, so the end is worked out from positions (near an enemy hero or tower) and is approximate.
export function findSmokes(d: MatchData): Smoke[] {
  // Newer replays record every hero's time under smoke exactly: group those by team and start time.
  const exact = d.events.filter((e) => e.type === "invis" && e.name === "smoke_of_deceit" && e.hero >= 0 && d.heroes[e.hero] && (e.t1 ?? e.t) > e.t);
  if (exact.length) {
    const groups: Smoke[] = [];
    for (const e of exact) {
      const team = d.heroes[e.hero].team, at = heroAt(d, e.hero, e.t);
      let g = groups.find((m) => m.team === team && e.t - m.t < 50 && e.t >= m.t - 1 && m.heroes.some((h) => { const p = heroAt(d, h.slot, e.t); return Math.hypot(p.x - at.x, p.y - at.y) < 1500; }));
      if (!g) { const user = d.events.find((u) => u.type === "item_use" && u.name === "smoke_of_deceit" && Math.abs(u.t - e.t) < 2 && u.hero >= 0 && d.heroes[u.hero]?.team === team); g = { t: e.t, user: user ? user.hero : e.hero, team, x: at.x, y: at.y, heroes: [], end: e.t }; groups.push(g); }
      const mine = g.heroes.find((h) => h.slot === e.hero);
      if (mine) mine.to = Math.max(mine.to, e.t1!); else g.heroes.push({ slot: e.hero, from: e.t, to: e.t1! });
      g.end = Math.max(g.end, e.t1!);
    }
    return groups.filter((g) => g.t >= -60);   // not the smokes of the pre-game shuffle
  }
  const out: Smoke[] = [], towers = d.static.filter((s) => s.kind === "tower");
  const near = (ax: number, ay: number, bx: number, by: number, r: number) => (ax - bx) ** 2 + (ay - by) ** 2 <= r * r;
  for (const e of d.events) {
    if (e.type !== "item_use" || e.name !== "smoke_of_deceit" || e.hero < 0 || !d.heroes[e.hero]) continue;
    const team = d.heroes[e.hero].team, at = heroAt(d, e.hero, e.t);
    if (out.some((o) => o.user === e.hero && Math.abs(o.t - e.t) < 3)) continue;   // the second cast inside the same smoke
    const on = new Map<number, { from: number; to: number }>();
    for (const h of d.heroes) { if (h.team !== team) continue; const st = heroAt(d, h.slot, e.t); if (st.alive && near(st.x, st.y, at.x, at.y, SMOKE.apply)) on.set(h.slot, { from: e.t, to: e.t + SMOKE.duration }); }
    const done = new Set<number>();
    for (let t = e.t; t <= e.t + SMOKE.duration; t += 1) {
      const st = d.heroes.map((h) => heroAt(d, h.slot, t));
      const caster = on.get(e.hero), casterOn = !!caster && !done.has(e.hero);
      for (const h of d.heroes) {
        if (h.team !== team || !st[h.slot].alive) { if (on.has(h.slot) && !done.has(h.slot) && !st[h.slot].alive) { on.get(h.slot)!.to = t; done.add(h.slot); } continue; }
        if (!on.has(h.slot) && casterOn && near(st[h.slot].x, st[h.slot].y, st[e.hero].x, st[e.hero].y, SMOKE.join)) on.set(h.slot, { from: t, to: e.t + SMOKE.duration });
        if (!on.has(h.slot) || done.has(h.slot)) continue;
        const me = st[h.slot];
        const seen = d.heroes.some((o) => o.team !== team && st[o.slot].alive && near(me.x, me.y, st[o.slot].x, st[o.slot].y, SMOKE.breaks))
          || towers.some((b) => b.team !== team && (b.death_t == null || t < b.death_t) && near(me.x, me.y, b.x, b.y, SMOKE.breaks));
        if (seen) { on.get(h.slot)!.to = t; done.add(h.slot); }
      }
    }
    const heroes = [...on].map(([slot, v]) => ({ slot, ...v })).filter((h) => h.to > h.from);
    if (heroes.length) out.push({ t: e.t, user: e.hero, team, x: at.x, y: at.y, heroes, end: Math.max(...heroes.map((h) => h.to)) });
  }
  return out;
}

export interface Moment { t: number; kind: "roshan" | "tormentor" | "tower" | "barracks" | "aegis" | "smoke"; team: number; label: string }

// Objectives worth a mark on the timeline.
export function keyMoments(d: MatchData): Moment[] {
  const out: Moment[] = [];
  for (const e of d.events) {
    if (e.type === "roshan_kill") out.push({ t: e.t, kind: "roshan", team: e.team || 0, label: "Roshan killed" });
    else if (e.type === "tormentor_kill") out.push({ t: e.t, kind: "tormentor", team: e.team || 0, label: "Tormentor killed" });
    else if (e.type === "building_kill") {
      const n = e.name || "", rax = n.includes("rax");
      if (n.includes("tower") || rax) out.push({ t: e.t, kind: rax ? "barracks" : "tower", team: e.team || 0, label: `${n.includes("goodguys") || n.includes("good_") ? "Radiant" : "Dire"} ${rax ? "barracks" : "tower"} falls` });
    }
  }
  return out;
}

export interface HeroTimeline {
  items: { t: number; item: string }[];                 // first time each item sits in the six main slots
  abilities: { name: string; label: string; times: number[] }[];   // most-cast abilities, most first
}

const SKIP = new Set(["tango", "tango_single", "clarity", "flask", "faerie_fire", "enchanted_mango", "tpscroll", "ward_observer", "ward_sentry", "ward_dispenser",
  "dust", "smoke_of_deceit", "blood_grenade", "branches", "bottle", "famango", "great_famango", "infused_raindrop", "aegis", "cheese"]);

export function heroTimeline(d: MatchData, slot: number): HeroTimeline {
  const seen = new Set<string>(), items: HeroTimeline["items"] = [];
  for (const c of d.inventory[slot] || []) {
    for (const it of c.items.slice(0, 6)) {
      if (it && !seen.has(it) && !SKIP.has(it) && !it.startsWith("recipe")) { seen.add(it); items.push({ t: c.t, item: it }); }
    }
  }
  const prefix = d.heroes[slot].name.replace("npc_dota_hero_", "") + "_";
  const casts = new Map<string, number[]>();
  for (const e of d.events) {
    if (e.type !== "ability" || e.hero !== slot || !e.name) continue;
    if (!casts.has(e.name)) casts.set(e.name, []);
    const a = casts.get(e.name)!;
    if (!a.length || e.t - a[a.length - 1] > 1) a.push(e.t);   // one cast can log several rows
  }
  const abilities = [...casts.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5)
    .map(([name, times]) => ({ name, times, label: name.replace(prefix, "").replace(/_/g, " ") }));
  return { items, abilities };
}

// Day for the first five minutes after the horn, then alternating every five.
export const isNight = (t: number) => t >= 0 && Math.floor(t / 300) % 2 === 1;
