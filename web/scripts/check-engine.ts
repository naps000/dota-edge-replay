// Runs the replay engine over replays in the index and reports anything a viewer would see as broken: units at
// impossible places, heroes sliding across the map, spinning on the spot, or stuck in one action all game.
// Usage: npx tsx scripts/check-engine.ts [limit]
import fs from "node:fs";
import path from "node:path";
import { loadCreeps, loadMatch } from "../src/lib/load";
import { findSmokes } from "../src/lib/study";
import { Act, ReplayEngine } from "../src/lib/engine";

const data = path.join(__dirname, "..", "public", "data");
const index = JSON.parse(fs.readFileSync(path.join(data, "index.json"), "utf8")).matches as any[];
const limit = Number(process.argv[2]) || 40;

(async () => {
  const issues: string[] = [], share = [0, 0, 0, 0, 0]; let lhAll = 0, lhFound = 0, done = 0, steps = 0, ms = 0, jumps = 0, hiddenSteps = 0, creepPeak = 0;
  const step = Math.max(1, Math.floor(index.length / limit)), queue = index.filter((_, i) => i % step === 0).slice(0, limit);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        const d = await loadMatch(m), cr = await loadCreeps(m); if (cr) d.creeps = cr;
        const eng = new ReplayEngine(d, findSmokes(d)), T = d.frames.t, t0 = T[0], t1 = T[T.length - 1];
        const prev = d.heroes.map(() => ({ x: 0, y: 0, yaw: 0, ok: false })), acts = d.heroes.map(() => [0, 0, 0, 0, 0]);
        let slides = 0, spins = 0; const dt = 0.25, start = performance.now();
        for (let t = t0; t <= t1; t += dt) {
          eng.at(t); steps++;
          for (let i = 0; i < eng.heroes.length; i++) {
            const H = eng.heroes[i], p = prev[i];
            if (!Number.isFinite(H.x + H.y + H.yaw + H.speed) || Math.abs(H.x) > 12000 || Math.abs(H.y) > 12000) { issues.push(`${m.match_id} hero ${i} at t=${t.toFixed(1)}: bad state ${H.x},${H.y},${H.yaw}`); break; }
            if (p.ok && H.alive) {
              const v = Math.hypot(H.x - p.x, H.y - p.y) / dt;
              if (v > 1500 && v < 12000 && !H.jumped) slides++;          // faster than anything walks, yet not marked as a jump
              let turn = Math.abs(H.yaw - p.yaw) % (2 * Math.PI); if (turn > Math.PI) turn = 2 * Math.PI - turn;
              if (turn > 2.9 && H.act === Act.Run && v > 200) spins++;      // an about-face in a quarter second while running
            }
            p.x = H.x; p.y = H.y; p.yaw = H.yaw; p.ok = H.alive; acts[i][H.act]++; share[H.act]++;
            if (H.jumped) jumps++; if (H.hidden) hiddenSteps++;
            if (H.act === Act.Dead && H.alive) issues.push(`${m.match_id} hero ${i} t=${t.toFixed(1)}: dead action on a living hero`);
          }
          creepPeak = Math.max(creepPeak, eng.creepCount);
          for (let k = 0; k < eng.creepCount; k++) { const c = eng.creeps[k]; if (!Number.isFinite(c.x + c.y + c.yaw + c.hp)) { issues.push(`${m.match_id} creep ${c.id} t=${t.toFixed(1)}: bad state`); break; } }
        }
        ms += performance.now() - start;
        for (const h of d.heroes) { const s = d.frames.heroes[h.slot]; lhAll += s.lh[s.lh.length - 1] + s.dn[s.dn.length - 1]; } lhFound += eng.lastHits.length;
        for (const L of eng.lastHits) if (!Number.isFinite(L.t + L.x + L.y) || L.gold < 0) issues.push(`${m.match_id}: bad last hit`);
        const n = (t1 - t0) / dt;
        if (slides > n * 10 * 0.002) issues.push(`${m.match_id}: ${slides} unexplained slides`);
        if (spins > n * 10 * 0.004) issues.push(`${m.match_id}: ${spins} spins while running`);
        acts.forEach((a, i) => { const tot = a.reduce((x, y) => x + y, 0); if (a[Act.Idle] / tot < 0.8 && (a[Act.Run] / tot < 0.15 || a[Act.Attack] / tot < 0.004 || a[Act.Attack] / tot > 0.6)) issues.push(`${m.match_id} hero ${i} (${d.heroes[i].name}): odd shares idle/run/attack/cast/dead ${a.map((x) => ((100 * x) / tot).toFixed(0)).join("/")}`); });
      } catch (err) { issues.push(`${m.match_id} CRASH ${(err as Error).stack?.split("\n").slice(0, 3).join(" | ")}`); }
      done++;
    }
  }));
  const tot = share.reduce((a, b) => a + b, 0);
  console.log(`${done} matches, ${steps} moments, ${(ms / steps * 1000).toFixed(1)} microseconds per moment`);
  console.log(`hero time: idle ${(100 * share[0] / tot).toFixed(1)}%  run ${(100 * share[1] / tot).toFixed(1)}%  attack ${(100 * share[2] / tot).toFixed(1)}%  cast ${(100 * share[3] / tot).toFixed(1)}%  dead ${(100 * share[4] / tot).toFixed(1)}%`);
  console.log(`jumps seen ${jumps}, hidden hero-moments ${hiddenSteps}, most creeps at once ${creepPeak}`);
  console.log(`last hits and denies matched to a creep: ${lhFound} of ${lhAll} (${(100 * lhFound / lhAll).toFixed(0)}%)`);
  console.log(issues.length ? `${issues.length} issues:\n` + issues.slice(0, 40).join("\n") : "no issues");
  process.exit(issues.length ? 1 : 0);
})();
