// The shape of the map, shared by the 2D and 3D views: ground levels, trees (and which are cut at a given moment),
// and line-of-sight vision built from them. Loaded on demand; every view works without it, just less exactly.
import type { MatchData } from "./types";
import { heroAt, idxAt } from "./timeline";
import { isNight } from "./study";

export interface World {
  grid: { w: number; h: number; minX: number; minY: number; edge: number };
  elev: Uint8Array;            // ground level per cell, 255 = off the map
  trees: Int16Array;           // x0, y0, x1, y1, …
  treeIdOffset: number;
  treeCell: Int32Array;        // per cell: tree index + 1, or 0
}

let cache: Promise<World | null> | null = null;
export function loadWorld(patch: string): Promise<World | null> {
  if (!patch.startsWith("7.42")) return Promise.resolve(null);   // the only map measured so far
  return (cache ||= fetch("/maps/7.42/world.json").then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j) return null;
    const bin = atob(j.elev), elev = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) elev[i] = bin.charCodeAt(i);
    const trees = Int16Array.from(j.trees as number[]), g = j.grid, treeCell = new Int32Array(g.w * g.h);
    for (let i = 0; i < trees.length; i += 2) { const cx = Math.floor((trees[i] - g.minX) / g.edge), cy = Math.floor((trees[i + 1] - g.minY) / g.edge); if (cx >= 0 && cy >= 0 && cx < g.w && cy < g.h) treeCell[cy * g.w + cx] = i / 2 + 1; }
    return { grid: g, elev, trees, treeIdOffset: j.treeIdOffset || 0, treeCell };
  }).catch(() => null));
}

export function level(w: World, x: number, y: number): number {
  const g = w.grid, cx = Math.floor((x - g.minX) / g.edge), cy = Math.floor((y - g.minY) / g.edge);
  return cx < 0 || cy < 0 || cx >= g.w || cy >= g.h ? 255 : w.elev[cy * g.w + cx];
}

// ---- trees cut and regrown, from the replay ----
export interface TreeLog { times: Float64Array; index: Int32Array; down: Uint8Array }   // in time order
export function treeLog(d: MatchData, w: World): TreeLog | null {
  const ev = d.events.filter((e) => e.type === "tree_cut" || e.type === "tree_grow");
  if (!ev.length) return null;   // replays parsed before trees were recorded
  const n = w.trees.length / 2, rows = ev.map((e) => ({ t: e.t, i: Number(e.name) - w.treeIdOffset, down: e.type === "tree_cut" })).filter((r) => r.i >= 0 && r.i < n);
  return { times: Float64Array.from(rows.map((r) => r.t)), index: Int32Array.from(rows.map((r) => r.i)), down: Uint8Array.from(rows.map((r) => (r.down ? 1 : 0))) };
}
// which trees are down at time t (1 = cut); `out` is reused between calls
export function treesDown(log: TreeLog | null, w: World, t: number, out?: Uint8Array): Uint8Array {
  const down = out && out.length === w.trees.length / 2 ? out : new Uint8Array(w.trees.length / 2);
  down.fill(0);
  if (log) for (let k = 0; k < log.times.length && log.times[k] <= t; k++) down[log.index[k]] = log.down[k];
  return down;
}

// ---- who is hidden: invisibility and smoke intervals the game recorded ----
export function invisibleAt(d: MatchData, slot: number, t: number): string | null {
  for (const e of d.events) { if (e.t > t) break; if (e.type === "invis" && e.hero === slot && (e.t1 ?? e.t) > t) return e.name || "invisible"; }
  return null;
}

// ---- vision ----
// A grid of 128-unit cells over the map. A cell is seen by a team when it lies within the sight radius of one of its
// living units, is not on higher ground than that unit, and the straight line to it crosses no higher ground and no
// standing tree on the unit's level or above. Spell vision and flying vision are not modelled.
export const VIS = { cell: 128 };
export interface Vision { w: number; h: number; minX: number; minY: number; seen: Uint8Array }

function light(vis: Vision, w: World, down: Uint8Array | null, x: number, y: number, r: number) {
  const g = w.grid, src = level(w, x, y); if (src === 255) return;
  const c = VIS.cell, cx = (x - vis.minX) / c, cy = (y - vis.minY) / c, rc = r / c;
  const x0 = Math.max(0, Math.floor(cx - rc)), x1 = Math.min(vis.w - 1, Math.ceil(cx + rc)), y0 = Math.max(0, Math.floor(cy - rc)), y1 = Math.min(vis.h - 1, Math.ceil(cy + rc));
  for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
    const k = j * vis.w + i; if (vis.seen[k]) continue;
    const tx = vis.minX + (i + 0.5) * c, ty = vis.minY + (j + 0.5) * c, dx = tx - x, dy = ty - y, dist = Math.hypot(dx, dy);
    if (dist > r) continue;
    const tl = level(w, tx, ty); if (tl !== 255 && tl > src) continue;
    let clear = true;
    for (let s = 96; s < dist - 48; s += 56) {   // walk the line of sight
      const px = x + (dx * s) / dist, py = y + (dy * s) / dist, gx = Math.floor((px - g.minX) / g.edge), gy = Math.floor((py - g.minY) / g.edge);
      if (gx < 0 || gy < 0 || gx >= g.w || gy >= g.h) continue;
      const cell = gy * g.w + gx, lv = w.elev[cell];
      if (lv !== 255 && lv > src) { clear = false; break; }
      const tree = w.treeCell[cell];
      if (tree && !(down && down[tree - 1]) && (lv === 255 || lv >= src)) { clear = false; break; }
    }
    if (clear) vis.seen[k] = 255;
  }
}

export function newVision(w: World): Vision {
  const g = w.grid, vw = Math.ceil((g.w * g.edge) / VIS.cell), vh = Math.ceil((g.h * g.edge) / VIS.cell);
  return { w: vw, h: vh, minX: g.minX, minY: g.minY, seen: new Uint8Array(vw * vh) };
}
export function computeVision(vis: Vision, d: MatchData, w: World, down: Uint8Array | null, team: number, t: number) {
  vis.seen.fill(0);
  const night = isNight(t);
  for (const h of d.heroes) { if (h.team !== team) continue; const st = heroAt(d, h.slot, t); if (st.alive) light(vis, w, down, st.x, st.y, night ? 800 : 1800); }
  for (const s of d.static) {
    if (s.team !== team || (s.death_t != null && t >= s.death_t)) continue;
    if (s.kind === "tower") light(vis, w, down, s.x, s.y, night ? 800 : 1900); else if (s.kind === "ancient" || s.kind === "barracks" || s.kind === "fountain") light(vis, w, down, s.x, s.y, 1200);
  }
  for (const wd of d.wards) if (wd.team === team && wd.type === "obs" && t >= wd.t0 && (wd.t1 == null || t < wd.t1)) light(vis, w, down, wd.x, wd.y, 1600);
  const C = d.creeps;
  if (C.t.length) { const si = idxAt(C.t, t); for (const id of C.bySample[si]) { if (C.kind[id] !== team - 2) continue; const o = C.off[id] + si - C.start[id]; light(vis, w, down, C.x[o], C.y[o], night ? 800 : 750); } }
}
export function seenAt(vis: Vision, x: number, y: number): boolean {
  const i = Math.floor((x - vis.minX) / VIS.cell), j = Math.floor((y - vis.minY) / VIS.cell);
  return i >= 0 && j >= 0 && i < vis.w && j < vis.h && vis.seen[j * vis.w + i] > 0;
}

// True sight that reveals an invisible hero: an enemy sentry within 1,050 or an enemy tower within 700. Smoke ignores both.
export function revealed(d: MatchData, slot: number, t: number, x: number, y: number, how: string): boolean {
  if (how.includes("smoke")) return false;
  const team = d.heroes[slot].team;
  for (const wd of d.wards) if (wd.type === "sentry" && wd.team !== team && t >= wd.t0 && (wd.t1 == null || t < wd.t1) && Math.hypot(wd.x - x, wd.y - y) <= 1050) return true;
  for (const s of d.static) if (s.kind === "tower" && s.team !== team && (s.death_t == null || t < s.death_t) && Math.hypot(s.x - x, s.y - y) <= 700) return true;
  return false;
}
