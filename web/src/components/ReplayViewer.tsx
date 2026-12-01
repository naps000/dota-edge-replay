"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameEvent, MatchData, MatchSummary } from "@/lib/types";
import { loadMatch } from "@/lib/load";
import { mapForPatch } from "@/lib/maps";
import { advantage, heroAt, idxAt, inventoryAt, viewBounds } from "@/lib/timeline";
import { TEAM_COLOR, fmtClock, heroIcon, heroShort, itemIcon, unitShort } from "@/lib/dota";

type LayerKey = "backdrop" | "objectives" | "camps" | "creeps" | "wards" | "trails" | "kills" | "labels";
const LAYER_LABELS: Record<LayerKey, string> = {
  backdrop: "Map image", objectives: "Buildings & objectives", camps: "Neutral camps", creeps: "Creeps",
  wards: "Wards", trails: "Trails", kills: "Kill markers", labels: "Hero labels",
};
const FEED_TYPES = new Set(["kill", "building_kill", "roshan_kill", "aegis_pickup", "aegis_stolen", "aegis_denied", "tormentor_kill"]);

const imgCache = new Map<string, HTMLImageElement>();
function img(src: string): HTMLImageElement {
  let im = imgCache.get(src);
  if (!im) { im = new Image(); im.src = src; imgCache.set(src, im); }
  return im;
}

function buildingLabel(n: string): string {
  return n.replace(/^(npc_)?dota_/, "").replace("goodguys", "Radiant").replace("badguys", "Dire").replace("good_", "Radiant ").replace("bad_", "Dire ").replace(/_/g, " ");
}

function describe(e: GameEvent, d: MatchData): string {
  const hn = (s: number) => (s >= 0 ? heroShort(d.heroes[s].name) : "");
  switch (e.type) {
    case "kill": {
      const k = e.hero >= 0 ? hn(e.hero) : unitShort(e.name || "?");
      return `${k} killed ${hn(e.target)}${e.extra?.includes("reincarnated") ? " (reincarnated)" : ""}`;
    }
    case "building_kill": return `${buildingLabel(e.name || "")} destroyed${e.hero >= 0 ? " by " + hn(e.hero) : ""}`;
    case "roshan_kill": return `Roshan killed${e.hero >= 0 ? " by " + hn(e.hero) : ""} (${e.team === 2 ? "Radiant" : e.team === 3 ? "Dire" : "?"})`;
    case "aegis_pickup": return `${hn(e.hero)} picked up the Aegis`;
    case "aegis_stolen": return `${hn(e.hero)} stole the Aegis`;
    case "aegis_denied": return `${hn(e.hero)} denied the Aegis`;
    case "tormentor_kill": return `Tormentor killed${e.hero >= 0 ? " by " + hn(e.hero) : ""}`;
    default: return e.type;
  }
}

export default function ReplayViewer({ summary }: { summary: MatchSummary }) {
  const [d, setD] = useState<MatchData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0); // throttled copy of tRef for React panels
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(8);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    backdrop: true, objectives: true, camps: false, creeps: true, wards: true, trails: true, kills: true, labels: true,
  });
  const [copied, setCopied] = useState(false);
  const tRef = useRef(0);
  const playRef = useRef(false);
  const speedRef = useRef(8);
  const layersRef = useRef(layers);
  const viewRef = useRef({ zoom: 1, cx: 0, cy: 0 }); // zoom & pan in world units
  const mapCv = useRef<HTMLCanvasElement>(null);
  const chartCv = useRef<HTMLCanvasElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => { playRef.current = playing; }, [playing]);
  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { layersRef.current = layers; }, [layers]);

  useEffect(() => {
    loadMatch(summary.file).then((m) => {
      const q = new URLSearchParams(window.location.search);
      const t0 = q.has("t") ? Number(q.get("t")) : 0;
      tRef.current = Math.max(m.frames.t[0], Math.min(isFinite(t0) ? t0 : 0, m.frames.t.at(-1)!));
      setTick(tRef.current);
      setD(m);
    }).catch((e) => setErr(String(e)));
  }, [summary.file]);

  const derived = useMemo(() => {
    if (!d) return null;
    const vb = viewBounds(d);
    const map = mapForPatch(d.meta.patch);
    const nwAdv = advantage(d, "net_worth");
    const xpAdv = advantage(d, "xp");
    const feed = d.events.filter((e) => FEED_TYPES.has(e.type));
    const kills = d.events.filter((e) => e.type === "kill" && !e.extra?.includes("reincarnated"));
    d.heroes.forEach((h) => img(heroIcon(h.name)));
    const backdropImg = map.backdrop ? img(map.backdrop.src) : null;
    return { vb, map, nwAdv, xpAdv, feed, kills, backdropImg };
  }, [d]);

  const seek = useCallback((t: number) => {
    if (!d) return;
    tRef.current = Math.max(d.frames.t[0], Math.min(t, d.frames.t.at(-1)!));
    setTick(tRef.current);
  }, [d]);

  // keep ?t= in the URL while paused, for sharing
  useEffect(() => {
    if (!d || playing) return;
    const u = new URL(window.location.href);
    u.searchParams.set("t", String(Math.round(tick)));
    window.history.replaceState(null, "", u.toString());
  }, [tick, playing, d]);

  // ---------- drawing ----------
  const draw = useCallback(() => {
    const cv = mapCv.current;
    if (!cv || !d || !derived) return;
    const g = cv.getContext("2d")!;
    const S = cv.width, L = layersRef.current, t = tRef.current;
    const { vb, map } = derived;
    const v = viewRef.current;
    const span = vb.size / v.zoom;
    const cx = vb.x0 + vb.size / 2 + v.cx, cy = vb.y0 + vb.size / 2 + v.cy;
    const wx0 = cx - span / 2, wy0 = cy - span / 2;
    const P = (x: number, y: number): [number, number] => [((x - wx0) / span) * S, S - ((y - wy0) / span) * S];
    const k = S / span; // px per world unit
    g.fillStyle = "#14201a"; g.fillRect(0, 0, S, S);

    if (L.backdrop && map.backdrop && derived.backdropImg?.complete && derived.backdropImg.naturalWidth) {
      const b = map.backdrop;
      const [px, py] = P(b.x0, b.y0 + b.size);
      g.globalAlpha = 0.85; g.drawImage(derived.backdropImg, px, py, b.size * k, b.size * k); g.globalAlpha = 1;
    } else {
      // schematic fallback: lanes through replay tower coordinates
      const B = Object.fromEntries(d.static.filter((s) => s.kind === "tower").map((s) => [s.name, s]));
      const lane = (names: string[]) => {
        const pts = names.map((n) => B[n]).filter(Boolean);
        if (pts.length < 2) return;
        g.strokeStyle = "rgba(200,180,130,.25)"; g.lineWidth = 260 * k; g.lineCap = "round"; g.beginPath();
        g.moveTo(...P(pts[0].x, pts[0].y)); pts.slice(1).forEach((p) => g.lineTo(...P(p.x, p.y))); g.stroke();
      };
      for (const l of ["top", "mid", "bot"]) lane([3, 2, 1].map((i) => `dota_goodguys_tower${i}_${l}`).concat([1, 2, 3].map((i) => `dota_badguys_tower${i}_${l}`)));
    }

    const R = Math.max(9, 330 * k);
    // static entities from the replay
    for (const s of d.static) {
      const [px, py] = P(s.x, s.y);
      const alive = s.death_t == null || t < s.death_t;
      if (L.objectives && (s.kind === "tower" || s.kind === "barracks" || s.kind === "ancient")) {
        const r = s.kind === "ancient" ? R * 1.1 : s.kind === "tower" ? R * 0.6 : R * 0.45;
        g.fillStyle = alive ? TEAM_COLOR[s.team] || "#aaa" : "rgba(90,90,90,.6)"; g.strokeStyle = "#000"; g.lineWidth = 1.5;
        g.beginPath();
        if (s.kind === "barracks") g.rect(px - r, py - r, 2 * r, 2 * r); else g.arc(px, py, r, 0, 7);
        g.fill(); g.stroke();
      } else if (L.objectives && ["outpost", "twin_gate", "lotus_pool", "wisdom_shrine", "watcher", "fountain", "tormentor_spawner", "marker"].includes(s.kind)) {
        if (s.kind === "marker" && !/roshan|miniboss/.test(s.name)) continue;
        const sym: Record<string, [string, string]> = {
          outpost: ["◆", "#f2cc60"], twin_gate: ["⛩", "#b691ff"], lotus_pool: ["✿", "#ff9bd2"], wisdom_shrine: ["✦", "#7fd6ff"],
          watcher: ["•", "#e6edf3"], fountain: ["⛲", "#ffffff"], tormentor_spawner: ["", ""], marker: ["", ""],
        };
        let [ch, col] = sym[s.kind];
        if (s.kind === "marker") { ch = "◌"; col = /roshan/.test(s.name) ? "#ff7b72" : "#d2a8ff"; }
        if (!ch) continue;
        g.font = `bold ${Math.round(R * 1.1)}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
        g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.8)"; g.strokeText(ch, px, py); g.fillStyle = col; g.fillText(ch, px, py);
      } else if (L.camps && s.kind === "neutral_camp") {
        g.strokeStyle = "rgba(255,215,0,.7)"; g.lineWidth = 1.5; g.beginPath(); g.arc(px, py, R * 0.5, 0, 7); g.stroke();
      }
    }

    // creeps (2 s samples, nearest)
    if (L.creeps && d.creeps.t.length) {
      const row = d.creeps.rows[idxAt(d.creeps.t, t)] || [];
      for (let i = 0; i + 4 < row.length; i += 5) {
        const name = d.creeps.unit_types[row[i]] || "", team = row[i + 1];
        const [px, py] = P(row[i + 2], row[i + 3]);
        if (name === "npc_dota_roshan" || name === "npc_dota_miniboss") {
          const [rx, ry] = [px, py], big = R * 0.9;
          g.fillStyle = name === "npc_dota_roshan" ? "#ff7b72" : "#d2a8ff"; g.strokeStyle = "#000"; g.lineWidth = 2;
          g.beginPath(); g.arc(rx, ry, big, 0, 7); g.fill(); g.stroke();
          g.fillStyle = "#000"; g.font = `bold ${Math.round(big * 1.2)}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText(name === "npc_dota_roshan" ? "R" : "T", rx, ry + 1);
          continue;
        }
        const neutral = name.includes("neutral") || team === 4 || team === 0;
        g.fillStyle = neutral ? "rgba(240,200,80,.85)" : team === 2 ? "rgba(120,230,150,.9)" : "rgba(255,130,110,.9)";
        const r = name.includes("siege") ? R * 0.32 : R * 0.22;
        g.beginPath(); g.arc(px, py, Math.max(2, r), 0, 7); g.fill();
      }
    }

    // wards
    if (L.wards) {
      for (const w of d.wards) {
        if (t < w.t0 || (w.t1 != null && t >= w.t1)) continue;
        const [px, py] = P(w.x, w.y);
        const col = w.type === "obs" ? "#f2cc60" : "#58a6ff";
        if (w.type === "obs") { g.fillStyle = "rgba(242,204,96,.07)"; g.beginPath(); g.arc(px, py, 1600 * k, 0, 7); g.fill(); }
        g.fillStyle = col; g.strokeStyle = TEAM_COLOR[w.team] || "#000"; g.lineWidth = 2;
        g.beginPath(); g.moveTo(px, py - R * 0.55); g.lineTo(px + R * 0.45, py + R * 0.35); g.lineTo(px - R * 0.45, py + R * 0.35); g.closePath(); g.fill(); g.stroke();
      }
    }

    // kill markers (fade 20 s)
    if (L.kills) {
      for (const e of derived.kills) {
        const age = t - e.t;
        if (age < 0 || age > 20 || e.x == null || e.y == null) continue;
        const [px, py] = P(e.x, e.y), vt = d.heroes[e.target]?.team;
        g.globalAlpha = 1 - age / 20; g.strokeStyle = TEAM_COLOR[vt] || "#fff"; g.lineWidth = 3; const r = R * 0.7;
        g.beginPath(); g.moveTo(px - r, py - r); g.lineTo(px + r, py + r); g.moveTo(px + r, py - r); g.lineTo(px - r, py + r); g.stroke();
        g.globalAlpha = 1;
      }
    }

    // trails (15 s)
    if (L.trails) {
      d.heroes.forEach((h) => {
        g.strokeStyle = TEAM_COLOR[h.team]; g.globalAlpha = 0.45; g.lineWidth = 2; g.beginPath();
        let started = false, prev: [number, number] | null = null;
        for (let s = Math.max(d.frames.t[0], t - 15); s <= t; s += 1) {
          const st = heroAt(d, h.slot, s);
          if (!st.alive) { started = false; continue; }
          if (prev && Math.hypot(st.x - prev[0], st.y - prev[1]) > 1500) started = false;
          const [px, py] = P(st.x, st.y);
          if (started) g.lineTo(px, py); else g.moveTo(px, py);
          started = true; prev = [st.x, st.y];
        }
        g.stroke(); g.globalAlpha = 1;
      });
    }

    // heroes
    const HR = Math.max(11, 380 * k);
    d.heroes.forEach((h) => {
      const st = heroAt(d, h.slot, t);
      const [px, py] = P(st.x, st.y);
      const me = h.slot === d.meta.focus_slot;
      g.globalAlpha = st.alive ? 1 : 0.35;
      const icon = img(heroIcon(h.name));
      g.save(); g.beginPath(); g.arc(px, py, HR, 0, 7); g.closePath();
      g.fillStyle = TEAM_COLOR[h.team]; g.fill();
      if (icon.complete && icon.naturalWidth) { g.clip(); g.drawImage(icon, px - HR, py - HR, 2 * HR, 2 * HR); }
      g.restore();
      g.globalAlpha = st.alive ? 1 : 0.35;
      g.lineWidth = me ? 3.5 : 2.5; g.strokeStyle = me ? "#f2cc60" : TEAM_COLOR[h.team];
      g.beginPath(); g.arc(px, py, HR, 0, 7); g.stroke();
      if (st.alive && st.maxHp > 0) {
        g.fillStyle = "#000"; g.fillRect(px - HR, py + HR + 2, 2 * HR, 4);
        g.fillStyle = "#3fb950"; g.fillRect(px - HR, py + HR + 2, (2 * HR * st.hp) / st.maxHp, 4);
      }
      if (layersRef.current.labels) {
        g.font = `bold ${Math.round(Math.max(11, HR * 0.9))}px system-ui`; g.textAlign = "center"; g.textBaseline = "alphabetic";
        const lbl = heroShort(h.name) + (st.alive ? "" : " ✝");
        g.lineWidth = 3; g.strokeStyle = "#000"; g.strokeText(lbl, px, py - HR - 4); g.fillStyle = "#fff"; g.fillText(lbl, px, py - HR - 4);
      }
      g.globalAlpha = 1;
    });

    // chart cursor
    const cc = chartCv.current;
    if (cc) drawChart(cc, d, derived.nwAdv, derived.xpAdv, derived.kills, t);
  }, [d, derived]);

  // animation loop
  useEffect(() => {
    if (!d) return;
    let raf = 0, last = performance.now(), lastUi = 0;
    const loop = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      if (playRef.current) {
        const end = d.frames.t.at(-1)!;
        tRef.current = Math.min(end, tRef.current + dt * speedRef.current);
        if (tRef.current >= end) { playRef.current = false; setPlaying(false); }
        if (now - lastUi > 120) { lastUi = now; setTick(tRef.current); }
      }
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [d, draw]);

  // canvas sizing
  useEffect(() => {
    const fit = () => {
      const cv = mapCv.current, cc = chartCv.current;
      if (!cv) return;
      const S = Math.max(320, Math.min(900, window.innerHeight - 230, window.innerWidth - (window.innerWidth > 1100 ? 420 : 24)));
      cv.width = cv.height = S; cv.style.width = cv.style.height = S + "px";
      if (cc) { cc.width = S; cc.height = 110; cc.style.width = S + "px"; }
    };
    fit(); window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [d]);

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
      if (e.code === "Space") { e.preventDefault(); setPlaying((p) => !p); }
      if (e.code === "ArrowRight") seek(tRef.current + (e.shiftKey ? 30 : 5));
      if (e.code === "ArrowLeft") seek(tRef.current - (e.shiftKey ? 30 : 5));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seek]);

  // zoom / pan on the map
  const drag = useRef<{ x: number; y: number } | null>(null);
  const onWheel = (e: React.WheelEvent) => {
    const v = viewRef.current;
    v.zoom = Math.max(1, Math.min(6, v.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    if (v.zoom === 1) { v.cx = 0; v.cy = 0; }
  };
  const onDown = (e: React.MouseEvent) => { drag.current = { x: e.clientX, y: e.clientY }; };
  const onMove = (e: React.MouseEvent) => {
    if (!drag.current || !derived || !mapCv.current) return;
    const v = viewRef.current, span = derived.vb.size / v.zoom, k = span / mapCv.current.width;
    v.cx -= (e.clientX - drag.current.x) * k; v.cy += (e.clientY - drag.current.y) * k;
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = () => { drag.current = null; };

  // auto-scroll feed
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    const past = el.querySelectorAll("[data-past='1']");
    const lastEl = past[past.length - 1] as HTMLElement | undefined;
    if (lastEl) el.scrollTop = lastEl.offsetTop - el.offsetTop - el.clientHeight + lastEl.clientHeight + 8;
  }, [tick]);

  if (err) return <div className="panel">Failed to load match: {err}</div>;
  if (!d || !derived) return <div className="panel">Loading match {summary.match_id}… ({(summary.bytes / 1e6).toFixed(1)} MB)</div>;

  const t = tick;
  const t0 = d.frames.t[0], t1 = d.frames.t.at(-1)!;
  const fi = idxAt(d.frames.t, t);
  const nw = derived.nwAdv[fi], xa = derived.xpAdv[fi];

  return (
    <div className="viewer">
      <div className="stage">
        <canvas ref={mapCv} className="map" onWheel={onWheel} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
          onDoubleClick={() => { viewRef.current = { zoom: 1, cx: 0, cy: 0 }; }} />
        <div className="controls">
          <button onClick={() => setPlaying((p) => !p)}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {[1, 2, 4, 8, 16, 32, 64].map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
          <input type="range" min={t0} max={t1} step={0.5} value={t} onChange={(e) => seek(Number(e.target.value))} className="scrub" />
          <span className="clock">{fmtClock(t)} / {fmtClock(d.meta.game_end_t)}</span>
          <button onClick={() => {
            const u = new URL(window.location.href); u.searchParams.set("t", String(Math.round(tRef.current)));
            navigator.clipboard?.writeText(u.toString()); setCopied(true); setTimeout(() => setCopied(false), 1500);
          }}>{copied ? "Copied" : "Share link"}</button>
        </div>
        <canvas ref={chartCv} className="chart" onMouseDown={(e) => {
          const r = (e.target as HTMLCanvasElement).getBoundingClientRect();
          seek(t0 + ((e.clientX - r.left) / r.width) * (t1 - t0));
        }} />
        <div className="legend">
          <span style={{ color: "#f2cc60" }}>━ Net worth adv. {nw >= 0 ? "Radiant +" : "Dire +"}{Math.abs(nw).toLocaleString()}</span>
          <span style={{ color: "#58a6ff" }}>━ XP adv. {xa >= 0 ? "Radiant +" : "Dire +"}{Math.abs(xa).toLocaleString()}</span>
          <span className="mut">wheel = zoom, drag = pan, double-click = reset, ←/→ = ±5 s</span>
        </div>
        {derived.map.staleNotes.length > 0 && (
          <div className="note">
            <b>Map note (patch {d.meta.patch || "?"}):</b> {derived.map.staleNotes.join(" ")}
          </div>
        )}
      </div>

      <aside className="side">
        <div className="layers">
          {(Object.keys(LAYER_LABELS) as LayerKey[]).map((k) => (
            <label key={k}><input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} /> {LAYER_LABELS[k]}</label>
          ))}
        </div>
        {[2, 3].map((team) => (
          <div key={team} className="team">
            <h3 style={{ color: TEAM_COLOR[team] }}>{team === 2 ? "Radiant" : "Dire"}{d.meta.radiant_win != null && ((team === 2) === d.meta.radiant_win) ? " · won" : ""}</h3>
            {d.heroes.filter((h) => h.team === team).map((h) => {
              const st = heroAt(d, h.slot, t);
              const inv = inventoryAt(d, h.slot, t);
              const me = h.slot === d.meta.focus_slot;
              return (
                <div key={h.slot} className={`hero ${st.alive ? "" : "dead"} ${me ? "me" : ""}`}>
                  <img src={heroIcon(h.name)} alt="" width={22} height={22} />
                  <div className="hmain">
                    <div className="hrow"><b>{heroShort(h.name)}</b>{me && <span className="tag">focus</span>}<span className="mut">L{st.level}</span>
                      <span className="nw">{(st.netWorth / 1000).toFixed(1)}k</span><span className="mut">{st.lh}/{st.dn}</span></div>
                    <div className="bars">
                      <div className="bar"><i style={{ width: `${(100 * st.hp) / (st.maxHp || 1)}%`, background: "#3fb950" }} /></div>
                      <div className="bar"><i style={{ width: `${(100 * st.mana) / (st.maxMana || 1)}%`, background: "#58a6ff" }} /></div>
                    </div>
                    <div className="items">
                      {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="it" title={inv[i] || ""}>{inv[i] ? <img src={itemIcon(inv[i])} alt={inv[i]} /> : null}</span>)}
                      <span className="it neutral" title={inv[10] || ""}>{inv[10] ? <img src={itemIcon(inv[10])} alt={inv[10]} /> : null}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        <h3>Kills & objectives</h3>
        <div className="feed" ref={feedRef}>
          {derived.feed.map((e, i) => {
            const past = e.t <= t;
            const fb = e === derived.kills[0];
            const col = e.type === "kill" ? TEAM_COLOR[d.heroes[e.target]?.team === 2 ? 3 : 2] : e.team ? TEAM_COLOR[e.team] : "#d2a8ff";
            return (
              <div key={i} data-past={past ? "1" : "0"} className={`ev ${past ? "" : "future"}`} onClick={() => seek(e.t - 5)} title="Jump 5 s before">
                <span className="mut">{fmtClock(e.t)}</span> <span style={{ color: col }}>●</span> {fb && <b>First blood: </b>}{describe(e, d)}
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

function drawChart(cv: HTMLCanvasElement, d: MatchData, nw: number[], xp: number[], kills: GameEvent[], t: number) {
  const g = cv.getContext("2d")!;
  const W = cv.width, H = cv.height, T = d.frames.t, t0 = T[0], t1 = T.at(-1)!;
  const X = (tt: number) => ((tt - t0) / (t1 - t0)) * W;
  const max = Math.max(1000, ...nw.map(Math.abs), ...xp.map(Math.abs));
  const Y = (v: number) => H / 2 - (v / max) * (H / 2 - 10);
  g.fillStyle = "#0d1117"; g.fillRect(0, 0, W, H);
  g.strokeStyle = "#30363d"; g.lineWidth = 1; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
  for (let m = 0; m <= t1; m += 600) { g.fillStyle = "#484f58"; g.fillRect(X(m), 0, 1, H); g.font = "10px system-ui"; g.fillText(`${m / 60}m`, X(m) + 3, H - 3); }
  // NW area
  const step = Math.max(1, Math.floor(T.length / W));
  for (const [arr, col, fill] of [[nw, "#f2cc60", true], [xp, "#58a6ff", false]] as const) {
    g.beginPath(); g.moveTo(X(T[0]), Y(arr[0]));
    for (let i = 0; i < T.length; i += step) g.lineTo(X(T[i]), Y(arr[i]));
    if (fill) {
      g.lineTo(X(t1), H / 2); g.lineTo(X(t0), H / 2); g.closePath();
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, "rgba(62,196,109,.35)"); gr.addColorStop(0.5, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(224,80,60,.35)");
      g.fillStyle = gr; g.fill();
      g.beginPath(); g.moveTo(X(T[0]), Y(arr[0])); for (let i = 0; i < T.length; i += step) g.lineTo(X(T[i]), Y(arr[i]));
    }
    g.strokeStyle = col; g.lineWidth = 1.5; g.stroke();
  }
  for (const k of kills) { g.fillStyle = TEAM_COLOR[d.heroes[k.target]?.team === 2 ? 3 : 2] || "#fff"; g.fillRect(X(k.t), 0, 2, 6); }
  g.fillStyle = "#3ec46d"; g.font = "10px system-ui"; g.fillText("Radiant ▲", 4, 12); g.fillStyle = "#e0503c"; g.fillText("Dire ▼", 4, H - 14);
  g.fillStyle = "#fff"; g.fillRect(X(t) - 1, 0, 2, H);
}
