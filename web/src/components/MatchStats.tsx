"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchData, SeriesKey } from "@/lib/types";
import { countUpTo, idxAt, kdaTimes } from "@/lib/timeline";
import { heroTimeline } from "@/lib/study";
import { TEAM_COLOR, fmtClock, heroIcon, heroShort, itemIcon } from "@/lib/dota";

const OD = "https://api.opendota.com/api";
// Dota's ten player colours, so a line can be told apart from its neighbours.
const COLORS = ["#3375ff", "#66ffbf", "#bf00bf", "#f3f00b", "#ff6b00", "#fe86c2", "#a1b447", "#65d9f7", "#008321", "#a46900"];
type Tab = "score" | "graphs" | "items" | "damage";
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
export default function MatchStats({ d, t, seek, heroIds }: { d: MatchData; t: number; seek: (t: number) => void; heroIds: Record<string, string> }) {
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
  const series = useMemo(() => d.heroes.map((h) => {
    if (m.ours) return { t: T, v: d.frames.heroes[h.slot][m.ours] as ArrayLike<number> };
    const arr: number[] | undefined = od?.[h.slot]?.[m.od!];
    return arr ? { t: arr.map((_, i) => i * 60), v: arr } : null;
  }), [d, m, od, T]);
  const valueAt = (s: { t: ArrayLike<number>; v: ArrayLike<number> } | null) => (s ? s.v[Math.min(s.v.length - 1, m.ours ? fi : Math.max(0, Math.floor(t / 60)))] : undefined);

  useEffect(() => {
    const c = cv.current;
    if (!c || tab !== "graphs") return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext("2d")!, t0 = Math.min(0, T[0]), t1 = T[end], L = 46 * dpr, B = 18 * dpr, top = 8 * dpr;
    let max = 1;
    series.forEach((s, i) => { if (s && !hidden.has(i)) for (let j = 0; j < s.v.length; j++) if (s.v[j] > max) max = s.v[j]; });
    const X = (tt: number) => L + ((tt - t0) / (t1 - t0)) * (W - L - 6 * dpr), Y = (v: number) => top + (H - top - B) * (1 - v / max);
    g.clearRect(0, 0, W, H); g.font = `500 ${10 * dpr}px system-ui, sans-serif`; g.textBaseline = "middle";
    for (const f of [0, 0.5, 1]) { g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(L, Y(max * f), W - L, dpr); g.fillStyle = "#8b939d"; g.textAlign = "right"; g.fillText(k(max * f), L - 5 * dpr, Y(max * f)); }
    g.textAlign = "center";
    for (let mm = 0; mm * 60 <= t1; mm += 10) { g.fillStyle = "rgba(255,255,255,.06)"; g.fillRect(X(mm * 60), top, dpr, H - top - B); g.fillStyle = "#8b939d"; g.fillText(`${mm}m`, X(mm * 60), H - 8 * dpr); }
    series.forEach((s, i) => {
      if (!s || hidden.has(i)) return;
      const step = Math.max(1, Math.floor(s.v.length / (W / 2)));
      g.beginPath();
      for (let j = 0; j < s.v.length; j += step) { const x = X(s.t[j]), y = Y(s.v[j]); if (j) g.lineTo(x, y); else g.moveTo(x, y); }
      g.strokeStyle = COLORS[i]; g.lineWidth = 1.8 * dpr; g.setLineDash(i >= 5 ? [5 * dpr, 3 * dpr] : []); g.stroke();   // Dire lines are dashed
    });
    g.setLineDash([]); g.fillStyle = "#fff"; g.fillRect(X(t) - dpr / 2, top, dpr, H - top - B);
  }, [tab, series, hidden, t, T, end]);

  const tabs: [Tab, string][] = [["score", "Scoreboard"], ["graphs", "Graphs"], ["items", "Items & neutrals"], ["damage", "Damage & healing"]];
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
            <span className="mut" style={{ fontSize: 13 }}>Click the chart to jump there. Click a hero to hide its line. Dire lines are dashed.</span>
          </div>
          <canvas ref={cv} className="graph" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(), L = 46, t0 = Math.min(0, T[0]); seek(t0 + ((e.clientX - r.left - L) / (r.width - L - 6)) * (T[end] - t0)); }} />
          <div className="glegend">
            {d.heroes.map((h, i) => (
              <button key={h.slot} className={hidden.has(i) ? "off" : ""} onClick={() => { const s = new Set(hidden); if (s.has(i)) s.delete(i); else s.add(i); setHidden(s); }}>
                <i style={{ background: COLORS[i] }} /><img src={heroIcon(h.name)} alt="" width={18} height={18} loading="lazy" />{heroShort(h.name)} <b>{k(valueAt(series[i]) as number | undefined)}</b>
              </button>
            ))}
          </div>
          <p className="mut small">Values in the legend are at {fmtClock(t)}. Damage and healing lines are per minute, from OpenDota. {odMsg}</p>
        </>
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
