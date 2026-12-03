"use client";

// The spectator's screen over the 3D replay: both teams along the top with the score and clock, the kill feed, a
// banner for kills and streaks, the selected hero's panel (health, mana, items, K/D/A), and the playback controls,
// so the replay can be watched full screen like a match.
import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchData } from "@/lib/types";
import { countUpTo, heroAt, inventoryAt, kdaTimes } from "@/lib/timeline";
import { fmtClock, heroIcon, heroPortrait, heroShort, itemIcon } from "@/lib/dota";

export interface HudProps {
  d: MatchData; getT: () => number; sel: number | null; onSelect: (slot: number) => void;
  playing: boolean; onToggle: () => void; onSeek: (t: number) => void; speed: number; onSpeed: (s: number) => void; speeds: number[];
  auto: boolean; onAuto: () => void; sound: boolean; onSound: () => void; full: boolean; onFull: () => void;
}

const STREAK = ["", "", "Double kill", "Triple kill", "Ultra kill", "Rampage"];

export default function Hud3D(p: HudProps) {
  const { d } = p, [t, setT] = useState(p.getT());
  const get = useRef(p.getT); get.current = p.getT;
  useEffect(() => { const id = setInterval(() => setT((cur) => { const now = get.current(); return Math.abs(now - cur) > 0.05 ? now : cur; }), 200); return () => clearInterval(id); }, []);

  const info = useMemo(() => {
    const kills = d.events.filter((e) => e.type === "kill" && e.target >= 0 && !e.extra?.includes("reincarnated"));
    // what the banner says for each kill: first blood, a streak by the same hero, or a plain kill
    const notes = kills.map((k, i) => {
      let run = 1; for (let j = i - 1; j >= 0 && k.hero >= 0 && kills[j].hero === k.hero && kills[j + 1].t - kills[j].t < 18; j--) run++;
      return i === 0 ? "First blood" : run >= 2 ? STREAK[Math.min(5, run)] : "";
    });
    const big = d.events.filter((e) => e.type === "roshan_kill" || e.type === "building_kill");
    return { kills, notes, big, kda: kdaTimes(d), radKills: kills.filter((k) => d.heroes[k.target]?.team === 3).map((k) => k.t), direKills: kills.filter((k) => d.heroes[k.target]?.team === 2).map((k) => k.t) };
  }, [d]);

  const t0 = d.frames.t[0], t1 = d.frames.t[d.frames.t.length - 1];
  const state = d.heroes.map((h) => heroAt(d, h.slot, t));
  const feed = info.kills.map((k, i) => ({ k, i })).filter(({ k }) => k.t <= t && t - k.t < 9).slice(-4);
  const last = feed.length ? feed[feed.length - 1] : null, banner = last && t - last.k.t < 3.2 ? last : null;
  const bigNow = info.big.filter((e) => e.t <= t && t - e.t < 4).pop();
  const S = p.sel != null ? state[p.sel] : null, H = p.sel != null ? d.heroes[p.sel] : null;
  const name = (slot: number) => (slot >= 0 && d.heroes[slot] ? heroShort(d.heroes[slot].name) : "Creeps");

  const team = (id: number) => (
    <div className={`hud-team ${id === 2 ? "rad" : "dire"}`}>
      {d.heroes.filter((h) => h.team === id).map((h) => { const s = state[h.slot]; return (
        <button key={h.slot} className={`hud-face ${s.alive ? "" : "dead"} ${p.sel === h.slot ? "on" : ""}`} onClick={() => p.onSelect(h.slot)} title={heroShort(h.name)}>
          <img src={heroPortrait(h.name)} alt={heroShort(h.name)} draggable={false} />
          <i><u style={{ width: `${s.alive && s.maxHp ? (100 * s.hp) / s.maxHp : 0}%` }} /></i>
          <b>{s.level || ""}</b>
        </button>); })}
    </div>);

  return (
    <div className="hud3d">
      <div className="hud-top">
        {team(2)}
        <div className="hud-score"><b className="rad">{countUpTo(info.radKills, t)}</b><span>{fmtClock(t)}</span><b className="dire">{countUpTo(info.direKills, t)}</b></div>
        {team(3)}
      </div>

      <div className="hud-feed">
        {feed.map(({ k, i }) => (
          <div key={i} className={d.heroes[k.target].team === 3 ? "rad" : "dire"} style={{ opacity: t - k.t > 7 ? 0.4 : 1 }}>
            {k.hero >= 0 ? <img src={heroIcon(d.heroes[k.hero].name)} alt="" /> : <span className="hud-creep" />}
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2 14l8-8M9 3l4 4M11 2l3 3-2 2-3-3z" stroke="currentColor" strokeWidth="1.6" fill="none" /></svg>
            <img src={heroIcon(d.heroes[k.target].name)} alt="" />
          </div>))}
      </div>

      {banner && (
        <div className={`hud-banner ${d.heroes[banner.k.target].team === 3 ? "rad" : "dire"}`} key={banner.i}>
          {info.notes[banner.i] && <strong>{info.notes[banner.i]}</strong>}
          <span>{name(banner.k.hero)} killed {name(banner.k.target)}</span>
        </div>)}
      {!banner && bigNow && (
        <div className={`hud-banner ${bigNow.team === 2 ? "rad" : "dire"}`} key={`b${bigNow.t}`}>
          <strong>{bigNow.type === "roshan_kill" ? "Roshan has fallen" : /fort|ancient/.test(bigNow.name || "") ? "The Ancient is destroyed" : /rax|barracks/.test(bigNow.name || "") ? "Barracks destroyed" : "Tower destroyed"}</strong>
        </div>)}

      {S && H && (
        <div className={`hud-unit ${H.team === 2 ? "rad" : "dire"}`}>
          <img className="hud-portrait" src={heroPortrait(H.name)} alt="" draggable={false} />
          <div className="hud-stats">
            <div className="hud-name"><b>{heroShort(H.name)}</b><span>Lv {S.level}</span><span>{countUpTo(info.kda[H.slot].k, t)}/{countUpTo(info.kda[H.slot].d, t)}/{countUpTo(info.kda[H.slot].a, t)}</span><span className="gold">{(S.netWorth / 1000).toFixed(1)}k</span><span>{S.lh}/{S.dn}</span></div>
            <div className="hud-hp"><u style={{ width: `${S.alive && S.maxHp ? (100 * S.hp) / S.maxHp : 0}%` }} /><em>{S.alive ? `${S.hp} / ${S.maxHp}` : "Dead"}</em></div>
            <div className="hud-mp"><u style={{ width: `${S.alive && S.maxMana ? (100 * S.mana) / S.maxMana : 0}%` }} /><em>{S.alive ? `${S.mana} / ${S.maxMana}` : ""}</em></div>
            <div className="hud-items">{Array.from({ length: 6 }, (_, i) => inventoryAt(d, H.slot, t)[i] || "").map((it, i) => (it ? <img key={i} src={itemIcon(it)} alt={it.replace(/^item_/, "").replace(/_/g, " ")} title={it.replace(/^item_/, "").replace(/_/g, " ")} /> : <span key={i} />))}</div>
          </div>
        </div>)}

      <div className="hud-bar">
        <button className="hud-play" onClick={p.onToggle} aria-label={p.playing ? "Pause" : "Play"}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">{p.playing ? <path d="M3 2h4v12H3zM9 2h4v12H9z" fill="currentColor" /> : <path d="M4 2l10 6-10 6z" fill="currentColor" />}</svg>
        </button>
        <input type="range" min={t0} max={t1} step={1} value={t} onChange={(e) => p.onSeek(Number(e.target.value))} aria-label="Position in the match" />
        <select value={p.speed} onChange={(e) => p.onSpeed(Number(e.target.value))} aria-label="Playback speed">{p.speeds.map((s) => <option key={s} value={s}>{s}×</option>)}</select>
        <button aria-pressed={p.auto} onClick={p.onAuto} title="Auto camera: follows the action for you. Drag the map to take over.">Auto<span className="hud-wide"> cam</span></button>
        <button aria-pressed={p.sound} onClick={p.onSound} aria-label={p.sound ? "Sound on" : "Sound off"} title="Sound">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />{p.sound ? <path d="M11 5.5c1 .8 1 4.200 0 5M12.800 3.500c2.200 2 2.200 7 0 9" stroke="currentColor" strokeWidth="1.300" fill="none" /> : <path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.400" />}</svg>
        </button>
        <button aria-pressed={p.full} onClick={p.onFull} aria-label={p.full ? "Leave full screen" : "Full screen"} title="Full screen">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d={p.full ? "M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" : "M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4"} stroke="currentColor" strokeWidth="1.600" fill="none" /></svg>
        </button>
      </div>
    </div>
  );
}
