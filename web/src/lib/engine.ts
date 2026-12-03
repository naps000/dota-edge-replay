// The replay engine: turns the parsed match (samples once a second, events, creep tracks) into the exact state of
// every unit at any moment, the way a game client would hold it. Views only draw what it reports.
//
// What it works out, once, when a match is opened:
//   - a smooth path through each hero's samples, with blinks and teleports kept as jumps rather than slides
//   - which way each hero faces: along its movement, or at what it is attacking
//   - what each hero is doing every second: dead, casting, running, attacking (only when something in reach is
//     actually losing health, or a building is in range), or idle
//   - when each hero is invisible or under smoke
// Asking for a moment (`at(t)`) then costs a few array reads per unit and allocates nothing, so it runs every frame
// on a phone.
import { CreepKind, type MatchData } from "./types";
import type { Smoke } from "./study";

export const enum Act { Idle, Run, Attack, Cast, Dead }
export const ACT_NAME = ["idle", "run", "attack", "cast", "die"] as const;

export interface HeroNow {
  slot: number; team: number;
  x: number; y: number; yaw: number;          // yaw in radians, 0 = east, counter-clockwise (world axes)
  alive: boolean; hp: number; maxHp: number; mana: number; maxMana: number; level: number;
  act: Act; targetX: number; targetY: number;   // what it attacks or casts at (its own position when nothing)
  speed: number;                                 // world units per second
  hidden: string | null;                         // the invisibility it is under, if any ("smoke_of_deceit", …)
  deadFor: number;                               // seconds since it died (0 while alive)
  jumped: boolean;                               // it blinked or teleported within the last half second
}
export interface CreepNow { id: number; x: number; y: number; yaw: number; kind: number; big: boolean; hp: number; act: Act; dying: number }

const JUMP = 1150;        // further than this between two samples a second apart is a blink or teleport, not a walk
const RUN_SPEED = 90;     // slower than this is standing
const DYING = 1.4;        // seconds a dead creep stays on the ground

export class ReplayEngine {
  readonly heroes: HeroNow[];
  readonly creeps: CreepNow[] = [];
  creepCount = 0;
  private T: Float64Array; private n: number;
  private X: Float32Array[] = []; private Y: Float32Array[] = []; private alive: Uint8Array[] = [];
  private jump: Uint8Array[] = []; private act: Uint8Array[] = []; private yaw: Float32Array[] = [];
  private tx: Float32Array[] = []; private ty: Float32Array[] = [];
  private invis: { t0: number; t1: number; name: string }[][] = [];
  private died: Float64Array[] = [];
  private creepEnd: Float64Array; private cyaw: Float32Array;

  constructor(private d: MatchData, smokes: Smoke[] = []) {
    const T = (this.T = Float64Array.from(d.frames.t)), n = (this.n = T.length);
    this.heroes = d.heroes.map((h) => ({ slot: h.slot, team: h.team, x: 0, y: 0, yaw: 0, alive: false, hp: 0, maxHp: 0, mana: 0, maxMana: 0, level: 0, act: Act.Idle, targetX: 0, targetY: 0, speed: 0, hidden: null, deadFor: 0, jumped: false }));
    for (const h of d.heroes) {
      const s = d.frames.heroes[h.slot];
      this.X[h.slot] = Float32Array.from(s.x); this.Y[h.slot] = Float32Array.from(s.y); this.alive[h.slot] = Uint8Array.from(s.alive);
      const died = (this.died[h.slot] = new Float64Array(n)); let since = -1e9;
      for (let i = 0; i < n; i++) { if (!s.alive[i] && (i === 0 || s.alive[i - 1])) since = T[i]; died[i] = since; }
      const jump = (this.jump[h.slot] = new Uint8Array(n));
      for (let i = 0; i + 1 < n; i++) { const dt = T[i + 1] - T[i] || 1; if (Math.hypot(s.x[i + 1] - s.x[i], s.y[i + 1] - s.y[i]) / dt > JUMP || s.alive[i] !== s.alive[i + 1]) jump[i] = 1; }
    }
    // invisibility: the game's own intervals where the replay has them, else the smokes worked out from positions
    for (const h of d.heroes) this.invis[h.slot] = [];
    let recorded = false;
    for (const e of d.events) if (e.type === "invis" && e.hero >= 0 && this.invis[e.hero]) { recorded = true; this.invis[e.hero].push({ t0: e.t, t1: e.t1 ?? e.t, name: e.name || "invisible" }); }
    if (!recorded) for (const m of smokes) for (const x of m.heroes) this.invis[x.slot]?.push({ t0: x.from, t1: x.to, name: "smoke_of_deceit" });

    // casts per hero, to mark the second they happen in
    const casts: number[][] = d.heroes.map(() => []);
    const castAt: { x: number; y: number }[][] = d.heroes.map(() => []);
    for (const e of d.events) if (e.type === "ability" && e.hero >= 0 && casts[e.hero]) { casts[e.hero].push(e.t); castAt[e.hero].push({ x: e.x || 0, y: e.y || 0 }); }

    // what every hero is doing in each one-second step, and what it faces
    const C = d.creeps, towers = d.static.filter((s) => s.kind === "tower" || s.kind === "barracks" || s.kind === "ancient");
    for (const h of d.heroes) {
      const slot = h.slot, X = this.X[slot], Y = this.Y[slot], act = (this.act[slot] = new Uint8Array(n)), yaw = (this.yaw[slot] = new Float32Array(n)), tx = (this.tx[slot] = new Float32Array(n)), ty = (this.ty[slot] = new Float32Array(n));
      let facing = h.team === 2 ? Math.PI / 4 : -Math.PI * 0.75, ci = 0;   // each side starts facing the other
      for (let i = 0; i < n; i++) {
        const j = Math.min(n - 1, i + 1), dt = T[j] - T[i] || 1, x = X[i], y = Y[i]; tx[i] = x; ty[i] = y;
        if (!this.alive[slot][i]) { act[i] = Act.Dead; yaw[i] = facing; continue; }
        const speed = this.jump[slot][i] ? 0 : Math.hypot(X[j] - x, Y[j] - y) / dt;
        while (ci < casts[slot].length && casts[slot][ci] < T[i] - 0.25) ci++;
        if (ci < casts[slot].length && casts[slot][ci] < T[i] + 0.75) {
          act[i] = Act.Cast; const c = castAt[slot][ci];
          if (c.x || c.y) { tx[i] = c.x; ty[i] = c.y; if (Math.hypot(c.x - x, c.y - y) > 60) facing = Math.atan2(c.y - y, c.x - x); }
        } else if (speed >= RUN_SPEED) { act[i] = Act.Run; facing = Math.atan2(Y[j] - y, X[j] - x); }
        else {
          // standing still: it is attacking only if something hostile in reach is losing health right now
          let best = 1e12, bx = 0, by = 0;
          for (const o of d.heroes) {
            if (o.team === h.team || !this.alive[o.slot][i]) continue;
            const s = d.frames.heroes[o.slot], r = (s.x[i] - x) ** 2 + (s.y[i] - y) ** 2;
            if (r < 720 * 720 && r < best && s.hp[j] < s.hp[i]) { best = r; bx = s.x[i]; by = s.y[i]; }
          }
          if (best === 1e12 && C.t.length) {
            const si = lowerIdx(C.t, T[i]);
            for (const id of C.bySample[si] || []) {
              const k = C.kind[id]; if (k === h.team - 2) continue;
              const o = C.off[id] + si - C.start[id], r = (C.x[o] - x) ** 2 + (C.y[o] - y) ** 2;
              if (r >= 650 * 650 || r >= best) continue;
              const last = si + 1 >= C.start[id] + C.len[id];   // gone by the next sample, or hurt in between
              if (last || C.hp[o + 1] < C.hp[o]) { best = r; bx = C.x[o]; by = C.y[o]; }
            }
          }
          if (best === 1e12) for (const b of towers) { if (b.team === h.team || (b.death_t != null && T[i] >= b.death_t)) continue; const r = (b.x - x) ** 2 + (b.y - y) ** 2; if (r < 760 * 760 && r < best) { best = r; bx = b.x; by = b.y; } }
          if (best < 1e12) { act[i] = Act.Attack; tx[i] = bx; ty[i] = by; facing = Math.atan2(by - y, bx - x); } else act[i] = Act.Idle;
        }
        yaw[i] = facing;
      }
    }
    // when each creep's track ends (it died or left)
    this.creepEnd = new Float64Array(C.start.length); this.cyaw = new Float32Array(C.start.length).fill(NaN);
    for (let id = 0; id < C.start.length; id++) this.creepEnd[id] = C.t[Math.min(C.t.length - 1, C.start[id] + C.len[id] - 1)] ?? 0;
  }

  /** Bring every unit to time t. The `heroes` and `creeps` arrays are updated in place. */
  at(t: number): void {
    const { T, n, d } = this, i = Math.max(0, Math.min(n - 1, lowerIdx(T, t))), j = Math.min(n - 1, i + 1), span = T[j] - T[i] || 1, u = Math.max(0, Math.min(1, (t - T[i]) / span));
    for (const H of this.heroes) {
      const s = d.frames.heroes[H.slot], X = this.X[H.slot], Y = this.Y[H.slot], jump = this.jump[H.slot];
      H.alive = !!this.alive[H.slot][i]; H.hp = s.hp[i]; H.maxHp = s.max_hp[i]; H.mana = s.mana[i]; H.maxMana = s.max_mana[i]; H.level = s.level[i];
      if (jump[i] || i === j) { H.x = X[i]; H.y = Y[i]; H.speed = 0; }
      else {
        // a curve through the neighbouring samples, so paths bend instead of turning in straight segments
        const a = i > 0 && !jump[i - 1] ? i - 1 : i, b = j + 1 < n && !jump[j] ? j + 1 : j;
        H.x = spline(X[a], X[i], X[j], X[b], u); H.y = spline(Y[a], Y[i], Y[j], Y[b], u);
        H.speed = Math.hypot(X[j] - X[i], Y[j] - Y[i]) / span;
      }
      H.jumped = (i > 0 && !!jump[i - 1] && u < 0.5 && !!this.alive[H.slot][i] && !!this.alive[H.slot][i - 1]) || (!!jump[i] && u > 0.5 && !!this.alive[H.slot][j] && H.alive);
      H.act = this.act[H.slot][i]; H.targetX = this.tx[H.slot][i]; H.targetY = this.ty[H.slot][i];
      H.yaw = turn(this.yaw[H.slot][i], this.yaw[H.slot][j], jump[i] ? 0 : u);
      H.deadFor = H.alive ? 0 : Math.max(0, t - this.died[H.slot][i]);
      H.hidden = null;
      for (const v of this.invis[H.slot]) { if (v.t0 > t) break; if (v.t1 > t) { H.hidden = v.name; break; } }
    }
    // creeps: the living ones, then those that fell in the last moments
    const C = d.creeps; let k = 0;
    if (C.t.length) {
      const si = lowerIdx(C.t, t), cu = si + 1 < C.t.length ? Math.max(0, Math.min(1, (t - C.t[si]) / (C.t[si + 1] - C.t[si] || 1))) : 0;
      const put = (id: number, dying: number) => {
        const end = C.start[id] + C.len[id] - 1, at0 = Math.min(si, end), o = C.off[id] + at0 - C.start[id];
        let x = C.x[o], y = C.y[o], dx = 0, dy = 0;
        if (!dying && si < end) { dx = C.x[o + 1] - x; dy = C.y[o + 1] - y; x += dx * cu; y += dy * cu; } else if (at0 > C.start[id]) { dx = x - C.x[o - 1]; dy = y - C.y[o - 1]; }
        const c = this.creeps[k] || (this.creeps[k] = { id: 0, x: 0, y: 0, yaw: 0, kind: 0, big: false, hp: 0, act: Act.Idle, dying: 0 }); k++;
        const moving = Math.hypot(dx, dy) > 40;
        c.id = id; c.x = x; c.y = y; c.kind = C.kind[id]; c.big = !!C.big[id]; c.hp = C.hp[o] / 100; c.dying = dying;
        if ((moving || Number.isNaN(this.cyaw[id])) && (dx || dy)) this.cyaw[id] = Math.atan2(dy, dx);   // a creep keeps facing the way it last walked
        c.yaw = Number.isNaN(this.cyaw[id]) ? (c.kind === CreepKind.Dire ? -Math.PI * 0.75 : Math.PI / 4) : this.cyaw[id];
        c.act = dying ? Act.Dead : moving ? Act.Run : c.kind <= CreepKind.Dire ? Act.Attack : Act.Idle;   // a lane creep that stands still is fighting
      };
      for (const id of C.bySample[si]) put(id, 0);
      if (si > 0) for (const id of C.bySample[si - 1]) { if (C.start[id] + C.len[id] - 1 < si && C.kind[id] < CreepKind.Roshan) { const age = t - this.creepEnd[id]; if (age >= 0 && age < DYING) put(id, Math.max(0.01, age / DYING)); } }
    }
    // a lane creep that is fighting turns to the nearest enemy in reach, creep or hero
    for (let a = 0; a < k; a++) {
      const c = this.creeps[a]; if (c.act !== Act.Attack) continue;
      let best = 700 * 700, bx = 0, by = 0, found = false;
      for (let b = 0; b < k; b++) { const o = this.creeps[b]; if (o.kind > CreepKind.Dire || o.kind === c.kind || o.dying) continue; const r = (o.x - c.x) ** 2 + (o.y - c.y) ** 2; if (r < best) { best = r; bx = o.x; by = o.y; found = true; } }
      for (const H of this.heroes) { if (!H.alive || H.team - 2 === c.kind) continue; const r = (H.x - c.x) ** 2 + (H.y - c.y) ** 2; if (r < best) { best = r; bx = H.x; by = H.y; found = true; } }
      if (found) c.yaw = Math.atan2(by - c.y, bx - c.x);
    }
    this.creepCount = k;
  }
}

// largest index whose time is at or before t
function lowerIdx(T: ArrayLike<number>, t: number): number {
  let lo = 0, hi = T.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (T[mid] <= t) lo = mid; else hi = mid - 1; }
  return lo;
}
// Catmull-Rom through p1..p2 with neighbours p0 and p3
function spline(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const u2 = u * u, u3 = u2 * u;
  return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (3 * p1 - p0 - 3 * p2 + p3) * u3);
}
// from angle a to angle b the short way round
function turn(a: number, b: number, u: number): number {
  let dlt = b - a; while (dlt > Math.PI) dlt -= 2 * Math.PI; while (dlt < -Math.PI) dlt += 2 * Math.PI;
  return a + dlt * Math.min(1, u * 2.2);   // heroes turn quickly: the turn is done before the next sample
}
