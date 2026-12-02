"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { MatchData, SeriesKey } from "@/lib/types";
import { countUpTo, idxAt, inventoryAt, kdaTimes } from "@/lib/timeline";
import { heroTimeline } from "@/lib/study";
import { TEAM_COLOR, fmtClock, heroIcon, heroShort, itemIcon } from "@/lib/dota";

const OD = "https://api.opendota.com/api";
// Dota's ten player colours, so a line can be told apart from its neighbours.
const COLORS = ["#3375ff", "#66ffbf", "#bf00bf", "#f3f00b", "#ff6b00", "#fe86c2", "#a1b447", "#65d9f7", "#008321", "#a46900"];
type Tab = "score" | "graphs" | "gaps" | "prog" | "items" | "damage";
type Mode = "heroes" | "rate" | "team" | "duel";
const ROLE = ["", "Carry", "Mid", "Offlane", "Soft support", "Hard support"];
type Metric = { key: string; label: string; ours?: SeriesKey; od?: string };
const METRICS: Metric[] = [
  { key: "nw", label: "Net worth", ours: "net_worth" }, { key: "xp", label: "Experience", ours: "xp" }, { key: "level", label: "Level", ours: "level" },
  { key: "lh", label: "Last hits", ours: "lh" }, { key: "dn", label: "Denies", ours: "dn" }, { key: "gold", label: "Gold in the bank", ours: "gold" },
  { key: "hd", label: "Hero damage", od: "hero_damage_t" }, { key: "td", label: "Tower damage", od: "tower_damage_t" }, { key: "heal", label: "Hero healing", od: "hero_healing_t" },
];
const n = (v: number | undefined | null) => (v == null ? "–" : Math.round(v).toLocaleString("en"));
const k = (v: number | undefined | null) => (v == null ? "–" : v >= 10000 ? (v / 1000).toFixed(1) + "k" : Math.round(v).toLocaleString("en"));
const pretty = (s: string) => s.replace(/^npc_dota_hero_/, "").replace(/^npc_dota_/, "").replace(/_/g, " ");

// Everything about a match in numbers: scoreboard, graphs over time, item and neutral item timings, damage and healing.
// Positions, levels, farm and items come from the replay itself; damage, healing and a few totals come from OpenDota's parse.
export default function MatchStats({ d, t, seek, heroIds, roles = "" }: { d: MatchData; t: number; seek: (t: number) => void; heroIds: Record<string, string>; roles?: string }) {
  const [mode, setMode] = useState<Mode>("heroes");
  const [duel, setDuel] = useState<[number, number]>([0, 5]);
  const [gapAt, setGapAt] = useState(10);
  const [tab, setTab] = useState<Tab>("score");
  const [od, setOd] = useState<any[] | null>(null);       // OpenDota players, in our slot order
  const [odMsg, setOdMsg] = useState("Loading damage and healing from OpenDota…");
  const [metric, setMetric] = useState("nw");
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const cv = useRef<HTMLCanvasElement>(null);
  const kda = useMemo(() => kdaTimes(d), [d]);
  const T = d.frames.t, fi = idxAt(T, t), end = T.length - 1;

  useEffect(() => {
    let live = true;
    fetch(`${OD}/matches/${d.meta.match_id}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((m) => {
      if (!live) return;
      const bySlot = d.heroes.map((h) => (m.players || []).find((p: any) => heroIds[p.hero_id] === h.name.replace("npc_dota_hero_", "")) || null);
      if (!bySlot.some(Boolean)) { setOdMsg("OpenDota has no player data for this match."); return; }
      setOd(bySlot);
      setOdMsg(bySlot.some((p) => p?.hero_damage_t) ? "" : "OpenDota has not parsed this replay, so only end-of-game totals are available.");
    }).catch(() => live && setOdMsg("Could not reach OpenDota, so damage and healing are not shown."));
    return () => { live = false; };
  }, [d, heroIds]);

  // neutral item history from the replay's inventory (slot 10 = neutral item, 11 = enchantment)
  const neutrals = useMemo(() => d.heroes.map((h) => {
    const out: { t: number; item: string; ench: string }[] = [];
    for (const c of d.inventory[h.slot] || []) {
      const item = c.items[10] || "", ench = c.items[11] || "";
      if (item && (!out.length || out[out.length - 1].item !== item || out[out.length - 1].ench !== ench)) out.push({ t: c.t, item, ench });
    }
    return out;
  }), [d]);
  const timelines = useMemo(() => d.heroes.map((h) => heroTimeline(d, h.slot)), [d]);

  // ---- graph ----
  const m = METRICS.find((x) => x.key === metric)!;
  const base = useMemo(() => d.heroes.map((h) => {
    if (m.ours) return { t: T as ArrayLike<number>, v: d.frames.heroes[h.slot][m.ours] as ArrayLike<number> };
    const arr: number[] | undefined = od?.[h.slot]?.[m.od!];
    return arr ? { t: arr.map((_, i) => i * 60) as ArrayLike<number>, v: arr as ArrayLike<number> } : null;
  }), [d, m, od, T]);
  // Each line is {t, v, colour, label}. Modes: every hero; growth per minute; Radiant minus Dire; one hero minus another.
  const series = useMemo(() => {
    type S = { t: ArrayLike<number>; v: ArrayLike<number>; color: string; dash: boolean; slot: number } | null;
    const perMinute = (s: { t: ArrayLike<number>; v: ArrayLike<number> }) => {   // value gained in each minute
      const tt: number[] = [], vv: number[] = [];
      for (let mm = 1; mm * 60 <= (s.t[s.t.length - 1] as number); mm++) {
        const at = (sec: number) => { let lo = 0, hi = s.t.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (s.t[mid] <= sec) lo = mid; else hi = mid - 1; } return s.v[lo]; };
        tt.push(mm * 60); vv.push(at(mm * 60) - at((mm - 1) * 60));
      }
      return { t: tt, v: vv };
    };
    if (mode === "heroes") return base.map((s, i): S => (s ? { ...s, color: COLORS[i], dash: i >= 5, slot: i } : null));
    if (mode === "rate") return base.map((s, i): S => (s ? { ...perMinute(s), color: COLORS[i], dash: i >= 5, slot: i } : null));
    const ref = base.find(Boolean);
    if (!ref) return [];
    const diff = (plus: number[], minus: number[]) => Array.from({ length: ref.t.length }, (_, j) =>
      plus.reduce((a, i) => a + ((base[i]?.v[j] as number) || 0), 0) - minus.reduce((a, i) => a + ((base[i]?.v[j] as number) || 0), 0));
    if (mode === "team") return [{ t: ref.t, v: diff([0, 1, 2, 3, 4], [5, 6, 7, 8, 9]), color: "#e3b34f", dash: false, slot: -1 } as S];
    return [{ t: ref.t, v: diff([duel[0]], [duel[1]]), color: COLORS[duel[0]], dash: false, slot: -1 } as S];
  }, [base, mode, duel]);
  const valueAt = (s: { t: ArrayLike<number>; v: ArrayLike<number> } | null | undefined) => {
    if (!s || !s.t.length) return undefined;
    let lo = 0, hi = s.t.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((s.t[mid] as number) <= t) lo = mid; else hi = mid - 1; }
    return s.v[lo] as number;
  };
  const signed = mode === "team" || mode === "duel";

  useEffect(() => {
    const c = cv.current;
    if (!c || tab !== "graphs") return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext("2d")!, t0 = Math.min(0, T[0]), t1 = T[end], L = 46 * dpr, B = 18 * dpr, top = 8 * dpr;
    let max = 1, min = 0;
    series.forEach((s) => { if (s && !hidden.has(s.slot)) for (let j = 0; j < s.v.length; j++) { const v = s.v[j] as number; if (v > max) max = v; if (v < min) min = v; } });
    if (signed) { max = Math.max(max, -min); min = -max; }
    const X = (tt: number) => L + ((tt - t0) / (t1 - t0)) * (W - L - 6 * dpr), Y = (v: number) => top + (H - top - B) * (1 - (v - min) / (max - min || 1));
    g.clearRect(0, 0, W, H); g.font = `500 ${10 * dpr}px system-ui, sans-serif`; g.textBaseline = "middle";
    for (const f of [0, 0.5, 1]) { const v = min + (max - min) * f; g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(L, Y(v), W - L, dpr); g.fillStyle = "#8b939d"; g.textAlign = "right"; g.fillText((signed && v > 0 ? "+" : "") + k(Math.abs(v) < 1 ? 0 : v), L - 5 * dpr, Y(v)); }
    g.textAlign = "center";
    for (let mm = 0; mm * 60 <= t1; mm += 10) { g.fillStyle = "rgba(255,255,255,.06)"; g.fillRect(X(mm * 60), top, dpr, H - top - B); g.fillStyle = "#8b939d"; g.fillText(`${mm}m`, X(mm * 60), H - 8 * dpr); }
    series.forEach((s) => {
      if (!s || hidden.has(s.slot)) return;
      const step = Math.max(1, Math.floor(s.v.length / (W / 2)));
      g.beginPath();
      for (let j = 0; j < s.v.length; j += step) { const x = X(s.t[j] as number), y = Y(s.v[j] as number); if (j) g.lineTo(x, y); else g.moveTo(x, y); }
      g.strokeStyle = s.color; g.lineWidth = 1.8 * dpr; g.setLineDash(s.dash ? [5 * dpr, 3 * dpr] : []); g.stroke();   // Dire lines are dashed
      if (signed) {   // shade the lead: green above zero (first side ahead), red below
        g.lineTo(X(s.t[s.t.length - 1] as number), Y(0)); g.lineTo(X(s.t[0] as number), Y(0)); g.closePath();
        const gr = g.createLinearGradient(0, top, 0, H - B); gr.addColorStop(0, "rgba(62,196,109,.35)"); gr.addColorStop(0.5, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(224,80,60,.35)");
        g.fillStyle = gr; g.fill();
      }
    });
    g.setLineDash([]); g.fillStyle = "#fff"; g.fillRect(X(t) - dpr / 2, top, dpr, H - top - B);
  }, [tab, series, hidden, t, T, end, signed]);

  const tabs: [Tab, string][] = [["score", "Scoreboard"], ["graphs", "Graphs"], ["gaps", "Gaps"], ["prog", "Item progression"], ["items", "Item timings"], ["damage", "Damage & healing"]];
  // role against role: Radiant's position N against Dire's position N (positions are estimates), plus the team totals
  const pairs = useMemo(() => {
    const out: { label: string; a: number[]; b: number[] }[] = [];
    if (roles.length === 10) for (let r = 1; r <= 5; r++) {
      const a = [0, 1, 2, 3, 4].filter((i) => Number(roles[i]) === r), b = [5, 6, 7, 8, 9].filter((i) => Number(roles[i]) === r);
      if (a.length === 1 && b.length === 1) out.push({ label: ROLE[r], a, b });
    }
    out.push({ label: "Team", a: [0, 1, 2, 3, 4], b: [5, 6, 7, 8, 9] });
    return out;
  }, [roles]);
  const marks = [5, 10, 15, 20, 30, 40].filter((mm) => mm * 60 <= T[end]);
  const at = (slot: number, key: SeriesKey, sec: number) => d.frames.heroes[slot][key][idxAt(T, sec)];
  const total = (slots: number[], key: SeriesKey, sec: number) => slots.reduce((a, i) => a + at(i, key, sec), 0);
  const gapCell = (a: number, b: number) => {
    const dlt = a - b;
    return <td className="num"><span className={dlt > 0 ? "rad" : dlt < 0 ? "dire" : "mut"}>{dlt > 0 ? "+" : dlt < 0 ? "−" : ""}{k(Math.abs(dlt))}</span> <small className="mut">{k(a)} : {k(b)}</small></td>;
  };
  const sum = (o: Record<string, number> | undefined) => (o ? Object.values(o).reduce((a, b) => a + b, 0) : undefined);
  const top = (o: Record<string, number> | undefined, count: number, onlyHeroes = false) =>
    Object.entries(o || {}).filter(([key]) => !onlyHeroes || key.startsWith("npc_dota_hero_")).sort((a, b) => b[1] - a[1]).slice(0, count);

  return (
    <section className="mstats">
      <div className="tabs" role="tablist">{tabs.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>

      {tab === "score" && (
        <div className="scroll data wide">
          <table className="score">
            <thead><tr><th>Hero</th><th className="num">Lvl</th><th className="num">K / D / A</th><th className="num">LH / DN</th><th className="num">Net worth</th>
              <th className="num">GPM</th><th className="num">XPM</th><th className="num">Hero dmg</th><th className="num">Tower dmg</th><th className="num">Healing</th><th className="num">Dmg taken</th><th className="num">Stuns</th><th className="num">Stacks</th><th className="num">Wards</th></tr></thead>
            <tbody>
              {d.heroes.map((h) => {
                const s = d.frames.heroes[h.slot], p = od?.[h.slot];
                return (
                  <tr key={h.slot} className={h.team === 2 ? "radrow" : "direrow"}>
                    <td><span className="muchip"><img src={heroIcon(h.name)} alt="" width={22} height={22} loading="lazy" />{heroShort(h.name)}</span></td>
                    <td className="num">{s.level[end]}</td>
                    <td className="num">{kda[h.slot].k.length} / {kda[h.slot].d.length} / {kda[h.slot].a.length}</td>
                    <td className="num">{s.lh[end]} / {s.dn[end]}</td>
                    <td className="num gold">{n(s.net_worth[end])}</td>
                    <td className="num">{n(p?.gold_per_min)}</td><td className="num">{n(p?.xp_per_min)}</td>
                    <td className="num">{n(p?.hero_damage)}</td><td className="num">{n(p?.tower_damage)}</td><td className="num">{n(p?.hero_healing)}</td>
                    <td className="num">{n(sum(p?.damage_taken))}</td><td className="num">{p?.stuns != null ? p.stuns.toFixed(0) + "s" : "–"}</td>
                    <td className="num">{n(p?.camps_stacked)}</td><td className="num">{p ? `${p.obs_placed ?? 0} / ${p.sen_placed ?? 0}` : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mut small">End of game. Level, kills, farm and net worth are from the replay; the other columns from OpenDota. Wards are observer / sentry. {odMsg}</p>
        </div>
      )}

      {tab === "graphs" && (
        <>
          <div className="filters">
            <select value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Metric">{METRICS.map((x) => <option key={x.key} value={x.key} disabled={!!x.od && !od?.some((p) => p?.[x.od!])}>{x.label}</option>)}</select>
            <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="View">
              <option value="heroes">Each hero, total</option><option value="rate">Each hero, growth per minute</option>
              <option value="team">Team gap: Radiant minus Dire</option><option value="duel">Gap between two heroes</option>
            </select>
            {mode === "duel" && [0, 1].map((side) => (
              <select key={side} value={duel[side]} aria-label={side ? "Second hero" : "First hero"} onChange={(e) => { const nx: [number, number] = [...duel]; nx[side] = Number(e.target.value); setDuel(nx); }}>
                {d.heroes.map((h) => <option key={h.slot} value={h.slot}>{heroShort(h.name)}</option>)}
              </select>
            ))}
            <span className="mut" style={{ fontSize: 13 }}>Click the chart to jump there.{mode === "heroes" || mode === "rate" ? " Click a hero to hide its line. Dire lines are dashed." : " Above zero: the first side is ahead."}</span>
          </div>
          <canvas ref={cv} className="graph" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(), L = 46, t0 = Math.min(0, T[0]); seek(t0 + ((e.clientX - r.left - L) / (r.width - L - 6)) * (T[end] - t0)); }} />
          {signed ? (() => {
            const v = valueAt(series[0]) ?? 0, first = mode === "team" ? "Radiant" : heroShort(d.heroes[duel[0]].name), second = mode === "team" ? "Dire" : heroShort(d.heroes[duel[1]].name);
            return <p className="gapnow">At {fmtClock(t)}: <b className={v > 0 ? "rad" : v < 0 ? "dire" : ""}>{v === 0 ? "level" : `${v > 0 ? first : second} ahead by ${k(Math.abs(v))}`}</b> <span className="mut">({m.label.toLowerCase()})</span></p>;
          })() : (
            <div className="glegend">
              {d.heroes.map((h, i) => (
                <button key={h.slot} className={hidden.has(i) ? "off" : ""} onClick={() => { const s = new Set(hidden); if (s.has(i)) s.delete(i); else s.add(i); setHidden(s); }}>
                  <i style={{ background: COLORS[i] }} /><img src={heroIcon(h.name)} alt="" width={18} height={18} loading="lazy" />{heroShort(h.name)} <b>{k(valueAt(series[i]))}{mode === "rate" ? "/min" : ""}</b>
                </button>
              ))}
            </div>
          )}
          <p className="mut small">Values in the legend are at {fmtClock(t)}. Damage and healing lines are per minute, from OpenDota. {odMsg}</p>
        </>
      )}

      {tab === "gaps" && (
        <>
          <div className="filters">
            <div className="tabs">{marks.map((mm) => <button key={mm} role="tab" aria-selected={gapAt === mm} onClick={() => setGapAt(mm)}>{mm}:00</button>)}
              <button role="tab" aria-selected={gapAt === 0} onClick={() => setGapAt(0)}>End</button></div>
            <button onClick={() => seek(gapAt ? gapAt * 60 : T[end])}>Jump there</button>
          </div>
          <div className="scroll data wide">
            <table className="score">
              <thead><tr><th>Matchup</th><th>Radiant</th><th>Dire</th><th className="num">Last hits</th><th className="num">Denies</th><th className="num">Net worth</th><th className="num">XP</th><th className="num">Level</th></tr></thead>
              <tbody>
                {pairs.map((p) => {
                  const sec = gapAt ? gapAt * 60 : T[end], icons = (slots: number[]) => <span className="muchip">{slots.map((i) => <img key={i} src={heroIcon(d.heroes[i].name)} alt={heroShort(d.heroes[i].name)} title={heroShort(d.heroes[i].name)} width={22} height={22} loading="lazy" />)}{slots.length === 1 && heroShort(d.heroes[slots[0]].name)}</span>;
                  return (
                    <tr key={p.label}><td><b>{p.label}</b></td><td>{icons(p.a)}</td><td>{icons(p.b)}</td>
                      {(["lh", "dn", "net_worth", "xp"] as SeriesKey[]).map((key) => <Fragment key={key}>{gapCell(total(p.a, key, sec), total(p.b, key, sec))}</Fragment>)}
                      {p.a.length === 1 ? gapCell(at(p.a[0], "level", sec), at(p.b[0], "level", sec)) : <td className="num mut">–</td>}</tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mut small">Radiant minus Dire, with both values. Each row sets Radiant&apos;s hero in a position against Dire&apos;s hero in the same position; positions are estimated from lanes and farm, so a row is missing when a team has no clear hero for it.</p>
        </>
      )}

      {tab === "prog" && (
        <div className="scroll data wide">
          <table className="score prog">
            <thead><tr><th>Hero</th>{marks.map((mm) => <th key={mm}>{mm}:00</th>)}<th>End</th></tr></thead>
            <tbody>
              {d.heroes.map((h) => (
                <tr key={h.slot} className={h.team === 2 ? "radrow" : "direrow"}>
                  <td><span className="muchip"><img src={heroIcon(h.name)} alt="" width={22} height={22} loading="lazy" />{heroShort(h.name)}</span></td>
                  {[...marks.map((mm) => mm * 60), T[end]].map((sec) => {
                    const inv = inventoryAt(d, h.slot, sec), main = inv.slice(0, 6).filter(Boolean);
                    return (
                      <td key={sec} className={sec <= t ? "" : "future"} onClick={() => seek(sec)} title={`Jump to ${fmtClock(sec)}`}>
                        <div className="inv">{main.map((it, i) => <img key={i} src={itemIcon(it)} alt={pretty(it)} title={pretty(it)} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />)}
                          {inv[10] && <img className="nt" src={itemIcon(inv[10])} alt={pretty(inv[10])} title={`Neutral: ${pretty(inv[10])}`} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />}</div>
                        <small className="mut">L{at(h.slot, "level", sec)} · {k(at(h.slot, "net_worth", sec))} · {at(h.slot, "lh", sec)}/{at(h.slot, "dn", sec)}</small>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mut small">What each hero was carrying at each mark (six main slots, round icon = neutral item), with level, net worth and last hits / denies. Click a cell to jump there.</p>
        </div>
      )}

      {tab === "items" && (
        <div className="itemrows">
          {d.heroes.map((h) => (
            <div key={h.slot} className="irow" style={{ borderLeftColor: TEAM_COLOR[h.team] }}>
              <span className="muchip"><img src={heroIcon(h.name)} alt="" width={22} height={22} loading="lazy" />{heroShort(h.name)}</span>
              <div className="htl-items">
                {timelines[h.slot].items.map((i) => (
                  <button key={i.item} className={i.t <= t ? "" : "future"} title={`${pretty(i.item)} at ${fmtClock(i.t)}`} onClick={() => seek(i.t - 3)}>
                    <img src={itemIcon(i.item)} alt={pretty(i.item)} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /><span>{fmtClock(i.t)}</span></button>
                ))}
              </div>
              {neutrals[h.slot].length > 0 && (
                <div className="htl-items neut">
                  <span className="mut">Neutral</span>
                  {neutrals[h.slot].map((x, i) => (
                    <button key={i} className={x.t <= t ? "" : "future"} title={`${pretty(x.item)}${x.ench ? " with " + pretty(x.ench.replace("enhancement_", "")) : ""} at ${fmtClock(x.t)}`} onClick={() => seek(x.t - 3)}>
                      <img src={itemIcon(x.item)} alt={pretty(x.item)} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /><span>{fmtClock(x.t)}</span></button>
                  ))}
                </div>
              )}
            </div>
          ))}
          <p className="mut small">The first time each item sits in a hero&apos;s six main slots, and every neutral item change, from the replay. Faded items are still ahead of the current time. Click one to jump to it.</p>
        </div>
      )}

      {tab === "damage" && (od ? (
        <div className="scroll data wide">
          <table className="score">
            <thead><tr><th>Hero</th><th className="num">To heroes</th><th className="num">To all units</th><th>Biggest sources of hero damage</th><th className="num">Taken</th><th>Took most from</th><th className="num">Healing</th></tr></thead>
            <tbody>
              {d.heroes.map((h) => {
                const p = od[h.slot];
                const maxHero = Math.max(1, ...od.map((x) => x?.hero_damage || 0));
                return (
                  <tr key={h.slot} className={h.team === 2 ? "radrow" : "direrow"}>
                    <td><span className="muchip"><img src={heroIcon(h.name)} alt="" width={22} height={22} loading="lazy" />{heroShort(h.name)}</span></td>
                    <td className="num"><span className="dbar"><i style={{ width: `${((p?.hero_damage || 0) * 100) / maxHero}%`, background: TEAM_COLOR[h.team] }} /></span>{n(p?.hero_damage)}</td>
                    <td className="num">{n(sum(p?.damage))}</td>
                    <td className="srcs">{top(p?.damage_inflictor, 4).map(([name, v]) => <span key={name}><b>{name === "null" ? "attacks" : pretty(name.replace(h.name.replace("npc_dota_hero_", "") + "_", ""))}</b> {k(v)}</span>)}</td>
                    <td className="num">{n(sum(p?.damage_taken))}</td>
                    <td className="srcs">{top(p?.damage_taken, 3, true).map(([name, v]) => <span key={name}><b>{pretty(name)}</b> {k(v)}</span>)}</td>
                    <td className="num">{n(p?.hero_healing)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mut small">From OpenDota&apos;s parse of this replay, end of game. &quot;To heroes&quot; is damage dealt to enemy heroes after reductions; &quot;To all units&quot; adds creeps, neutrals and summons.
            Damage before armour and resistances is not recorded in replays. {odMsg}</p>
        </div>
      ) : <p className="note">{odMsg}</p>)}
    </section>
  );
}
