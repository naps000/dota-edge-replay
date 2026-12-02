// Map geometry shared by 2D and 3D: backdrop rectangle, elevation grid, trees, and the fog-of-war grid.
import { ASSET, inflate } from './data.js';

// 7.42 backdrop: world rectangle covered by the image (calibrated on all 22 towers in the main app)
export const MAP = { x0: -9990, ytop: 10127, w: 4096 * 4.878, h: 4096 * 5.1015 };
export const toU = x => (x - MAP.x0) / MAP.w;   // 0..1 across the image
export const toV = y => (MAP.ytop - y) / MAP.h; // 0..1 down the image

export const GRID = { w: 320, h: 328, minX: -10240, minY: -10752, edge: 64 };
export let elev = null; // Uint8Array, levels 0 (river) .. ~10, 255 = off map

async function gz(url) {
  return inflate(await (await fetch(url)).arrayBuffer());
}

export async function loadElevation() {
  if (!elev) elev = await gz(`${ASSET}/elev.dat`);
  return elev;
}
export function level(x, y) {
  if (!elev) return 1;
  const cx = Math.floor((x - GRID.minX) / GRID.edge), cy = Math.floor((y - GRID.minY) / GRID.edge);
  if (cx < 0 || cy < 0 || cx >= GRID.w || cy >= GRID.h) return 255;
  return elev[cy * GRID.w + cx];
}

let trees = null;
export async function loadTrees() {
  if (!trees) trees = new Int16Array(await (await fetch(`${ASSET}/trees.bin`)).arrayBuffer());
  return trees;
}

// ---- fog of war (approximate) ----
// A 128x128 grid over x,y in [-9600, 9600]. A cell is lit for a team when it is inside the vision radius of one
// of that team's live units and not on higher ground than that unit. Trees, smoke, invisibility and
// ability vision are ignored, so this is a rough guide, not Valve's exact line of sight.
export const FOG = { n: 128, min: -9600, size: 19200 };
const cell = FOG.size / FOG.n;
export const fogGrid = { 2: new Uint8Array(FOG.n * FOG.n), 3: new Uint8Array(FOG.n * FOG.n) };

function light(g, x, y, r) {
  const lv = level(x, y);
  const n = FOG.n;
  const cx = (x - FOG.min) / cell, cy = (y - FOG.min) / cell, rc = r / cell;
  const x0 = Math.max(0, Math.floor(cx - rc)), x1 = Math.min(n - 1, Math.ceil(cx + rc));
  const y0 = Math.max(0, Math.floor(cy - rc)), y1 = Math.min(n - 1, Math.ceil(cy + rc));
  const r2 = rc * rc;
  for (let j = y0; j <= y1; j++) {
    const dy = j + 0.5 - cy;
    for (let i = x0; i <= x1; i++) {
      const dx = i + 0.5 - cx;
      if (dx * dx + dy * dy > r2) continue;
      const k = j * n + i;
      if (g[k]) continue;
      const wl = level(FOG.min + (i + 0.5) * cell, FOG.min + (j + 0.5) * cell);
      if (wl === 255 || wl <= lv) g[k] = 255;
    }
  }
}

const tmp = {};
export function computeFog(match, t) {
  const day = match.isDay(t);
  for (const team of [2, 3]) {
    const g = fogGrid[team];
    g.fill(0);
    for (const h of match.heroes) {
      if (h.team !== team) continue;
      const s = match.hero(h.slot, t, tmp);
      if (!s.alive) continue;
      light(g, s.x, s.y, day ? h.day : h.night);
    }
    for (const w of match.wardsAt(t)) if (w.team === team && w.type === 'obs') light(g, w.x, w.y, 1500);
    for (const b of match.buildings) {
      if (b.team !== team || !match.buildingAlive(b, t)) continue;
      light(g, b.x, b.y, b.kind === 'tower' ? (day ? 1900 : 800) : b.kind === 'ancient' ? 1800 : 900);
    }
    match.creepsAt(t, (c, x, y) => { if (c.team === team && c.kind === 'lane') light(g, x, y, day ? 1200 : 750); });
  }
}
export function visible(team, x, y) {
  const i = Math.floor((x - FOG.min) / cell), j = Math.floor((y - FOG.min) / cell);
  if (i < 0 || j < 0 || i >= FOG.n || j >= FOG.n) return false;
  return fogGrid[team][j * FOG.n + i] > 0;
}
