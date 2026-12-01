"use client";

import Link from "next/link";
import { useState } from "react";
import type { MatchSummary, Tier } from "@/lib/types";
import { fmtClock, heroIcon, heroShort } from "@/lib/dota";

const TIERS: [Tier, string][] = [["pro", "Pro"], ["high_mmr", "High MMR"], ["personal", "My games"]];
const TIER_LABEL: Record<Tier, string> = { pro: "Pro", high_mmr: "High MMR", personal: "My game" };
const PAGE = 30;
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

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
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tier === "all"} onClick={() => pick("all")}>All <span>{matches.length}</span></button>
          {tabs.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tier === k} onClick={() => pick(k)}>
              {label} <span>{matches.filter((m) => tierOf(m) === k).length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="cards">
        {list.slice(0, shown).map((m) => {
          const names = m.teams ?? ["Radiant", "Dire"];
          return (
            <Link key={m.match_id} href={`/match/${m.match_id}/`} className="card">
              <div className="card-top">
                <span className={`badge ${tierOf(m)}`}>{TIER_LABEL[tierOf(m)]}</span>
                <span className="mut">{m.league || `Match ${m.match_id}`}</span>
              </div>
              {[2, 3].map((team) => {
                const won = (team === 2) === m.radiant_win;
                return (
                  <div key={team} className={`side-row ${team === 2 ? "rad" : "dire"}${won ? " won" : ""}`}>
                    <div className="who">
                      <b>{names[team - 2]}</b>
                      <div className="lineup">
                        {m.heroes.map((h, i) => h.team === team && (
                          <img key={i} src={heroIcon(h.name)} alt={heroShort(h.name)} title={heroShort(h.name)} loading="lazy" width={28} height={28}
                            className={i === m.focus_slot ? "focus" : ""} />
                        ))}
                      </div>
                    </div>
                    <span className="kills">{team === 2 ? m.radiant_score : m.dire_score}</span>
                  </div>
                );
              })}
              <div className="card-foot mut">
                <span>{fmtClock(m.duration)}</span><span>{m.patch}</span><span>{day.format(new Date(m.start_time * 1000))}</span>
                <span className="watch">Watch →</span>
              </div>
            </Link>
          );
        })}
      </div>
      {list.length > shown && <button className="more" onClick={() => setShown(shown + PAGE)}>Show more</button>}
      {!matches.length && <p className="mut">No matches built yet. Run <code>pipeline/build_matches.py</code>.</p>}
    </>
  );
}
