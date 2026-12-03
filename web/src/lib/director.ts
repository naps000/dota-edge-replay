// The director: where a spectator's camera should look at every second of a match, worked out ahead of time so the
// camera arrives before things happen. Kills come first (it moves there a few seconds early and stays a moment
// after), then whichever hero is busiest: fighting, casting, taking last hits.
import type { MatchData } from "./types";

export interface Director { x: Float32Array; y: Float32Array; busy: Uint8Array; subject: Int8Array }   // one entry per frame sample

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
  return { x, y, busy, subject };
}
