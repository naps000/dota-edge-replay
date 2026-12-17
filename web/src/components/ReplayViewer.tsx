"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EXT, EXT_SEARCH, liquipedia, opendota } from "@/lib/sources";
import { CreepKind, type Creeps, type GameEvent, type MatchData, type MatchSummary } from "@/lib/types";
import { loadCreeps, loadMatch } from "@/lib/load";
import { mapForPatch } from "@/lib/maps";
import { advantage, countUpTo, heroAt, idxAt, inventoryAt, kdaTimes, viewBounds } from "@/lib/timeline";
import { TEAM_COLOR, fmtClock, heroIcon, heroShort, itemIcon, unitShort } from "@/lib/dota";
import { findFights, findSmokes, heroTimeline, isNight, keyMoments, type Fight, type Moment, type Smoke } from "@/lib/study";
import { explainMoments } from "@/lib/explain";
import Link from "next/link";
import MatchStats from "@/components/MatchStats";
import dynamic from "next/dynamic";
import { type Vision as VisionGrid, type World, type TreeLog, computeVision, invisibleAt, loadWorld, newVision, revealed, seenAt, treeLog, treesDown } from "@/lib/world";

// The 3D view and three.js are fetched only when someone switches to 3D.
const View3D = dynamic(() => import("@/components/View3D"), { ssr: false, loading: () => <div className="view3d loading"><span className="spin" /> Loading the 3D view…</div> });

// A timed guide note for one of the ten heroes: [usual time, kind, one line].
export type Insight = [number, string, string];
type Vision = "off" | "radiant" | "dire";

type LayerKey = "backdrop" | "objectives" | "camps" | "creeps" | "wards" | "smokes" | "trails" | "labels";
const LAYERS: [LayerKey, string][] = [
  ["backdrop", "Terrain"], ["objectives", "Gates, Roshan, Tormentor, shrines"], ["camps", "Neutral camps"], ["creeps", "Creeps"], ["wards", "Wards and their range"], ["smokes", "Smoke of Deceit"],
  ["trails", "Trails"], ["labels", "Hero names"],
];
const WARD = { obs: 1600, sentry: 1050 };   // game data: observer vision radius, sentry true-sight radius
const SMOKE_COLOR = "#c58bff";
const FEED_TYPES = new Set(["kill", "building_kill", "roshan_kill", "aegis_pickup", "aegis_stolen", "aegis_denied", "tormentor_kill"]);
const SPEEDS = [1, 2, 4, 8, 16];
const CHART_H = 84;
const MAX_ZOOM = 6;
const CREEP_COLOR = ["rgba(120,230,150,.9)", "rgba(255,130,110,.9)", "rgba(240,200,80,.85)"];

// Canvas text uses the page font (next/font gives it a generated family name, so read it from the body).
let FONT = "system-ui, sans-serif";

const imgCache = new Map<string, HTMLImageElement>();
function img(src: string, onLoad?: () => void): HTMLImageElement {
  let im = imgCache.get(src);
  if (!im) {
    im = new Image();
    if (onLoad) im.onload = onLoad;
    im.src = src;
    imgCache.set(src, im);
  }
  return im;
}

// Small outlined caption under a map object.
function mapLabel(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  g.font = `600 10px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.85)"; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y);
}

function buildingLabel(n: string): string {
  return n.replace(/^(npc_)?dota_/, "").replace("goodguys", "Radiant").replace("badguys", "Dire").replace("good_", "Radiant ").replace("bad_", "Dire ").replace(/_/g, " ");
}

// first index whose time is at or after t (events in time order)
function lowerBound(list: { t: number }[], t: number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].t < t) lo = mid + 1; else hi = mid; }
  return lo;
}

function describe(e: GameEvent, d: MatchData): string {
  const hn = (s: number) => (s >= 0 ? heroShort(d.heroes[s].name) : "");
  switch (e.type) {
    case "kill": {
      const k = e.hero >= 0 ? hn(e.hero) : unitShort(e.name || "?");
      return `${k} killed ${hn(e.target)}${e.extra?.includes("reincarnated") ? " (reincarnated)" : ""}`;
    }
    case "building_kill": return `${buildingLabel(e.name || "")} destroyed${e.hero >= 0 ? " by " + hn(e.hero) : ""}`;
    case "roshan_kill": return `Roshan killed${e.hero >= 0 ? " by " + hn(e.hero) : ""}`;
    case "aegis_pickup": return `${hn(e.hero)} picked up the Aegis`;
    case "aegis_stolen": return `${hn(e.hero)} stole the Aegis`;
    case "aegis_denied": return `${hn(e.hero)} denied the Aegis`;
    case "smoke": return e.extra || "Smoke of Deceit";
    case "tormentor_kill": return `Tormentor killed${e.hero >= 0 ? " by " + hn(e.hero) : ""}`;
    default: return e.type;
  }
}

export default function ReplayViewer({ summary, insights = [], heroIds = {}, roles = "", typical = {}, source }: { summary: MatchSummary; insights?: Insight[]; heroIds?: Record<string, string>; roles?: string; typical?: Record<string, number>;
  source?: { load: () => Promise<MatchData>; creeps?: () => Promise<Creeps | null> } }) {   // source: a match built in the page (the simulated league) instead of a published replay
  const [sel, setSel] = useState<number | null>(null);   // selected hero slot: timeline, follow camera
  const [follow, setFollow] = useState(false);
  const [vision, setVision] = useState<Vision>("off");
  const selRef = useRef<number | null>(null), followRef = useRef(false), visionRef = useRef<Vision>("off");
  const abilCv = useRef<HTMLCanvasElement>(null);
  const fogCv = useRef<HTMLCanvasElement | null>(null);
  const [d, setD] = useState<MatchData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0); // throttled copy of tRef for the React panels
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(8);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ backdrop: true, objectives: true, camps: true, creeps: true, wards: true, smokes: true, trails: true, labels: false });
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<"2d" | "3d">("2d");
  // ground levels and trees of the map: sharper vision in 2D, and the terrain of the 3D view
  const [world, setWorld] = useState<World | null>(null);
  const worldRef = useRef<{ world: World; vis: VisionGrid; log: TreeLog | null; down: Uint8Array; at: number; team: number; img: HTMLCanvasElement | null } | null>(null);
  const tRef = useRef(0);
  const speedRef = useRef(speed), speed2d = useRef(speed);   // 3D is watched at game speed; the map goes back to the speed it had
  const layersRef = useRef(layers);
  const viewRef = useRef({ zoom: 1, cx: 0, cy: 0 }); // zoom, and pan offset in world units
  const sizeRef = useRef({ s: 0, dpr: 1 });
  const stageRef = useRef<HTMLDivElement>(null);
  const mapCv = useRef<HTMLCanvasElement>(null);
  const chartCv = useRef<HTMLCanvasElement>(null);
  const chartBase = useRef<HTMLCanvasElement | null>(null); // static chart layer, redrawn only on resize
  const feedRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);
  const drawRef = useRef<() => void>(() => {});

  // Draw at most once per animation frame, and only when something changed.
  const redraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; drawRef.current(); });
  }, []);

  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { layersRef.current = layers; redraw(); }, [layers, redraw]);

  useEffect(() => {
    let live = true;
    (source ? source.load() : loadMatch(summary)).then((m) => {
      if (!live) return;
      const q = Number(new URLSearchParams(window.location.search).get("t"));
      tRef.current = Math.max(m.frames.t[0], Math.min(Number.isFinite(q) ? q : 0, m.frames.t.at(-1)!));
      setTick(tRef.current);
      setD(m);
      if (new URLSearchParams(window.location.search).get("view") === "3d") { speed2d.current = speed; setSpeed(1); setMode("3d"); }
      // Creeps arrive second (separate, larger file) and are swapped in when ready.
      (source ? (source.creeps ?? (() => Promise.resolve(null)))() : loadCreeps(summary)).then((c) => { if (live && c) setD((cur) => (cur ? { ...cur, creeps: c } : cur)); })
        .catch((e) => console.warn("creep layer failed to load", e));
    }).catch((e) => { if (live) setErr(String(e.message || e)); });
    return () => { live = false; };
  }, [summary, source]);   // eslint-disable-line react-hooks/exhaustive-deps

  const derived = useMemo(() => {
    if (!d) return null;
    const map = mapForPatch(d.meta.patch);
    d.heroes.forEach((h) => img(heroIcon(h.name), redraw));
    const smokes = findSmokes(d);
    const casts = d.events.filter((e) => e.type === "ability" && e.hero >= 0);
    // smokes join the feed as their own lines: who went, and how long it held
    const smokeFeed: GameEvent[] = smokes.map((m) => ({ t: m.t, type: "smoke", hero: m.user, target: -1, team: m.team,
      extra: `${m.team === 2 ? "Radiant" : "Dire"} smoke: ${m.heroes.map((h) => heroShort(d.heroes[h.slot].name)).join(", ")} (held about ${Math.round(m.end - m.t)}s)` }));
    return {
      smokes, casts,
      vb: viewBounds(d), map,
      nwAdv: advantage(d, "net_worth"), xpAdv: advantage(d, "xp"),
      feed: [...d.events.filter((e) => FEED_TYPES.has(e.type)), ...smokeFeed].sort((a, b) => a.t - b.t),
      kills: d.events.filter((e) => e.type === "kill" && !e.extra?.includes("reincarnated")),
      kda: kdaTimes(d),
      moments: [...keyMoments(d), ...smokes.map((m): Moment => ({ t: m.t, kind: "smoke", team: m.team, label: `${m.team === 2 ? "Radiant" : "Dire"} smoke` }))],
      // kill times per team (index 0 Radiant, 1 Dire) for the live score
      score: [2, 3].map((tm) => d.events.filter((e) => e.type === "kill" && !e.extra?.includes("reincarnated") && d.heroes[e.target]?.team !== tm).map((e) => e.t)),
      backdropImg: map.backdrop ? img(map.backdrop.src, redraw) : null,
    };
  }, [d, redraw]);
  useEffect(() => {
    let live = true; worldRef.current = null; setWorld(null);
    if (d) loadWorld(d.meta.patch).then((w) => { if (!live || !w) return; worldRef.current = { world: w, vis: newVision(w), log: treeLog(d, w), down: new Uint8Array(w.trees.length / 2), at: -1e9, team: 0, img: null }; setWorld(w); redraw(); });
    return () => { live = false; };
    // the map data depends on the match's patch only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.meta.match_id, d?.meta.patch]);
  const timelineRef = useRef<ReturnType<typeof heroTimeline> | null>(null);
  const fightsRef = useRef<Fight[]>([]);
  const fights = useMemo(() => { const f = d && derived ? findFights(d, derived.kills, derived.nwAdv) : []; fightsRef.current = f; return f; }, [d, derived]);
  const timeline = useMemo(() => (d && sel != null ? heroTimeline(d, sel) : null), [d, sel]);
  // "why did they do that?": the mechanic, the reasons read from the game state, and what came of it
  const whys = useMemo(() => (d && derived ? explainMoments(d, derived.smokes, fights, derived.kills, derived.nwAdv, typical, roles) : []), [d, derived, fights, typical, roles]);
  useEffect(() => { timelineRef.current = timeline; redraw(); }, [timeline, redraw]);
  useEffect(() => { selRef.current = sel; followRef.current = follow && sel != null; visionRef.current = vision; redraw(); }, [sel, follow, vision, redraw]);

  const seek = useCallback((t: number) => {
    if (!d) return;
    tRef.current = Math.max(d.frames.t[0], Math.min(t, d.frames.t.at(-1)!));
    setTick(tRef.current);
    redraw();
  }, [d, redraw]);

  // Keep ?t= in the URL while paused, for sharing. Debounced: browsers rate-limit replaceState.
  useEffect(() => {
    if (!d || playing) return;
    const id = setTimeout(() => {
      const u = new URL(window.location.href);
      u.searchParams.set("t", String(Math.round(tick)));
      window.history.replaceState(null, "", u.toString());
    }, 400);
    return () => clearTimeout(id);
  }, [tick, playing, d]);

  // Keep the view inside the map.
  const clampView = useCallback(() => {
    const v = viewRef.current, lim = derived ? (derived.vb.size * (1 - 1 / v.zoom)) / 2 : 0;
    v.cx = Math.max(-lim, Math.min(lim, v.cx));
    v.cy = Math.max(-lim, Math.min(lim, v.cy));
  }, [derived]);

  // ---------- drawing ----------
  drawRef.current = () => {
    const cv = mapCv.current;
    const { s: S, dpr } = sizeRef.current;
    if (!cv || !d || !derived || !S) return;
    const g = cv.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const L = layersRef.current, t = tRef.current, { vb, map } = derived, v = viewRef.current;
    if (followRef.current && selRef.current != null) {   // camera locked on the selected hero
      const st = heroAt(d, selRef.current, t);
      v.zoom = Math.max(v.zoom, 2.5);
      const lim = (vb.size * (1 - 1 / v.zoom)) / 2;
      v.cx = Math.max(-lim, Math.min(lim, st.x - (vb.x0 + vb.size / 2)));
      v.cy = Math.max(-lim, Math.min(lim, st.y - (vb.y0 + vb.size / 2)));
    }
    const span = vb.size / v.zoom;
    const wx0 = vb.x0 + vb.size / 2 + v.cx - span / 2, wy0 = vb.y0 + vb.size / 2 + v.cy - span / 2;
    const k = S / span; // px per world unit
    const P = (x: number, y: number): [number, number] => [(x - wx0) * k, S - (y - wy0) * k];
    g.fillStyle = "#0e1512"; g.fillRect(0, 0, S, S);

    if (L.backdrop && map.backdrop && derived.backdropImg?.complete && derived.backdropImg.naturalWidth) {
      const b = map.backdrop, [px, py] = P(b.x0, b.y0 + b.h);
      g.globalAlpha = 0.8; g.drawImage(derived.backdropImg, px, py, b.w * k, b.h * k); g.globalAlpha = 1;
    } else {
      // schematic fallback: lanes through the replay's tower coordinates
      const B = Object.fromEntries(d.static.filter((s) => s.kind === "tower").map((s) => [s.name, s]));
      for (const l of ["top", "mid", "bot"]) {
        const pts = [3, 2, 1].map((i) => `dota_goodguys_tower${i}_${l}`).concat([1, 2, 3].map((i) => `dota_badguys_tower${i}_${l}`)).map((n) => B[n]).filter(Boolean);
        if (pts.length < 2) continue;
        g.strokeStyle = "rgba(200,180,130,.25)"; g.lineWidth = 260 * k; g.lineCap = "round"; g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(...P(p.x, p.y)) : g.moveTo(...P(p.x, p.y)))); g.stroke();
      }
    }

    const mk = (S / vb.size) * Math.sqrt(v.zoom); // markers grow slower than the map when zooming in
    const R = Math.max(8, 300 * mk);
    g.textAlign = "center"; g.textBaseline = "middle";
    // buildings and map objectives, straight from the replay
    for (const s of d.static) {
      const [px, py] = P(s.x, s.y);
      if (s.kind === "tower" || s.kind === "barracks" || s.kind === "ancient") {
        const alive = s.death_t == null || t < s.death_t;
        const r = s.kind === "ancient" ? R : s.kind === "tower" ? R * 0.55 : R * 0.4;
        g.fillStyle = alive ? TEAM_COLOR[s.team] || "#aaa" : "rgba(90,90,90,.6)"; g.strokeStyle = "#000"; g.lineWidth = 1.5;
        g.beginPath();
        if (s.kind === "barracks") g.rect(px - r, py - r, 2 * r, 2 * r); else g.arc(px, py, r, 0, 7);
        g.fill(); g.stroke();
      } else if (!L.objectives) {
        continue;
      } else if (s.kind === "twin_gate") {
        // Twin Gate: a purple arch (two posts and a curved top). Since 7.42 they sit on the map rims.
        const w = R * 0.75, h = R * 0.95;
        g.lineCap = "round"; g.lineJoin = "round";
        for (const [lw, col] of [[5.5, "rgba(0,0,0,.85)"], [2.8, "#c4a2ff"]] as const) {
          g.lineWidth = lw; g.strokeStyle = col; g.beginPath();
          g.moveTo(px - w, py + h); g.lineTo(px - w, py - h * 0.2); g.quadraticCurveTo(px, py - h * 1.5, px + w, py - h * 0.2); g.lineTo(px + w, py + h); g.stroke();
        }
        g.fillStyle = "rgba(196,162,255,.35)"; g.beginPath(); g.ellipse(px, py + h * 0.25, w * 0.55, h * 0.7, 0, 0, 7); g.fill();
        mapLabel(g, "Gate", px, py + h + 9, "#c4a2ff");
      } else if (s.kind === "outpost") {
        g.fillStyle = "#f2cc60"; g.strokeStyle = "#000"; g.lineWidth = 1.5; const r = R * 0.5;
        g.beginPath(); g.moveTo(px, py - r); g.lineTo(px + r, py); g.lineTo(px, py + r); g.lineTo(px - r, py); g.closePath(); g.fill(); g.stroke();
      } else if (s.kind === "lotus_pool") {
        g.fillStyle = "#ff9bd2"; g.strokeStyle = "#000"; g.lineWidth = 1.5; g.beginPath(); g.arc(px, py, R * 0.4, 0, 7); g.fill(); g.stroke();
        g.fillStyle = "#fff"; g.beginPath(); g.arc(px, py, R * 0.14, 0, 7); g.fill();
      } else if (s.kind === "wisdom_shrine") {
        // four-point star
        const r = R * 0.55; g.fillStyle = "#7fd6ff"; g.strokeStyle = "#000"; g.lineWidth = 1.5; g.beginPath();
        for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, rr = i % 2 ? r * 0.38 : r; g.lineTo(px + Math.sin(a) * rr, py - Math.cos(a) * rr); }
        g.closePath(); g.fill(); g.stroke();
      } else if (s.kind === "watcher") {
        g.fillStyle = "rgba(230,237,243,.85)"; g.strokeStyle = "#000"; g.lineWidth = 1; g.beginPath(); g.arc(px, py, Math.max(2, R * 0.16), 0, 7); g.fill(); g.stroke();
      } else if (s.kind === "marker" && /roshan_location|miniboss_location/.test(s.name)) {
        // Roshan pits and Tormentor spots: a dashed ring that stays on the map; the unit itself is drawn over it while it is alive
        const rosh = s.name.startsWith("roshan"), col = rosh ? "#ff7b72" : "#d2a8ff", r = R * 0.85;
        g.setLineDash([4, 3]); g.lineWidth = 2; g.strokeStyle = col; g.beginPath(); g.arc(px, py, r, 0, 7); g.stroke(); g.setLineDash([]);
        g.fillStyle = "rgba(0,0,0,.35)"; g.fill();
        mapLabel(g, rosh ? "Roshan" : "Tormentor", px, py + r + 9, col);
      } else if (L.camps && s.kind === "neutral_camp") {
        // neutral camp: small hollow gold square (wards are the filled triangles)
        const r = Math.max(3.5, R * 0.3); g.fillStyle = "rgba(255,215,0,.18)"; g.strokeStyle = "rgba(255,215,0,.95)"; g.lineWidth = 1.5;
        g.beginPath(); g.rect(px - r, py - r, 2 * r, 2 * r); g.fill(); g.stroke();
      }
    }

    // creeps: 2 s samples, interpolated along each creep's own track
    const C = d.creeps;
    if (C.t.length) {
      const si = idxAt(C.t, t), u = si + 1 < C.t.length ? Math.max(0, Math.min(1, (t - C.t[si]) / (C.t[si + 1] - C.t[si] || 1))) : 0;
      for (const id of C.bySample[si]) {
        const kind = C.kind[id];
        if (kind <= CreepKind.Neutral && !L.creeps) continue;
        const o = C.off[id] + si - C.start[id];
        let x = C.x[o], y = C.y[o];
        if (si + 1 < C.start[id] + C.len[id]) { x += (C.x[o + 1] - x) * u; y += (C.y[o + 1] - y) * u; }
        const [px, py] = P(x, y);
        if (kind === CreepKind.Courier) {   // a courier: a small diamond in its team's colour
          const k = R * 0.42; g.fillStyle = TEAM_COLOR[C.team[id]] || "#999"; g.strokeStyle = "#000"; g.lineWidth = 1.5;
          g.beginPath(); g.moveTo(px, py - k); g.lineTo(px + k, py); g.lineTo(px, py + k); g.lineTo(px - k, py); g.closePath(); g.fill(); g.stroke(); continue;
        }
        if (kind >= CreepKind.Roshan) {
          const rosh = kind === CreepKind.Roshan, big = R * 0.8;
          g.fillStyle = rosh ? "#ff7b72" : "#d2a8ff"; g.strokeStyle = "#000"; g.lineWidth = 2;
          g.beginPath(); g.arc(px, py, big, 0, 7); g.fill(); g.stroke();
          g.fillStyle = "#000"; g.font = `bold ${Math.round(big * 1.2)}px ${FONT}`; g.fillText(rosh ? "R" : "T", px, py + 1);
        } else {
          g.fillStyle = CREEP_COLOR[kind];
          g.beginPath(); g.arc(px, py, Math.max(1.5, R * (C.big[id] ? 0.3 : 0.2)), 0, 7); g.fill();
        }
      }
    }

    if (L.wards) {
      for (const w of d.wards) {
        if (t < w.t0 || (w.t1 != null && t >= w.t1)) continue;
        const [px, py] = P(w.x, w.y);
        // true to scale: an observer sees 1,600 around it; a sentry reveals invisible units and wards within 1,050 (no vision of its own)
        const team = TEAM_COLOR[w.team] || "#aaa";
        if (w.type === "obs") {
          g.fillStyle = "rgba(242,204,96,.07)"; g.beginPath(); g.arc(px, py, WARD.obs * k, 0, 7); g.fill();
          g.save(); g.globalAlpha = 0.45; g.strokeStyle = team; g.lineWidth = 1; g.stroke(); g.restore();
        } else {
          g.save(); g.fillStyle = "rgba(88,166,255,.06)"; g.strokeStyle = "#58a6ff"; g.globalAlpha = 0.8; g.lineWidth = 1; g.setLineDash([4, 4]);
          g.beginPath(); g.arc(px, py, WARD.sentry * k, 0, 7); g.fill(); g.stroke(); g.restore();
        }
        g.fillStyle = w.type === "obs" ? "#f2cc60" : "#58a6ff"; g.strokeStyle = TEAM_COLOR[w.team] || "#000"; g.lineWidth = 2;
        g.beginPath(); g.moveTo(px, py - R * 0.5); g.lineTo(px + R * 0.4, py + R * 0.3); g.lineTo(px - R * 0.4, py + R * 0.3); g.closePath(); g.fill(); g.stroke();
      }
    }

    // kill markers, fading over 20 s
    for (const e of derived.kills) {
      const age = t - e.t;
      if (age < 0 || age > 20 || e.x == null || e.y == null) continue;
      const [px, py] = P(e.x, e.y), r = R * 0.6;
      g.globalAlpha = 1 - age / 20; g.strokeStyle = TEAM_COLOR[d.heroes[e.target]?.team] || "#fff"; g.lineWidth = 3;
      g.beginPath(); g.moveTo(px - r, py - r); g.lineTo(px + r, py + r); g.moveTo(px + r, py - r); g.lineTo(px - r, py + r); g.stroke();
      g.globalAlpha = 1;
    }

    // 15 s trails
    if (L.trails) {
      for (const h of d.heroes) {
        g.strokeStyle = TEAM_COLOR[h.team]; g.globalAlpha = 0.45; g.lineWidth = 2; g.beginPath();
        let started = false, px0 = 0, py0 = 0;
        for (let s = Math.max(d.frames.t[0], t - 15); s <= t; s += 1) {
          const st = heroAt(d, h.slot, s);
          if (!st.alive) { started = false; continue; }
          if (started && Math.hypot(st.x - px0, st.y - py0) > 1500) started = false;
          const [px, py] = P(st.x, st.y);
          if (started) g.lineTo(px, py); else g.moveTo(px, py);
          started = true; px0 = st.x; py0 = st.y;
        }
        g.stroke(); g.globalAlpha = 1;
      }
    }

    // trees that are cut right now: a bare patch over the painted tree (replays parsed since trees were recorded)
    const W3 = worldRef.current;
    if (W3 && W3.log) {
      treesDown(W3.log, W3.world, t, W3.down);
      g.fillStyle = "rgba(92,74,48,.9)";
      for (let i = 0; i < W3.down.length; i++) if (W3.down[i]) { const [px, py] = P(W3.world.trees[i * 2], W3.world.trees[i * 2 + 1]); g.beginPath(); g.arc(px, py, Math.max(1.5, 52 * k), 0, 7); g.fill(); }
    }

    // vision: darken what the chosen team cannot see. With the map's ground levels and trees it is a real line of sight
    // (high ground and standing trees block it); without them it falls back to plain circles.
    let visNow: VisionGrid | null = null, visTeam = 0;
    if (visionRef.current !== "off") {
      const team = visionRef.current === "radiant" ? 2 : 3, night = isNight(t);
      visTeam = team;
      const fog = fogCv.current || (fogCv.current = document.createElement("canvas"));
      if (fog.width !== cv.width) { fog.width = cv.width; fog.height = cv.height; }
      const f = fog.getContext("2d")!;
      f.setTransform(dpr, 0, 0, dpr, 0, 0); f.globalCompositeOperation = "source-over"; f.clearRect(0, 0, S, S);
      if (W3) {
        if (Math.abs(W3.at - t) > 0.25 || W3.team !== team) {
          W3.at = t; W3.team = team; computeVision(W3.vis, d, W3.world, W3.log ? W3.down : null, team, t);
          const im = W3.img || (W3.img = document.createElement("canvas")); im.width = W3.vis.w; im.height = W3.vis.h;
          const ic = im.getContext("2d")!, px = ic.createImageData(W3.vis.w, W3.vis.h);
          for (let j = 0; j < W3.vis.h; j++) for (let i = 0; i < W3.vis.w; i++) { const o = ((W3.vis.h - 1 - j) * W3.vis.w + i) * 4; px.data[o] = 4; px.data[o + 1] = 6; px.data[o + 2] = 10; px.data[o + 3] = W3.vis.seen[j * W3.vis.w + i] ? 0 : 165; }
          ic.putImageData(px, 0, 0);
        }
        visNow = W3.vis;
        const [ax, ay] = P(W3.vis.minX, W3.vis.minY + W3.vis.h * 128), [bx, by] = P(W3.vis.minX + W3.vis.w * 128, W3.vis.minY);
        f.imageSmoothingEnabled = true; f.drawImage(W3.img!, ax, ay, bx - ax, by - ay);
      } else {
        f.fillStyle = "rgba(4,6,10,.62)"; f.fillRect(0, 0, S, S);
        f.globalCompositeOperation = "destination-out"; f.fillStyle = "#000";
        const see = (x: number, y: number, r: number) => { const [px, py] = P(x, y); f.beginPath(); f.arc(px, py, r * k, 0, 7); f.fill(); };
        for (const h of d.heroes) { if (h.team !== team) continue; const st = heroAt(d, h.slot, t); if (st.alive) see(st.x, st.y, night ? 800 : 1800); }
        for (const s of d.static) {
          if (s.team !== team || (s.death_t != null && t >= s.death_t)) continue;
          if (s.kind === "tower") see(s.x, s.y, night ? 800 : 1900); else if (s.kind === "ancient" || s.kind === "barracks" || s.kind === "fountain") see(s.x, s.y, 1200);
        }
        for (const w of d.wards) { if (w.team === team && w.type === "obs" && t >= w.t0 && (w.t1 == null || t < w.t1)) see(w.x, w.y, WARD.obs); }
        if (C.t.length) {
          const si = idxAt(C.t, t);
          for (const id of C.bySample[si]) {
            if (C.kind[id] !== (team === 2 ? CreepKind.Radiant : CreepKind.Dire)) continue;
            const o = C.off[id] + si - C.start[id]; see(C.x[o], C.y[o], 750);
          }
        }
      }
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(fog, 0, 0); g.restore();
    }

    // casts: a ring where an ability landed (the aimed point in newer replays, else the target hero or the caster)
    for (let i = lowerBound(derived.casts, t - 1.5); i < derived.casts.length && derived.casts[i].t <= t; i++) {
      const e = derived.casts[i], age = (t - e.t) / 1.5, c = heroAt(d, e.hero, e.t), tgt = e.x || e.y ? { x: e.x!, y: e.y! } : e.target >= 0 ? heroAt(d, e.target, e.t) : c;
      const [px, py] = P(tgt.x, tgt.y), [cx2, cy2] = P(c.x, c.y);
      g.save(); g.globalAlpha = 0.8 * (1 - age); g.strokeStyle = TEAM_COLOR[d.heroes[e.hero].team] || "#fff"; g.lineWidth = 2;
      g.beginPath(); g.arc(px, py, Math.max(5, (120 + 180 * age) * k), 0, 7); g.stroke();
      if (Math.hypot(px - cx2, py - cy2) > 6) { g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(cx2, cy2); g.lineTo(px, py); g.stroke(); }
      g.restore();
    }

    // Smoke of Deceit: a cloud where it was used, then a purple ring that travels with each smoked hero until it breaks
    const smoked = new Map<number, number>();   // hero slot -> seconds left
    if (L.smokes) for (const m of derived.smokes) {
      if (t < m.t || t > m.end) continue;
      for (const h of m.heroes) if (t >= h.from && t < h.to) smoked.set(h.slot, h.to - t);
      if (t - m.t < 4) {
        const [px, py] = P(m.x, m.y), grow = Math.min(1, (t - m.t) / 1.2), r = 1200 * k * grow;
        g.save(); g.globalAlpha = 0.55 * (1 - (t - m.t) / 4);
        g.fillStyle = "rgba(197,139,255,.25)"; g.strokeStyle = SMOKE_COLOR; g.lineWidth = 2; g.beginPath(); g.arc(px, py, r, 0, 7); g.fill(); g.stroke(); g.restore();
      }
    }

    // heroes (dead ones first so the living are on top)
    const HR = Math.max(10, 340 * mk), labels = L.labels || v.zoom >= 2;
    const states = d.heroes.map((h) => ({ h, st: heroAt(d, h.slot, t) })).sort((a, b) => Number(a.st.alive) - Number(b.st.alive));
    for (const { h, st } of states) {
      const [px, py] = P(st.x, st.y), me = h.slot === d.meta.focus_slot, icon = img(heroIcon(h.name));
      const how = invisibleAt(d, h.slot, t);
      const unseen = visTeam !== 0 && h.team !== visTeam && ((visNow ? !seenAt(visNow, st.x, st.y) : false) || (!!how && !revealed(d, h.slot, t, st.x, st.y, how)));
      g.globalAlpha = !st.alive ? 0.3 : unseen ? 0.32 : 1;
      g.save(); g.beginPath(); g.arc(px, py, HR, 0, 7);
      g.fillStyle = TEAM_COLOR[h.team]; g.fill();
      if (icon.complete && icon.naturalWidth) { g.clip(); g.drawImage(icon, px - HR, py - HR, 2 * HR, 2 * HR); }
      g.restore();
      g.lineWidth = me ? 3.5 : 2.5; g.strokeStyle = me ? "#f2cc60" : TEAM_COLOR[h.team];
      g.beginPath(); g.arc(px, py, HR, 0, 7); g.stroke();
      if (smoked.has(h.slot) && st.alive) {
        g.save(); g.fillStyle = "rgba(197,139,255,.22)"; g.beginPath(); g.arc(px, py, HR + 7, 0, 7); g.fill();
        g.lineWidth = 2.5; g.strokeStyle = SMOKE_COLOR; g.setLineDash([5, 4]); g.lineDashOffset = -t * 6; g.beginPath(); g.arc(px, py, HR + 7, 0, 7); g.stroke(); g.restore();
      }
      if (h.slot === selRef.current) { g.lineWidth = 2; g.strokeStyle = "#fff"; g.setLineDash([4, 3]); g.beginPath(); g.arc(px, py, HR + 5, 0, 7); g.stroke(); g.setLineDash([]); }
      if (st.alive && st.maxHp > 0) {
        g.fillStyle = "#000"; g.fillRect(px - HR, py + HR + 2, 2 * HR, 4);
        g.fillStyle = "#3fb950"; g.fillRect(px - HR, py + HR + 2, (2 * HR * st.hp) / st.maxHp, 4);
      }
      if (labels && st.alive) {
        g.font = `600 ${Math.round(Math.max(11, HR * 0.8))}px ${FONT}`; g.textBaseline = "alphabetic";
        const lbl = heroShort(h.name);
        g.lineWidth = 3; g.strokeStyle = "#000"; g.strokeText(lbl, px, py - HR - 4); g.fillStyle = "#fff"; g.fillText(lbl, px, py - HR - 4);
        g.textBaseline = "middle";
      }
      g.globalAlpha = 1;
    }

    // timeline: cached chart + cursor
    const cc = chartCv.current, base = chartBase.current;
    if (cc && base) {
      const c = cc.getContext("2d")!, T = d.frames.t, W = cc.width;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, W, cc.height);
      c.drawImage(base, 0, 0);
      c.fillStyle = "#fff"; c.fillRect(((t - T[0]) / (T.at(-1)! - T[0])) * W - dpr, 0, 2 * dpr, cc.height);
    }
    drawAbilities(abilCv.current, d, timelineRef.current, selRef.current, t, dpr);
  };

  // Size both canvases to the stage (device-pixel sharp) and rebuild the static chart layer.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !d || !derived) return;
    const fit = () => {
      const cv = mapCv.current, cc = chartCv.current;
      if (!cv || !cc) return;
      // On phones the stage has no box of its own (the map stays pinned while the rest scrolls), so measure its parent,
      // and keep the map to under half the screen so there is room to read below it.
      const phone = window.innerWidth <= 760, wide = stage.clientWidth || stage.parentElement?.clientWidth || 320;
      const S = Math.floor(Math.max(240, Math.min(wide, phone ? window.innerHeight * 0.46 : window.innerHeight - 190)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      FONT = getComputedStyle(document.body).fontFamily || FONT;
      sizeRef.current = { s: S, dpr };
      cv.width = cv.height = Math.round(S * dpr); cv.style.width = cv.style.height = S + "px";
      cc.width = Math.round(S * dpr); cc.height = Math.round(CHART_H * dpr); cc.style.width = S + "px"; cc.style.height = CHART_H + "px";
      stage.style.setProperty("--map", S + "px");
      chartBase.current = renderChart(cc.width, cc.height, dpr, d, derived.nwAdv, derived.xpAdv, derived.kills, fightsRef.current, derived.moments);
      drawRef.current();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage); if (stage.parentElement) ro.observe(stage.parentElement);
    window.addEventListener("resize", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); };
  }, [d, derived]);

  // Playback clock. Runs only while playing; everything else redraws on demand.
  useEffect(() => {
    if (!d || !playing) return;
    const end = d.frames.t.at(-1)!;
    if (tRef.current >= end) tRef.current = d.frames.t[0];
    let raf = 0, last = performance.now(), lastUi = 0;
    const loop = (now: number) => {
      tRef.current = Math.min(end, tRef.current + ((now - last) / 1000) * speedRef.current);
      last = now;
      drawRef.current();
      if (tRef.current >= end) { setTick(end); setPlaying(false); return; }
      if (now - lastUi > 200) { lastUi = now; setTick(tRef.current); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); setTick(tRef.current); };
  }, [d, playing]);

  // keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "BUTTON" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "Space") { e.preventDefault(); setPlaying((p) => !p); }
      if (e.code === "ArrowRight") seek(tRef.current + (e.shiftKey ? 30 : 5));
      if (e.code === "ArrowLeft") seek(tRef.current - (e.shiftKey ? 30 : 5));
      if (e.code === "KeyF") {   // F: next fight, Shift+F: previous
        const f = e.shiftKey ? [...fightsRef.current].reverse().find((x) => x.t0 - 8 < tRef.current - 1) : fightsRef.current.find((x) => x.t0 - 8 > tRef.current + 1);
        if (f) seek(f.t0 - 8);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seek]);

  // Zoom about a point on the canvas (CSS px from its top-left), keeping that world point fixed.
  const zoomAt = useCallback((factor: number, mx: number, my: number) => {
    if (!derived) return;
    const v = viewRef.current, S = sizeRef.current.s, size = derived.vb.size;
    const z = Math.max(1, Math.min(MAX_ZOOM, v.zoom * factor));
    const fx = mx / S - 0.5, fy = 0.5 - my / S;
    v.cx += fx * (size / v.zoom - size / z); v.cy += fy * (size / v.zoom - size / z);
    v.zoom = z;
    clampView();
    if (mapCv.current) mapCv.current.style.touchAction = z > 1 ? "none" : "pan-y";
    redraw();
  }, [derived, clampView, redraw]);

  // wheel zoom needs a non-passive listener so the page does not scroll underneath
  useEffect(() => {
    const cv = mapCv.current;
    if (!cv || !d) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [d, zoomAt]);

  // pointer pan (mouse or one finger) and two-finger pinch
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const ps = pointers.current, prev = ps.get(e.pointerId);
    if (!prev || !derived) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (ps.size === 1) {
      const v = viewRef.current, k = derived.vb.size / v.zoom / sizeRef.current.s;
      v.cx -= (cur.x - prev.x) * k; v.cy += (cur.y - prev.y) * k;
      clampView(); redraw();
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      const r = mapCv.current!.getBoundingClientRect();
      if (d0 > 0) zoomAt(d1 / d0, (cur.x + other.x) / 2 - r.left, (cur.y + other.y) / 2 - r.top);
    }
    ps.set(e.pointerId, cur);
  };
  const onPointerUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); };
  const resetView = () => { viewRef.current = { zoom: 1, cx: 0, cy: 0 }; if (mapCv.current) mapCv.current.style.touchAction = "pan-y"; redraw(); };

  // scrub by dragging on the timeline
  const scrub = (e: React.PointerEvent) => {
    if (!d || (e.type === "pointermove" && !(e.buttons & 1) && e.pointerType === "mouse")) return;
    const r = e.currentTarget.getBoundingClientRect(), T = d.frames.t;
    seek(T[0] + ((e.clientX - r.left) / r.width) * (T.at(-1)! - T[0]));
  };

  // keep the latest past event in view
  const feedIdx = derived ? countUpTo(derived.feed.map((e) => e.t), tick) - 1 : -1;
  useEffect(() => {
    const el = feedRef.current, row = el?.children[feedIdx] as HTMLElement | undefined;
    if (el && row) el.scrollTop = row.offsetTop - el.offsetTop - el.clientHeight + row.clientHeight + 6;
  }, [feedIdx]);

  if (err) return <div className="panel center">Could not load this match: {err}</div>;
  if (!d || !derived) return <div className="panel center mut"><span className="spin" />Loading replay…</div>;

  const t = tick, fi = idxAt(d.frames.t, t);
  const nw = derived.nwAdv[fi], xa = derived.xpAdv[fi];
  const adv = (v: number) => <b style={{ color: TEAM_COLOR[v >= 0 ? 2 : 3] }}>{v >= 0 ? "Radiant" : "Dire"} +{Math.abs(v).toLocaleString()}</b>;
  const names = d.meta.teams ?? ["Radiant", "Dire"];
  const won = (team: number) => d.meta.radiant_win != null && (team === 2) === d.meta.radiant_win;

  return (
    <>
    <div className="viewer">
      <div className="stage" ref={stageRef}>
        <div className={`mapwrap ${mode === "3d" ? "is3d" : ""}`}>
          {mode === "3d" && world && (
            <View3D d={d} world={world} backdrop={derived.map.backdrop || null} smokes={derived.smokes} getT={() => tRef.current} getSel={() => selRef.current}
              getFollow={() => followRef.current} getVision={() => visionRef.current} onSelect={(slot) => setSel((cur) => (cur === slot ? null : slot))}
              sel={sel} playing={playing} onToggle={() => setPlaying((v) => !v)} onSeek={seek} speed={speed} onSpeed={setSpeed} speeds={SPEEDS} />
          )}
          {world && (
            <div className="dim" role="group" aria-label="View">
              <button aria-pressed={mode === "2d"} onClick={() => { if (mode === "3d") setSpeed(speed2d.current); setMode("2d"); }}>2D</button>
              <button aria-pressed={mode === "3d"} onClick={() => { if (mode === "2d") { speed2d.current = speed; setSpeed(1); } setMode("3d"); }}>3D</button>
            </div>
          )}
          <canvas ref={mapCv} className="map" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp} onDoubleClick={resetView} />
          <details className="layers">
            <summary>Layers</summary>
            {LAYERS.map(([k, label]) => (
              <label key={k}><input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} /> {label}</label>
            ))}
            <label title="What that team could see: heroes, towers, observer wards and lane creeps, blocked by high ground and standing trees. Enemy heroes it could not see are drawn faint. Spell vision is not modelled.">Vision{" "}
              <select value={vision} onChange={(e) => setVision(e.target.value as Vision)}><option value="off">off</option><option value="radiant">Radiant</option><option value="dire">Dire</option></select></label>
            <p className="credit">Map art and models are Valve&apos;s (Dota 2). HD map render: <a href="https://github.com/sikleq/Oldgrowth" target="_blank" rel="noreferrer">Oldgrowth</a>. <a href="/about/">Credits</a></p>
          </details>
        </div>
        <div className="controls">
          <button className="play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">{playing ? <path d="M3 2h4v12H3zM9 2h4v12H9z" /> : <path d="M4 2l10 6-10 6z" />}</svg>
          </button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
          <span className="clock">{fmtClock(t)} <span className="mut">/ {fmtClock(d.meta.game_end_t)}</span></span>
          {fights.length > 0 && <button title="Jump to the next fight (F; Shift+F for the previous one)" onClick={() => { const f = fights.find((x) => x.t0 - 8 > tRef.current + 1) || fights[0]; seek(f.t0 - 8); }}>Next fight</button>}
          <span className="adv"><i className="dot gold" />Gold {adv(nw)}<i className="dot xp" />XP {adv(xa)}</span>
          <button onClick={() => {
            const u = new URL(window.location.href); u.searchParams.set("t", String(Math.round(tRef.current)));
            navigator.clipboard?.writeText(u.toString()); setCopied(true); setTimeout(() => setCopied(false), 1500);
          }}>{copied ? "Copied" : "Share"}</button>
        </div>
        <canvas ref={chartCv} className="chart" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrub(e); }} onPointerMove={scrub} />
        {(() => {   // what usually happens around now for these ten heroes, from the hero guides
          const near = insights.filter(([it]) => it >= t - 20 && it <= t + 90).slice(0, 3);
          const fight = fights.find((f) => t >= f.t0 - 8 && t <= f.t1 + 6);
          return (near.length > 0 || fight) && (
            <div className="insights">
              {fight && <div className="ins fightnow"><b>{fmtClock(fight.t0)}</b>{fight.text}</div>}
              {near.map(([it, kind, text], i) => <div key={i} className={`ins ${it <= t ? "now" : ""}`} onClick={() => seek(it)}><b>{fmtClock(it)}</b><span className="mut">usually</span>{text}</div>)}
            </div>
          );
        })()}
        {(() => {
          // when two things overlap, the fight is what the viewer is watching; a quiet cover moment comes last
          const RANK = { fight: 0, roshan: 1, tormentor: 1, smoke: 2, cover: 3 };
          const w = whys.filter((x) => t >= x.t0 - 3 && t <= x.t1 + 12).sort((a, b) => RANK[a.kind] - RANK[b.kind])[0];
          return w && (
            <div className={`why ${w.kind}`}>
              <div className="why-head"><b>Why?</b><span>{w.title}</span><button onClick={() => seek(w.t0 - 5)}>Replay it</button></div>
              <dl>
                <dt>{w.labels?.[0] || "The plan"}</dt><dd>{w.plan}</dd>
                <dt>{w.labels?.[1] || "The opening"}</dt><dd><ul>{w.why.map((x, i) => <li key={i}>{x}</li>)}</ul></dd>
                <dt>{w.labels?.[2] || "Result"}</dt><dd>{w.result}</dd>
              </dl>
              <details><summary>{w.kind === "fight" || w.kind === "cover" ? "How this is worked out" : "How it works"}</summary>{w.what}</details>
            </div>
          );
        })()}
        {sel != null && timeline && (
          <div className="htl">
            <div className="htl-head">
              <img src={heroIcon(d.heroes[sel].name)} alt="" width={22} height={22} /><b>{heroShort(d.heroes[sel].name)}</b>
              <label><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow</label>
              <Link href={`/hero/${d.heroes[sel].name.replace("npc_dota_hero_", "")}/`}>Guide →</Link>
              <button onClick={() => { setSel(null); setFollow(false); }}>Close</button>
            </div>
            <div className="htl-items">
              {timeline.items.map((i) => (
                <button key={i.item} className={i.t <= t ? "" : "future"} title={`${i.item.replace(/_/g, " ")} at ${fmtClock(i.t)}`} onClick={() => seek(i.t - 3)}>
                  <img src={itemIcon(i.item)} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /><span>{fmtClock(i.t)}</span>
                </button>
              ))}
            </div>
            {timeline.abilities.length > 0 && <canvas ref={abilCv} className="abil" style={{ height: timeline.abilities.length * 16 + 4 }}
              onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(), T = d.frames.t; seek(T[0] + ((e.clientX - r.left) / r.width) * (T.at(-1)! - T[0])); }} />}
          </div>
        )}
        {derived.map.staleNotes.length > 0 && <div className="note">{derived.map.staleNotes.join(" ")}</div>}
      </div>

      <aside className="side">
        <div className="scoreboard">
          <div className="sb-team rad"><span>{names[0]}</span>{won(2) && <i>Winner</i>}</div>
          <div className="sb-score"><b className="rad">{countUpTo(derived.score[0], t)}</b><span>{fmtClock(t)}</span><b className="dire">{countUpTo(derived.score[1], t)}</b></div>
          <div className="sb-team dire"><span>{names[1]}</span>{won(3) && <i>Winner</i>}</div>
        </div>
        <div className={`mmeta${source ? "" : " haslinks"}`}>{[d.meta.league, `Match ${d.meta.match_id}`, d.meta.patch && `Patch ${d.meta.patch}`].filter(Boolean).join(" · ")}</div>
        {!source && (   /* a real match: where to read more about it. Simulated league games have no outside page. */
          <div className="mlinks">
            <span>More on</span>
            <a href={opendota.match(d.meta.match_id)} {...EXT}>OpenDota</a>
            {summary.tier === "pro" && d.meta.teams && d.meta.teams.map((team) => <a key={team} href={liquipedia.search(team)} {...EXT_SEARCH} title={`${team} on Liquipedia`}>{team}</a>)}
            {summary.tier === "pro" && d.meta.league && <a href={liquipedia.search(d.meta.league)} {...EXT_SEARCH} title={`${d.meta.league.trim()} on Liquipedia`}>Tournament on Liquipedia</a>}
          </div>
        )}
        {[2, 3].map((team) => (
          <div key={team} className={`team ${team === 2 ? "rad" : "dire"}`}>
            <h3>{names[team - 2]}</h3>
            {d.heroes.filter((h) => h.team === team).map((h) => {
              const st = heroAt(d, h.slot, t), inv = inventoryAt(d, h.slot, t), kda = derived.kda[h.slot];
              const me = h.slot === d.meta.focus_slot;
              return (
                <div key={h.slot} className={`hero${st.alive ? "" : " dead"}${me ? " me" : ""}${sel === h.slot ? " sel" : ""}`} onClick={() => setSel(sel === h.slot ? null : h.slot)}
                  title="Click for this hero's item and ability timeline">
                  <img src={heroIcon(h.name)} alt="" width={28} height={28} />
                  <div className="hmain">
                    <div className="hrow">
                      <Link href={`/hero/${h.name.replace("npc_dota_hero_", "")}/`} onClick={(e) => e.stopPropagation()} title="Open this hero's guide"><b>{heroShort(h.name)}</b></Link><span className="mut">{st.level}</span>
                      <span className="kda">{countUpTo(kda.k, t)}/{countUpTo(kda.d, t)}/{countUpTo(kda.a, t)}</span>
                      <span className="nw">{(st.netWorth / 1000).toFixed(1)}k</span>
                    </div>
                    <div className="bar"><i style={{ width: `${(100 * st.hp) / (st.maxHp || 1)}%` }} /></div>
                    <div className="items">
                      {[0, 1, 2, 3, 4, 5, 10].map((i) => (
                        <span key={i} className={i === 10 ? "it neutral" : "it"} title={inv[i]?.replace(/_/g, " ") || ""}>
                          {inv[i] ? <img src={itemIcon(inv[i])} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : null}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        {fights.length > 0 && (
          <>
            <h3 className="feed-h">Fights <span className="mut">· {fights.length}</span></h3>
            <div className="feed fights">
              {fights.map((f, i) => (
                <div key={i} className={`ev${f.t0 <= t ? "" : " future"}`} onClick={() => seek(f.t0 - 8)}>
                  <span className="mut">{fmtClock(f.t0)}</span> <span style={{ color: f.kills[0] === f.kills[1] ? "#8b939d" : TEAM_COLOR[f.kills[0] > f.kills[1] ? 2 : 3] }}>●</span> {f.text.replace("Fight ", "")}
                </div>
              ))}
            </div>
          </>
        )}
        <h3 className="feed-h">Kills &amp; objectives</h3>
        <div className="feed" ref={feedRef}>
          {derived.feed.map((e, i) => {
            const col = e.type === "smoke" ? SMOKE_COLOR : e.type === "kill" ? TEAM_COLOR[d.heroes[e.target]?.team === 2 ? 3 : 2] : e.team ? TEAM_COLOR[e.team] : "#d2a8ff";
            return (
              <div key={i} className={`ev${i <= feedIdx ? "" : " future"}`} onClick={() => seek(e.t - 5)}>
                <span className="mut">{fmtClock(e.t)}</span> <span style={{ color: col }}>●</span> {e === derived.kills[0] && <b>First blood: </b>}{describe(e, d)}
              </div>
            );
          })}
        </div>
      </aside>
    </div>
    <MatchStats d={d} t={t} seek={seek} heroIds={heroIds} roles={roles} />
    </>
  );
}

// Static part of the timeline (net worth area, XP line, kill ticks), drawn once per size.
// The selected hero's most-cast abilities, one row each, with a tick per cast.
function drawAbilities(cv: HTMLCanvasElement | null, d: MatchData, tl: ReturnType<typeof heroTimeline> | null, slot: number | null, t: number, dpr: number) {
  if (!cv || !tl || slot == null || !tl.abilities.length) return;
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const g = cv.getContext("2d")!, T = d.frames.t, t0 = T[0], t1 = T.at(-1)!, row = 16 * dpr, left = 96 * dpr;
  const X = (tt: number) => left + ((tt - t0) / (t1 - t0)) * (w - left);
  g.clearRect(0, 0, w, h);
  g.font = `500 ${10 * dpr}px ${FONT}`; g.textBaseline = "middle";
  tl.abilities.forEach((a, i) => {
    const y = i * row + row / 2 + 2 * dpr;
    g.fillStyle = "#8b939d"; g.textAlign = "left"; g.fillText(a.label.slice(0, 16), 2 * dpr, y);
    g.fillStyle = "rgba(255,255,255,.06)"; g.fillRect(left, y - 0.5 * dpr, w - left, dpr);
    for (const ct of a.times) { g.fillStyle = ct <= t ? TEAM_COLOR[d.heroes[slot].team] : "rgba(255,255,255,.3)"; g.fillRect(X(ct) - dpr, y - 5 * dpr, 2 * dpr, 10 * dpr); }
  });
  g.fillStyle = "#fff"; g.fillRect(X(t) - dpr / 2, 0, dpr, h);
}

function renderChart(W: number, H: number, dpr: number, d: MatchData, nw: number[], xp: number[], kills: GameEvent[], fights: Fight[] = [], moments: Moment[] = []): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d")!, T = d.frames.t, t0 = T[0], t1 = T.at(-1)!;
  const X = (tt: number) => ((tt - t0) / (t1 - t0)) * W;
  let max = 1000;
  for (let i = 0; i < T.length; i++) max = Math.max(max, Math.abs(nw[i]), Math.abs(xp[i]));
  const Y = (v: number) => H / 2 - (v / max) * (H / 2 - 8 * dpr);
  g.clearRect(0, 0, W, H);
  g.font = `500 ${10 * dpr}px ${FONT}`;
  for (let m = 0; m <= t1; m += 600) { g.fillStyle = "rgba(255,255,255,.07)"; g.fillRect(X(m), 0, dpr, H); g.fillStyle = "#6b737d"; g.fillText(`${m / 60}m`, X(m) + 3 * dpr, H - 3 * dpr); }
  g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(0, H / 2, W, dpr);
  const step = Math.max(1, Math.floor(T.length / W));
  const path = (arr: number[]) => { g.beginPath(); for (let i = 0; i < T.length; i += step) g.lineTo(X(T[i]), Y(arr[i])); };
  path(nw); g.lineTo(X(t1), H / 2); g.lineTo(X(t0), H / 2); g.closePath();
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, "rgba(62,196,109,.4)"); gr.addColorStop(0.5, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(224,80,60,.4)");
  g.fillStyle = gr; g.fill();
  g.lineWidth = 1.5 * dpr;
  path(nw); g.strokeStyle = "#e3b34f"; g.stroke();
  path(xp); g.strokeStyle = "#b08cff"; g.stroke();
  for (const k of kills) { g.fillStyle = TEAM_COLOR[d.heroes[k.target]?.team === 2 ? 3 : 2] || "#fff"; g.fillRect(X(k.t), 0, 2 * dpr, 5 * dpr); }
  // fights: a band over their duration, in the winner's colour
  for (const f of fights) {
    g.fillStyle = f.kills[0] === f.kills[1] ? "rgba(255,255,255,.10)" : f.kills[0] > f.kills[1] ? "rgba(62,196,109,.20)" : "rgba(224,80,60,.20)";
    g.fillRect(X(f.t0 - 4), 6 * dpr, Math.max(3 * dpr, X(f.t1 + 4) - X(f.t0 - 4)), H - 6 * dpr);
  }
  // key moments along the bottom: Roshan and Tormentor as letters, towers and barracks as small blocks in the colour of the team that lost them
  g.textAlign = "center"; g.font = `700 ${9 * dpr}px ${FONT}`;
  for (const m of moments) {
    const x = X(m.t);
    if (m.kind === "smoke") {   // a small purple diamond in the half of the team that smoked
      const y = m.team === 2 ? 7 * dpr : H - 30 * dpr, r = 3.5 * dpr;
      g.fillStyle = SMOKE_COLOR; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fill();
    } else if (m.kind === "roshan" || m.kind === "tormentor") {
      g.fillStyle = m.kind === "roshan" ? "#ff7b72" : "#d2a8ff"; g.beginPath(); g.arc(x, H - 20 * dpr, 6 * dpr, 0, 7); g.fill();
      g.fillStyle = "#000"; g.fillText(m.kind === "roshan" ? "R" : "T", x, H - 17 * dpr);
    } else {
      g.fillStyle = m.label.startsWith("Radiant") ? TEAM_COLOR[2] : TEAM_COLOR[3];
      const s = (m.kind === "barracks" ? 6 : 4) * dpr; g.fillRect(x - s / 2, H - 12 * dpr - s / 2, s, s);
    }
  }
  g.textAlign = "left";
  return cv;
}
