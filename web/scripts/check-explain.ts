// Runs the "Why?" explanations over every replay in the index and reports anything that looks wrong:
// crashes, unfinished sentences (undefined, NaN), impossible numbers, empty cards.
// Usage: npx tsx scripts/check-explain.ts [limit] [--samples]
import fs from "node:fs";
import path from "node:path";
import { loadMatch } from "../src/lib/load";
import { advantage } from "../src/lib/timeline";
import { findFights, findSmokes } from "../src/lib/study";
import { explainMoments, type Explain } from "../src/lib/explain";

const data = path.join(__dirname, "..", "public", "data");
const index = JSON.parse(fs.readFileSync(path.join(data, "index.json"), "utf8")).matches as any[];
const site = JSON.parse(fs.readFileSync(path.join(data, "site.json"), "utf8"));
const limit = Number(process.argv[2]) || index.length, samples = process.argv.includes("--samples");

const BAD = /undefined|NaN|Infinity|\[object|null\b|,\s*,|\(\s*\)|\s{2,}| \.|\.\.|: \.|-\d+ (seconds|last hits|kills?)\b/;
function problems(e: Explain, dur: number): string[] {
  const out: string[] = [], text = [e.title, e.plan, ...e.why, e.result, e.what];
  for (const t of text) { if (!t || !t.trim()) out.push("empty text"); else if (BAD.test(t)) out.push(`bad text: ${t}`); }
  if (!e.why.length) out.push("no reasons");
  if (e.why.length > 6) out.push(`too many reasons (${e.why.length})`);
  if (/\b(\w[\w' ]*?) and \1\b/.test(text.join(" "))) out.push(`repeated name: ${text.join(" ").match(/\b(\w[\w' ]*?) and \1\b/)![0]}`);
  if (!(e.t1 >= e.t0)) out.push("ends before it starts");
  if (e.t0 < -120 || e.t1 > dur + 120) out.push("outside the game");
  if (new Set(e.why).size !== e.why.length) out.push("repeated reason");
  if (/(\d+) against (\d+)/.test(e.why.join(" "))) { const m = e.why.join(" ").match(/(\d+) against (\d+)/)!; if (+m[1] > 5 || +m[2] > 5) out.push(`impossible numbers: ${m[0]}`); }
  if (/\b0 against 0\b|0 heroes went/.test(text.join(" "))) out.push("zero heroes");
  return out;
}

(async () => {
  const count: Record<string, number> = {}, perMatch: number[] = [], issues: string[] = [], all: { id: string; e: Explain }[] = [];
  let crashed = 0, done = 0, noRoles = 0;
  const queue = index.slice(0, limit);
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        const d = await loadMatch(m), roles = site.roles[m.match_id] || ""; if (!roles) noRoles++;
        const kills = d.events.filter((e) => e.type === "kill" && !e.extra?.includes("reincarnated")), nw = advantage(d, "net_worth");
        const fights = findFights(d, kills, nw), ex = explainMoments(d, findSmokes(d), fights, kills, nw, site.typical || {}, roles);
        perMatch.push(ex.length);
        for (const e of ex) { count[e.kind] = (count[e.kind] || 0) + 1; all.push({ id: m.match_id, e }); for (const p of problems(e, d.meta.game_end_t || m.duration)) issues.push(`${m.match_id} ${e.kind} ${e.title}: ${p}`); }
      } catch (err) { crashed++; issues.push(`${m.match_id} CRASH ${(err as Error).stack?.split("\n").slice(0, 3).join(" | ")}`); }
      if (++done % 100 === 0) console.error(`${done} matches`);
    }
  }));
  perMatch.sort((a, b) => a - b);
  console.log(`matches ${done}, crashed ${crashed}, without roles ${noRoles}`);
  console.log(`cards ${all.length}:`, JSON.stringify(count), `per match min ${perMatch[0]} median ${perMatch[perMatch.length >> 1]} max ${perMatch[perMatch.length - 1]}`);
  const kinds: Record<string, number> = {}; for (const i of issues) { const k = i.split(": ").slice(-2, -1)[0] && /bad text|repeated name/.test(i) ? (i.match(/bad text|repeated name/) as RegExpMatchArray)[0] : i.split(": ").pop()!.replace(/\(.*/, "").trim(); kinds[k] = (kinds[k] || 0) + 1; }
  console.log(`problems ${issues.length}:`, JSON.stringify(kinds)); for (const i of issues.slice(0, 25)) console.log("  " + i.slice(0, 330));
  if (samples) { const pick = (kind: string) => all.filter((x) => x.e.kind === kind).sort(() => Math.random() - 0.5).slice(0, 3);
    for (const k of ["fight", "smoke", "cover", "roshan", "tormentor"]) for (const { id, e } of pick(k)) console.log(`\n[${id}] ${e.title}\n  ${e.plan}\n${e.why.map((w) => "  - " + w).join("\n")}\n  => ${e.result}`); }
  process.exit(issues.length ? 1 : 0);
})();
