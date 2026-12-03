// The director: where a spectator's camera should look at every second of a match, worked out ahead of time so the
// camera arrives before things happen. Kills come first (it moves there a few seconds early and stays a moment
// after), then whichever hero is busiest: fighting, casting, taking last hits.
import type { MatchData } from "./types";

export interface Director { x: Float32Array; y: Float32Array; busy: Uint8Array; subject: Int8Array }   // one entry per frame sample

function lower(T: number[], t: number): number { let lo = 0, hi = T.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (T[mid] <= t) lo = mid; else hi = mid - 1; } return lo; }

export function buildDirector(d: MatchData): Director {
  const T = d.frames.t, n = T.length, H = d.heroes, x = new Float32Array(n), y = new Float32Array(n), busy = new Uint8Array(n), subject = new Int8Array(n).fill(-1);
  const kills = d.events.filter((e) => e.type === "kill" && e.target >= 0 && !e.extra?.includes("reincarnated"));
  // casts per hero up to each sample
  const casts = H.map(() => new Uint16Array(n + 1));
  { const per = H.map(() => new Uint16Array(n)); let i = 0;
    for (const e of d.events) { if (e.type !== "ability" || e.hero < 0 || !per[e.hero]) continue; while (i + 1 < n && T[i + 1] <= e.t) i++; per[e.hero][i]++; }
    H.forEach((_, s) => { for (let k = 0; k < n; k++) casts[s][k + 1] = casts[s][k] + per[s][k]; }); }
  let ki = 0, cur = -1, until = 0;
  for (let i = 0; i < n; i++) {
    const t = T[i];
    while (ki < kills.length && kills[ki].t < t - 3) ki++;
    const k = ki < kills.length && kills[ki].t <= t + 6 ? kills[ki] : null;
    if (k) {
      const v = d.frames.heroes[k.target], vi = Math.min(i, n - 1), kx = k.x || v.x[vi], ky = k.y || v.y[vi];
      // before the kill the camera tracks the victim; after it, the spot where it happened
      if (k.t > t && v.alive[i]) { x[i] = v.x[i]; y[i] = v.y[i]; } else { x[i] = kx; y[i] = ky; }
      busy[i] = 2; subject[i] = k.target; cur = -1; continue;
    }
    if (cur < 0 || i >= until || !d.frames.heroes[cur].alive[i]) {
      let best = -1, pick = cur; const j = Math.min(n - 1, i + 10);
      for (const h of H) {
        const s = d.frames.heroes[h.slot]; if (!s.alive[i]) continue;
        let score = (casts[h.slot][j] - casts[h.slot][i]) * 2 + (s.lh[j] - s.lh[i]) + s.net_worth[i] / 20000;
        for (const o of H) { if (o.team === h.team) continue; const e = d.frames.heroes[o.slot]; if (e.alive[i] && Math.hypot(e.x[i] - s.x[i], e.y[i] - s.y[i]) < 1300) score += 4; }
        if (s.max_hp[i] > 0) score += (10 * Math.max(0, s.hp[i] - s.hp[j])) / s.max_hp[i];
        if (h.slot === cur) score += 1.5;   // stay with the same hero unless someone else is clearly busier
        if (score > best) { best = score; pick = h.slot; }
      }
      cur = pick; until = i + 9;
    }
    if (cur >= 0) { const s = d.frames.heroes[cur]; x[i] = s.x[i]; y[i] = s.y[i]; subject[i] = cur; busy[i] = 1; }
    else if (i > 0) { x[i] = x[i - 1]; y[i] = y[i - 1]; }
  }
  // Roshan and buildings: the camera is there from a few seconds before they fall, unless a kill already has it
  for (const e of d.events) {
    if (e.type !== "roshan_kill" && e.type !== "building_kill") continue;
    let ox = e.x || 0, oy = e.y || 0;
    if (!ox && !oy) { const b = e.type === "building_kill" ? d.static.find((s) => s.name === e.name) : d.static.find((s) => s.kind === "roshan_spawner" && e.hero >= 0 && Math.hypot(s.x - d.frames.heroes[e.hero].x[lower(T, e.t)], s.y - d.frames.heroes[e.hero].y[lower(T, e.t)]) < 2500); if (b) { ox = b.x; oy = b.y; } }
    if (!ox && !oy && e.hero >= 0) { const i = lower(T, e.t); ox = d.frames.heroes[e.hero].x[i]; oy = d.frames.heroes[e.hero].y[i]; }
    if (!ox && !oy) continue;
    const lead = e.type === "roshan_kill" ? 10 : /fort|ancient/.test(e.name || "") ? 14 : 6;
    for (let i = lower(T, e.t - lead); i < n && T[i] <= e.t + 3.5; i++) if (busy[i] !== 2 || /fort|ancient/.test(e.name || "")) { x[i] = ox; y[i] = oy; busy[i] = 3; subject[i] = -1; }
  }
  return { x, y, busy, subject };
}
