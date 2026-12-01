import type { MatchData, SeriesKey } from "./types";

// Last index i with arr[i] <= t (arr ascending). Returns 0 if t < arr[0].
export function idxAt(arr: number[], t: number): number {
  let lo = 0, hi = arr.length - 1;
  if (!arr.length || t <= arr[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export interface HeroState {
  x: number; y: number; hp: number; maxHp: number; mana: number; maxMana: number;
  level: number; alive: boolean; netWorth: number; gold: number; xp: number; lh: number; dn: number;
}

// Linear interpolation of position between ~1 s samples; no interpolation across deaths/teleports.
export function heroAt(d: MatchData, slot: number, t: number): HeroState {
  const T = d.frames.t, s = d.frames.heroes[slot];
  const i = idxAt(T, t), j = Math.min(i + 1, T.length - 1);
  const g = (k: SeriesKey, n: number) => s[k][n];
  let x = g("x", i), y = g("y", i);
  if (j !== i && g("alive", i) === g("alive", j)) {
    const dx = g("x", j) - x, dy = g("y", j) - y;
    if (Math.hypot(dx, dy) < 1500) {
      const u = Math.min(1, Math.max(0, (t - T[i]) / (T[j] - T[i] || 1)));
      x += dx * u; y += dy * u;
    }
  }
  return {
    x, y, hp: g("hp", i), maxHp: g("max_hp", i), mana: g("mana", i), maxMana: g("max_mana", i), level: g("level", i),
    alive: g("alive", i) === 1, netWorth: g("net_worth", i), gold: g("gold", i), xp: g("xp", i), lh: g("lh", i), dn: g("dn", i),
  };
}

// Radiant minus Dire, per frame.
export function advantage(d: MatchData, key: "net_worth" | "xp"): number[] {
  return d.frames.t.map((_, i) => {
    let v = 0;
    d.heroes.forEach((h) => { v += (h.team === 2 ? 1 : -1) * d.frames.heroes[h.slot][key][i]; });
    return v;
  });
}

// Number of entries <= t in an ascending array.
export function countUpTo(arr: number[], t: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= t) lo = mid + 1; else hi = mid; }
  return lo;
}

// Per-hero ascending kill / death / assist times, for a K/D/A readout at any time.
export function kdaTimes(d: MatchData): { k: number[]; d: number[]; a: number[] }[] {
  const out = d.heroes.map(() => ({ k: [] as number[], d: [] as number[], a: [] as number[] }));
  for (const e of d.events) {
    if (e.type !== "kill" || e.extra?.includes("reincarnated")) continue;
    if (e.hero >= 0) out[e.hero].k.push(e.t);
    if (e.target >= 0) out[e.target].d.push(e.t);
    const m = /assists=([\d,]+)/.exec(e.extra || "");
    if (m) for (const s of m[1].split(",")) if (Number(s) !== e.hero) out[Number(s)]?.a.push(e.t);
  }
  return out;
}

export function inventoryAt(d: MatchData, slot: number, t: number): string[] {
  const inv = d.inventory[slot] || [];
  let cur: string[] = [];
  for (const c of inv) { if (c.t <= t) cur = c.items; else break; }
  return cur;
}

// Derive the view rectangle from the replay itself (camera bounds ∪ observed unit extents ∪ static
// entities), padded and squared. Nothing is assumed about the old ±8192 map.
export function viewBounds(d: MatchData): { x0: number; y0: number; size: number } {
  const xs: number[] = [], ys: number[] = [];
  for (const k of ["camera_min", "camera_max", "observed_min", "observed_max"]) {
    const b = d.meta.bounds?.[k];
    if (b && isFinite(b[0]) && isFinite(b[1])) { xs.push(b[0]); ys.push(b[1]); }
  }
  for (const s of d.static) { xs.push(s.x); ys.push(s.y); }
  const pad = 350;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad, minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  const size = Math.max(maxX - minX, maxY - minY);
  return { x0: (minX + maxX) / 2 - size / 2, y0: (minY + maxY) / 2 - size / 2, size };
}
