"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { heroIcon } from "@/lib/dota";

export interface MatchupRow { id: number; label: string; name: string; games: number; wins: number }
type Col = "label" | "games" | "win";

// This hero's win rate against each other hero, with a minimum-games filter so tiny samples do not top the list.
export default function MatchupsTable({ rows }: { rows: MatchupRow[] }) {
  const max = Math.max(0, ...rows.map((r) => r.games));
  const steps = [1, 10, 25, 50, 100, 250].filter((n) => n <= Math.max(1, max));
  const [min, setMin] = useState(steps.includes(25) ? 25 : steps[0] ?? 1);
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 }>({ col: "win", dir: -1 });
  const list = useMemo(() => rows.filter((r) => r.games >= min).sort((a, b) => {
    const v = sort.col === "label" ? a.label.localeCompare(b.label) : sort.col === "games" ? a.games - b.games : a.wins / a.games - b.wins / b.games;
    return v * sort.dir || a.label.localeCompare(b.label);
  }), [rows, min, sort]);
  const th = (col: Col, text: string, cls = "") => (
    <th className={cls}><button type="button" className="od-sort" onClick={() => setSort((s) => ({ col, dir: s.col === col ? ((-s.dir) as 1 | -1) : col === "label" ? 1 : -1 }))}>{text}{sort.col === col ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</button></th>
  );
  return (
    <>
      <div className="od-controls">
        <label className="small mut">Minimum games{" "}
          <select value={min} onChange={(e) => setMin(Number(e.target.value))}>{steps.map((n) => <option key={n} value={n}>{n}+</option>)}</select>
        </label>
        <span className="small mut">{list.length} of {rows.length} heroes</span>
      </div>
      <div className="od-scroll">
        <table className="od-table">
          <thead><tr>{th("label", "Against", "l")}{th("games", "Games")}{th("win", "Win rate")}</tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td className="l"><Link href={`/stats/heroes/${r.id}/`} className="od-hero"><img src={heroIcon(r.name)} alt="" width={28} height={28} loading="lazy" /><span>{r.label}</span></Link></td>
                <td>{r.games}</td>
                <td className={r.wins / r.games >= 0.5 ? "rad" : "dire"}>{((100 * r.wins) / r.games).toFixed(1)}%</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={3} className="mut">No hero has {min}+ games in this sample. Lower the minimum.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
