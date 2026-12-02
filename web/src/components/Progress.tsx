"use client";

import { useEffect, useState } from "react";
import { heroIcon } from "@/lib/dota";

// One line per game the visitor has reviewed, kept in this browser only. Nothing is sent anywhere.
export interface Reviewed {
  id: string; t: number; hero: string; role: number; bracket: string; won: boolean;
  m: number;                       // the minute the farm numbers are for (10 where the game has it)
  lh: [number, number];            // mine, benchmark
  gold: [number, number];
  deaths: [number, number | null]; // per 10 minutes: mine, benchmark
  top: string;                     // the biggest gap that game
}
const KEY = "dota-edge-reviews", MAX = 30, EVENT = "dota-edge-reviews";

function read(): Reviewed[] { try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } }
export function saveReview(r: Reviewed) {
  try {
    const all = [r, ...read().filter((x) => x.id !== r.id)].sort((a, b) => b.t - a.t).slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(all)); window.dispatchEvent(new Event(EVENT));
  } catch { /* private mode or full storage: the review still works */ }
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const ROLE = ["", "Carry", "Mid", "Offlane", "Soft support", "Hard support"];

// "Your progress": the reviewed games, newest first, and whether farm and deaths are moving towards the benchmark.
export default function Progress({ names, onOpen, current }: { names: Record<string, string>; onOpen: (matchId: string) => void; current: string }) {
  const [list, setList] = useState<Reviewed[]>([]);
  useEffect(() => { const sync = () => setList(read()); sync(); window.addEventListener(EVENT, sync); return () => window.removeEventListener(EVENT, sync); }, []);
  if (list.length < 2) return null;   // one game is not a trend
  const recent = list.slice(0, 5), older = list.slice(5, 10);
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  // gold earned is the one farm number that means the same for a carry and a support, so the trend uses it
  const share = (r: Reviewed) => pct(r.gold[0], r.gold[1]);
  const lhNow = avg(recent.map(share)), lhFirst = share(list[list.length - 1]), lhLast = share(list[0]), lhOld = avg(older.map(share));
  const dNow = avg(recent.filter((r) => r.deaths[1]).map((r) => pct(r.deaths[0], r.deaths[1]!)));
  // the gap that keeps coming back is the one to work on
  const counts: Record<string, number> = {}; for (const r of recent) { const k = r.top.replace(/\d+(:\d+)?/g, "").replace(/\s+/g, " ").trim(); if (k) counts[k] = (counts[k] || 0) + 1; }
  const repeat = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const pts = [...list].reverse().map(share), W = 220, H = 46, lo = Math.min(60, ...pts), hi = Math.max(110, ...pts);
  const X = (i: number) => 4 + (i * (W - 8)) / Math.max(1, pts.length - 1), Y = (v: number) => H - 4 - ((v - lo) / (hi - lo)) * (H - 8);
  return (
    <section className="progress">
      <h2>Your progress <span className="mut">· {list.length} reviewed games, saved in this browser only</span></h2>
      <div className="progress-top">
        <div><small>Gold earned against the benchmark</small><b className={lhNow != null && lhNow >= 95 ? "rad" : ""}>{lhNow}%</b><span className="mut">last {recent.length} games{lhOld != null ? `, ${lhOld}% in the ${older.length} before` : ""}</span></div>
        {dNow != null && <div><small>Deaths against the benchmark</small><b className={dNow <= 110 ? "rad" : dNow >= 150 ? "dire" : ""}>{dNow}%</b><span className="mut">100% is the usual rate; lower is better</span></div>}
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Gold earned as a share of the benchmark, oldest to newest: ${pts.join(", ")} percent`}>
          <line x1="0" x2={W} y1={Y(100)} y2={Y(100)} className="base" />
          <path d={pts.map((v, i) => `${i ? "L" : "M"}${X(i)},${Y(v)}`).join(" ")} className="line" />
          {pts.map((v, i) => <circle key={i} cx={X(i)} cy={Y(v)} r="2.6" />)}
        </svg>
      </div>
      <p className="progress-say">
        {lhLast > lhFirst + 4 ? `Your farm is moving the right way: ${lhFirst}% of the benchmark in the oldest of these games, ${lhLast}% in the newest.`
          : lhLast < lhFirst - 4 ? `Your farm slipped from ${lhFirst}% of the benchmark in the oldest of these games to ${lhLast}% in the newest.`
            : `Your farm is steady at around ${lhNow}% of the benchmark.`}
        {repeat && repeat[1] >= 2 ? ` The gap that keeps coming back: "${repeat[0]}" was the biggest in ${repeat[1]} of your last ${recent.length} games. Work on that one first.` : ""}
      </p>
      <div className="scroll data">
        <table>
          <thead><tr><th>Game</th><th>Hero</th><th className="num">Last hits</th><th className="num">Gold</th><th className="num">Deaths / 10 min</th><th>Biggest gap</th></tr></thead>
          <tbody>
            {list.slice(0, 10).map((r) => (
              <tr key={r.id} className={r.id === current ? "now" : ""} onClick={() => onOpen(r.id)} title="Open this review again">
                <td>{r.t ? new Date(r.t * 1000).toLocaleDateString("en", { month: "short", day: "numeric" }) : r.id} <span className={r.won ? "rad" : "dire"}>{r.won ? "W" : "L"}</span></td>
                <td><span className="muchip"><img src={heroIcon(r.hero)} alt="" width={20} height={20} />{names[r.hero] || r.hero}<small className="mut">{ROLE[r.role] || ""}</small></span></td>
                <td className={`num ${pct(r.lh[0], r.lh[1]) < 85 ? "dire" : pct(r.lh[0], r.lh[1]) >= 100 ? "rad" : ""}`}>{r.lh[0]} <small className="mut">/ {r.lh[1]} at {r.m}:00</small></td>
                <td className={`num ${pct(r.gold[0], r.gold[1]) < 85 ? "dire" : pct(r.gold[0], r.gold[1]) >= 100 ? "rad" : ""}`}>{pct(r.gold[0], r.gold[1])}%</td>
                <td className={`num ${r.deaths[1] && r.deaths[0] >= r.deaths[1] * 1.5 ? "dire" : ""}`}>{r.deaths[0]}{r.deaths[1] ? <small className="mut"> / {r.deaths[1].toFixed(1)}</small> : null}</td>
                <td className="mut">{r.top || "nothing stood out"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mut small"><button className="linkish" onClick={() => { try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ } setList([]); }}>Clear this history</button></p>
    </section>
  );
}
