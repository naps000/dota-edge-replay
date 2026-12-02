"use client";

import Link from "next/link";
import { useState } from "react";
import { heroIcon } from "@/lib/dota";

export interface MatchupRow { key: string; name: string; vs: number; with: number; win: number }
type Col = "name" | "vs" | "with" | "win";

// Every other hero against and alongside this one. Click a column to sort.
export default function MatchupTable({ rows, hero }: { rows: MatchupRow[]; hero: string }) {
  const [col, setCol] = useState<Col>("vs");
  const [desc, setDesc] = useState(true);
  const [all, setAll] = useState(false);
  const sorted = [...rows].sort((a, b) => (col === "name" ? a.name.localeCompare(b.name) : (a[col] as number) - (b[col] as number)) * (desc ? -1 : 1));
  const head = (c: Col, label: string, title: string) => (
    <th title={title}><button className={col === c ? "on" : ""} onClick={() => { if (col === c) setDesc(!desc); else { setCol(c); setDesc(c !== "name"); } }}>
      {label}{col === c ? (desc ? " ▾" : " ▴") : ""}</button></th>
  );
  const sign = (v: number) => <td className={v > 0.5 ? "rad num" : v < -0.5 ? "dire num" : "num mut"}>{v > 0 ? "+" : ""}{v.toFixed(1)}</td>;
  return (
    <div className="scroll data">
      <table className="sortable">
        <thead><tr>
          {head("name", "Hero", "Sort by name")}
          {head("vs", `${hero} against them`, "Points of win rate beyond what both heroes' strength predicts. Positive: this hero does well against them.")}
          {head("with", "Together", "Points of win rate beyond what both heroes' strength predicts when on the same team.")}
          {head("win", "Their win rate", "Overall win rate in top-bracket ranked games")}
        </tr></thead>
        <tbody>
          {(all ? sorted : sorted.slice(0, 12)).map((r) => (
            <tr key={r.key}>
              <td><Link href={`/hero/${r.key}/`} className="muchip"><img src={heroIcon(r.key)} alt="" width={22} height={22} loading="lazy" />{r.name}</Link></td>
              {sign(r.vs)}{sign(r.with)}<td className="num">{(r.win * 100).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length} heroes`}</button>
    </div>
  );
}
