"use client";

import Link from "next/link";
import { useState } from "react";
import { heroIcon } from "@/lib/dota";

export interface MetaHero { key: string; name: string; win: number | null; pick: number | null; games: number; role: number; roles: Record<string, number> }
const ROLES = ["All roles", "Carry", "Mid", "Offlane", "Soft support", "Hard support"];
type Col = "name" | "win" | "pick" | "games";

// Heroes this patch, filtered by role and sorted by any column.
export default function MetaTable({ heroes }: { heroes: MetaHero[] }) {
  const [role, setRole] = useState(0);
  const [col, setCol] = useState<Col>("win");
  const [desc, setDesc] = useState(true);
  const [minPick, setMinPick] = useState(true);
  const list = heroes
    .filter((h) => (!role || (h.roles[role] ?? 0) >= 0.15) && (!minPick || (h.pick ?? 0) >= 0.02))
    .sort((a, b) => (col === "name" ? a.name.localeCompare(b.name) : ((a[col] ?? 0) as number) - ((b[col] ?? 0) as number)) * (desc ? -1 : 1));
  const head = (c: Col, label: string) => (
    <th><button className={col === c ? "on" : ""} onClick={() => { if (col === c) setDesc(!desc); else { setCol(c); setDesc(c !== "name"); } }}>{label}{col === c ? (desc ? " ▾" : " ▴") : ""}</button></th>
  );
  return (
    <>
      <div className="filters">
        <div className="tabs">{ROLES.map((r, i) => <button key={i} role="tab" aria-selected={role === i} onClick={() => setRole(i)}>{r}</button>)}</div>
        <label className="mut check" style={{ fontSize: 13 }}><input type="checkbox" checked={minPick} onChange={(e) => setMinPick(e.target.checked)} /> Only heroes picked in at least 2% of games</label>
        <span className="mut count">{list.length} heroes</span>
      </div>
      <div className="scroll data" style={{ maxHeight: "none" }}>
        <table className="sortable">
          <thead><tr><th>#</th>{head("name", "Hero")}{head("win", "Win rate")}{head("pick", "Picked in")}{head("games", "Games")}<th>Played as</th></tr></thead>
          <tbody>
            {list.map((h, i) => (
              <tr key={h.key}>
                <td className="mut">{i + 1}</td>
                <td><Link href={`/hero/${h.key}/`} className="muchip"><img src={heroIcon(h.key)} alt="" width={22} height={22} loading="lazy" />{h.name}</Link></td>
                <td className={`num ${(h.win ?? 0) >= 0.52 ? "rad" : (h.win ?? 0) <= 0.48 ? "dire" : ""}`}>{((h.win ?? 0) * 100).toFixed(1)}%</td>
                <td className="num">{((h.pick ?? 0) * 100).toFixed(1)}%</td>
                <td className="num mut">{h.games.toLocaleString("en")}</td>
                <td className="mut" style={{ fontSize: 12 }}>{Object.entries(h.roles).filter(([, s]) => s >= 0.15).sort((a, b) => b[1] - a[1]).map(([r, s]) => `${ROLES[Number(r)]} ${Math.round(s * 100)}%`).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
