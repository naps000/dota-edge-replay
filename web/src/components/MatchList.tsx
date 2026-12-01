"use client";

import Link from "next/link";
import { useState } from "react";
import type { MatchSummary, Tier } from "@/lib/types";
import { TEAM_COLOR, fmtClock, heroIcon, heroShort } from "@/lib/dota";

const TIERS: [Tier, string][] = [["pro", "Pro"], ["high_mmr", "High MMR"], ["personal", "My games"]];
const PAGE = 30;

export default function MatchList({ matches }: { matches: MatchSummary[] }) {
  const [tier, setTier] = useState<Tier | "all">("all");
  const [shown, setShown] = useState(PAGE);
  const tierOf = (m: MatchSummary): Tier => m.tier || "personal";
  const tabs = TIERS.filter(([k]) => matches.some((m) => tierOf(m) === k));
  const list = tier === "all" ? matches : matches.filter((m) => tierOf(m) === tier);
  const pick = (k: Tier | "all") => { setTier(k); setShown(PAGE); };

  return (
    <>
      {tabs.length > 1 && (
        <div className="tabs">
          <button className={tier === "all" ? "on" : ""} onClick={() => pick("all")}>All <span className="mut">{matches.length}</span></button>
          {tabs.map(([k, label]) => (
            <button key={k} className={tier === k ? "on" : ""} onClick={() => pick(k)}>
              {label} <span className="mut">{matches.filter((m) => tierOf(m) === k).length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="cards">
        {list.slice(0, shown).map((m) => (
          <Link key={m.match_id} href={`/match/${m.match_id}/`} className="card">
            <div className="card-h">
              <b>{m.teams ? `${m.teams[0]} vs ${m.teams[1]}` : `Match ${m.match_id}`}</b>
              <span className="score">
                <span style={{ color: TEAM_COLOR[2] }}>{m.radiant_score}</span>
                <span className="mut"> : </span>
                <span style={{ color: TEAM_COLOR[3] }}>{m.dire_score}</span>
              </span>
            </div>
            {[2, 3].map((team) => (
              <div key={team} className={`lineup${(team === 2) === m.radiant_win ? " won" : ""}`}>
                {m.heroes.map((h, i) => h.team === team && (
                  <img key={i} src={heroIcon(h.name)} alt={heroShort(h.name)} title={heroShort(h.name)} loading="lazy" className={i === m.focus_slot ? "focus" : ""} />
                ))}
                {(team === 2) === m.radiant_win && <span className="win" style={{ color: TEAM_COLOR[team] }}>won</span>}
              </div>
            ))}
            <div className="mut meta">
              {[m.league, m.patch, fmtClock(m.duration), new Date(m.start_time * 1000).toISOString().slice(0, 10)].filter(Boolean).join(" · ")}
            </div>
          </Link>
        ))}
      </div>
      {list.length > shown && <button className="more" onClick={() => setShown(shown + PAGE)}>Show more</button>}
      {!matches.length && <p>No matches built yet. Run <code>pipeline/build_matches.py</code>.</p>}
    </>
  );
}
