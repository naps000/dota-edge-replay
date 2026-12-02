"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ROLE_NAMES, usePlayer } from "@/lib/player";
import type { HeroGuide } from "@/lib/guides";
import { fmtClock, heroIcon, itemIcon } from "@/lib/dota";

export interface PrepHero { key: string; name: string; win: number | null; pick: number | null; role: number; roles: Record<string, number> }
// The lines of a "playing" guide that matter before a game, by their label.
const KEEP = ["Lane", "Early spike", "Ultimate", "Your power spike", "Rotations", "Danger window", "Game length"];

// Step 1 of the cycle: choose a role and heroes, get what is strong and a brief for each hero.
export default function Prepare({ heroes, bench }: { heroes: PrepHero[]; bench: Record<string, Record<string, number>> }) {
  const [player, save, ready] = usePlayer();
  const [typed, setTyped] = useState("");
  const [guides, setGuides] = useState<Record<string, HeroGuide> | null>(null);
  const byKey = Object.fromEntries(heroes.map((h) => [h.key, h]));
  const byName = Object.fromEntries(heroes.map((h) => [h.name.toLowerCase(), h.key]));

  useEffect(() => {   // the guides are a large file: fetched once, and only when there is a hero to brief
    if (player.heroes.length && !guides) fetch("/data/guides.json").then((r) => r.json()).then((j) => setGuides(j.heroes)).catch(() => setGuides({}));
  }, [player.heroes.length, guides]);

  const add = (key: string) => { if (key && !player.heroes.includes(key) && player.heroes.length < 5) save({ ...player, heroes: [...player.heroes, key] }); };
  const strong = heroes.filter((h) => player.role && (h.roles[player.role] ?? 0) >= 0.15 && (h.pick ?? 0) >= 0.02).sort((a, b) => (b.win ?? 0) - (a.win ?? 0)).slice(0, 8);

  return (
    <div className="prepare">
      <section className="setup">
        <h2>1 · Your role</h2>
        <div className="tabs">{[1, 2, 3, 4, 5].map((r) => <button key={r} role="tab" aria-selected={player.role === r} onClick={() => save({ ...player, role: r })}>{ROLE_NAMES[r]}</button>)}</div>
        <h2>2 · Your heroes <span className="mut">· up to five</span></h2>
        <div className="filters">
          <input list="allheroes" value={typed} placeholder="Add a hero, e.g. Juggernaut" aria-label="Add a hero"
            onChange={(e) => { const k = byName[e.target.value.trim().toLowerCase()]; if (k) { add(k); setTyped(""); } else setTyped(e.target.value); }} />
          <datalist id="allheroes">{heroes.map((h) => h.name).sort().map((n) => <option key={n} value={n} />)}</datalist>
          {player.heroes.map((k) => (
            <button key={k} className="mychip" title="Remove" onClick={() => save({ ...player, heroes: player.heroes.filter((x) => x !== k) })}>
              <img src={heroIcon(k)} alt="" width={20} height={20} />{byKey[k]?.name || k} ✕</button>
          ))}
        </div>
        <p className="mut small">Saved in this browser only. Nothing is sent anywhere.</p>
      </section>

      {ready && !player.role && <p className="note">Pick your role to see what is strong for it this patch.</p>}

      {player.role > 0 && (
        <section>
          <h2>Strong {ROLE_NAMES[player.role].toLowerCase()} heroes this patch</h2>
          <div className="herogrid">
            {strong.map((h) => (
              <div key={h.key} className="herocard strongcard">
                <Link href={`/hero/${h.key}/`} className="muchip"><img src={heroIcon(h.key)} alt="" width={32} height={32} loading="lazy" />
                  <span><b>{h.name}</b><small>{((h.win ?? 0) * 100).toFixed(1)}% wins · picked {Math.round((h.pick ?? 0) * 100)}%</small></span></Link>
                {!player.heroes.includes(h.key) && player.heroes.length < 5 && <button onClick={() => add(h.key)} title="Add to your heroes">+</button>}
              </div>
            ))}
          </div>
          <p className="mut small">Top-bracket ranked games, heroes picked in at least 2% of them. <Link href="/meta/">Full meta →</Link></p>
        </section>
      )}

      {player.heroes.map((key) => {
        const h = byKey[key], g = guides?.[key];
        if (!h) return null;
        const roleKey = g ? (g.roles[String(player.role)] ? String(player.role) : String(g.main_role)) : "";
        const r = g?.roles[roleKey], offRole = g && player.role > 0 && roleKey !== String(player.role);
        const base = bench[roleKey];
        return (
          <section key={key} className="brief">
            <h2><img src={heroIcon(key)} alt="" width={26} height={26} /> {h.name} <span className="mut">· {r ? `as ${ROLE_NAMES[Number(roleKey)].toLowerCase()}` : "loading…"}</span></h2>
            {offRole && <p className="mut small">There is not enough data for {h.name} as {ROLE_NAMES[player.role].toLowerCase()}, so this is the brief for its usual position.</p>}
            {r && (
              <>
                {r.charts?.lh && (
                  <div className="marks">
                    {[5, 10, 15, 20].map((m, i) => <div key={m}><small>{m}:00</small><b>{r.charts!.lh![i]}</b><span className="mut">last hits{base?.[m] != null ? ` · role norm ${base[m]}` : ""}</span></div>)}
                  </div>
                )}
                {r.charts?.items?.length ? (
                  <div className="htl-items brief-items">
                    {r.charts.items.slice(0, 7).map((i) => <span key={i.item} title={`${i.name}, bought in ${Math.round(i.rate * 100)}% of games`}><img src={itemIcon(i.item)} alt={i.name} loading="lazy" /><span>{fmtClock(i.t)}</span></span>)}
                  </div>
                ) : null}
                <ul>{r.playing.filter((t) => KEEP.some((k) => t.startsWith(k))).map((t, i) => { const c = t.indexOf(": "); return <li key={i}><b>{t.slice(0, c + 1)}</b>{t.slice(c + 1)}</li>; })}</ul>
                <div className="mugrid two">
                  {([["Banned or countered by", g!.matchups.countered_by], ["You do well against", g!.matchups.good_vs]] as const).map(([title, list]) => (
                    <div key={title} className="mu"><h3>{title}</h3>
                      {(list || []).map((m) => <Link key={m.hero} href={`/hero/${m.hero}/`} className="muchip"><img src={heroIcon(m.hero)} alt="" width={22} height={22} loading="lazy" />{m.name}<b>+{m.points}</b></Link>)}</div>
                  ))}
                </div>
                <p className="actions">
                  <Link className="btn" href={`/replays/?hero=${key}&role=${roleKey}`}>Study {h.name} replays →</Link>
                  <Link className="btn ghost" href={`/hero/${key}/`}>Full guide</Link>
                </p>
              </>
            )}
          </section>
        );
      })}

      {ready && player.heroes.length === 0 && player.role > 0 && <p className="note">Add a hero above, or press + on one of the strong heroes, to get its brief.</p>}
      {player.heroes.length > 0 && <p className="next">Played a game? <Link href="/review/">Review it →</Link></p>}
    </div>
  );
}
