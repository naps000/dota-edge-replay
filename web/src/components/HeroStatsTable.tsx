"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { heroIcon } from "@/lib/dota";

export interface HeroRow {
  id: number; key: string; name: string; label: string; attr: string;
  b: Record<string, { pick: number; win: number; ban?: number }>; // by bracket key
}
export interface BracketOpt { key: string; label: string; total: number; note?: string }
type Col = "label" | "pick" | "rate" | "win" | "ban";
const ATTR: Record<string, string> = { str: "Strength", agi: "Agility", int: "Intelligence", all: "Universal" };

export default function HeroStatsTable({ rows, brackets }: { rows: HeroRow[]; brackets: BracketOpt[] }) {
  const [bracket, setBracket] = useState("all");
  const [attr, setAttr] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 }>({ col: "pick", dir: -1 });
  const cur = brackets.find((b) => b.key === bracket) ?? brackets[0];
  const matches = cur.total / 10; // each match has ten picks

  const list = useMemo(() => {
    const data = rows
      .filter((r) => (!attr || r.attr === attr) && (!q || r.label.toLowerCase().includes(q.toLowerCase())))
      .map((r) => {
        const s = r.b[bracket] ?? { pick: 0, win: 0, ban: 0 };
        return { r, pick: s.pick, rate: matches ? (100 * s.pick) / matches : 0, win: s.pick ? (100 * s.win) / s.pick : 0, ban: s.ban ?? 0 };
      });
    const k = sort.col;
    return data.sort((a, b) => (k === "label" ? a.r.label.localeCompare(b.r.label) * sort.dir : (a[k] - b[k]) * sort.dir) || a.r.label.localeCompare(b.r.label));
  }, [rows, bracket, attr, q, sort, matches]);

  const th = (col: Col, text: string, cls = "") => (
    <th className={cls} aria-sort={sort.col === col ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="od-sort" onClick={() => setSort((s) => ({ col, dir: s.col === col ? ((-s.dir) as 1 | -1) : col === "label" ? 1 : -1 }))}>
        {text}{sort.col === col ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );

  return (
    <>
      <div className="od-controls">
        <div className="tabs" role="tablist" aria-label="Rank bracket">
          {brackets.map((b) => (
            <button key={b.key} role="tab" aria-selected={bracket === b.key} onClick={() => setBracket(b.key)} disabled={b.total === 0} title={b.note}>{b.label}</button>
          ))}
        </div>
        <input type="search" placeholder="Filter heroes" aria-label="Filter heroes" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Primary attribute" value={attr} onChange={(e) => setAttr(e.target.value)}>
          <option value="">All attributes</option>
          {Object.entries(ATTR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <p className="mut small">
        {cur.label}: {Math.round(matches).toLocaleString("en")} matches sampled by OpenDota. Pick rate = share of those matches where the hero was picked.
        {bracket === "pro" && " Pro games are few, so treat win rates with care."}
      </p>
      <div className="od-scroll">
        <table className="od-table">
          <thead><tr>{th("label", "Hero", "l")}{th("pick", "Picks")}{th("rate", "Pick rate")}{th("win", "Win rate")}{bracket === "pro" && th("ban", "Bans")}</tr></thead>
          <tbody>
            {list.map(({ r, pick, rate, win, ban }) => (
              <tr key={r.id}>
                <td className="l"><Link href={`/stats/heroes/${r.id}/`} className="od-hero"><img src={heroIcon(r.name)} alt="" width={28} height={28} loading="lazy" /><span>{r.label}</span></Link></td>
                <td>{pick.toLocaleString("en")}</td>
                <td>{pick ? rate.toFixed(1) + "%" : "–"}</td>
                <td className={pick ? (win >= 50 ? "rad" : "dire") : "mut"}>{pick ? win.toFixed(1) + "%" : "–"}</td>
                {bracket === "pro" && <td>{ban.toLocaleString("en")}</td>}
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={5} className="mut">No hero matches that filter.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
