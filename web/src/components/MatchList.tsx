"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { MatchLite } from "@/lib/site";
import { fmtClock, heroIcon } from "@/lib/dota";
import { usePlayer } from "@/lib/player";

const PAGE = 30;
const ROLES = ["Any role", "Carry", "Mid", "Offlane", "Soft support", "Hard support"];
const BRACKETS: [string, string][] = [["", "All brackets"], ["pro", "Pro"], ["immortal", "Immortal"], ["divine", "Divine"], ["personal", "Requested games"]];
const LENGTHS: [string, string, number, number][] = [["", "Any length", 0, 1e9], ["short", "Under 30 min", 0, 1800], ["mid", "30–45 min", 1800, 2700], ["long", "Over 45 min", 2700, 1e9]];
const BADGE: Record<string, string> = { pro: "Pro", immortal: "Immortal", divine: "Divine", high_mmr: "High MMR", personal: "Requested" };
const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

export default function MatchList({ matches, names }: { matches: MatchLite[]; names: Record<string, string> }) {
  const [hero, setHero] = useState("");       // hero key
  const [typed, setTyped] = useState("");     // text in the hero box
  const [role, setRole] = useState(0);
  const [bracket, setBracket] = useState("");
  const [length, setLength] = useState("");
  const [league, setLeague] = useState("");   // set from a tournament link (/replays/?league=...), cleared with its chip
  const [shown, setShown] = useState(PAGE);
  const [player] = usePlayer();
  const keyOf = useMemo(() => Object.fromEntries(Object.entries(names).map(([k, v]) => [v.toLowerCase(), k])), [names]);

  // filters live in the URL, so a search can be shared or linked from a hero page (/?hero=invoker&role=2&bracket=immortal)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const h = q.get("hero") || "";
    if (names[h]) { setHero(h); setTyped(names[h]); }
    setRole(Number(q.get("role")) || 0); setBracket(q.get("bracket") || ""); setLength(q.get("length") || ""); setLeague((q.get("league") || "").trim());
  }, [names]);
  useEffect(() => {
    const q = new URLSearchParams();
    if (hero) q.set("hero", hero);
    if (role) q.set("role", String(role));
    if (bracket) q.set("bracket", bracket);
    if (length) q.set("length", length);
    if (league) q.set("league", league);
    const s = q.toString();
    window.history.replaceState(null, "", window.location.pathname + (s ? "?" + s : ""));
  }, [hero, role, bracket, length, league]);

  const list = useMemo(() => {
    const [, , lo, hi] = LENGTHS.find((l) => l[0] === length) || LENGTHS[0];
    return matches.filter((m) => {
      if (league && m.league !== league) return false;
      if (bracket && m.bracket !== bracket && m.tier !== bracket) return false;
      if (m.dur < lo || m.dur >= hi) return false;
      if (hero) {
        const i = m.heroes.indexOf(hero);
        if (i < 0 || (role && Number(m.pos[i]) !== role)) return false;
      } else if (role) return false; // a role needs a hero to apply to
      return true;
    });
  }, [matches, hero, role, bracket, length, league]);

  const pickHero = (text: string) => { setTyped(text); const k = keyOf[text.trim().toLowerCase()]; setHero(k || ""); if (!k) setRole(0); setShown(PAGE); };
  const active = hero || bracket || length || league;

  return (
    <>
      <div className="filters">
        <input list="heroes" value={typed} placeholder="Hero, e.g. Invoker" aria-label="Hero" onChange={(e) => pickHero(e.target.value)} />
        <datalist id="heroes">{Object.values(names).sort().map((n) => <option key={n} value={n} />)}</datalist>
        <select value={role} disabled={!hero} aria-label="Role" onChange={(e) => { setRole(Number(e.target.value)); setShown(PAGE); }}>
          {ROLES.map((r, i) => <option key={i} value={i}>{r}</option>)}
        </select>
        <select value={bracket} aria-label="Bracket" onChange={(e) => { setBracket(e.target.value); setShown(PAGE); }}>
          {BRACKETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={length} aria-label="Game length" onChange={(e) => { setLength(e.target.value); setShown(PAGE); }}>
          {LENGTHS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {league && <button className="mychip on" title="Stop filtering by this tournament" onClick={() => { setLeague(""); setShown(PAGE); }}>{league} ✕</button>}
        {active && <button onClick={() => { pickHero(""); setBracket(""); setLength(""); setLeague(""); }}>Clear</button>}
        <span className="mut count">{list.length.toLocaleString("en")} of {matches.length.toLocaleString("en")} replays</span>
      </div>
      {typed && !hero && <p className="mut">Pick a hero from the list to filter by it.</p>}
      {player.heroes.length > 0 && (
        <div className="filters mine">
          <span className="mut">Your heroes</span>
          {player.heroes.filter((k) => names[k]).map((k) => (
            <button key={k} className={`mychip${hero === k ? " on" : ""}`} onClick={() => { setHero(k); setTyped(names[k]); setRole(player.role || 0); setShown(PAGE); }}>
              <img src={heroIcon(k)} alt="" width={20} height={20} />{names[k]}</button>
          ))}
        </div>
      )}
      <div className="cards">
        {list.slice(0, shown).map((m) => {
          const teamNames = m.teams ?? ["Radiant", "Dire"];
          return (
            <Link key={m.id} href={`/match/${m.id}/`} className="card">
              <div className="card-top">
                <span className={`badge ${m.tier}`}>{BADGE[m.bracket] || BADGE[m.tier] || m.tier}</span>
                <span className="mut">{m.league || `Match ${m.id}`}</span>
              </div>
              {[0, 1].map((side) => {
                const won = (side === 0) === m.rw;
                return (
                  <div key={side} className={`side-row ${side === 0 ? "rad" : "dire"}${won ? " won" : ""}`}>
                    <div className="who">
                      <b>{teamNames[side]}</b>
                      <div className="lineup">
                        {m.heroes.slice(side * 5, side * 5 + 5).map((h, i) => (
                          <img key={i} src={heroIcon(h)} alt={names[h] || h} title={`${names[h] || h}${m.pos ? ` · position ${m.pos[side * 5 + i]}` : ""}`} loading="lazy" width={28} height={28}
                            className={(side * 5 + i === m.focus ? "focus " : "") + (h === hero ? "hit" : "")} />
                        ))}
                      </div>
                    </div>
                    <span className="kills">{side === 0 ? m.rs : m.ds}</span>
                  </div>
                );
              })}
              <div className="card-foot mut">
                <span>{fmtClock(m.dur)}</span><span>{m.patch}</span><span>{day.format(new Date(m.start * 1000))}</span>
                <span className="watch">Watch →</span>
              </div>
            </Link>
          );
        })}
      </div>
      {list.length > shown && <button className="more" onClick={() => setShown(shown + PAGE)}>Show more</button>}
      {!list.length && <p className="mut">No replays match these filters.</p>}
    </>
  );
}
