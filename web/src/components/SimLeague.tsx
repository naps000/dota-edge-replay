"use client";
// The simulated season on /model-training/, from data made by pipeline/sim_league.py: two splits with a transfer window, the TI qualifier,
// groups and main event, team and player tendencies, awards and every game.
import { useEffect, useId, useMemo, useState } from "react";
import { heroIcon, itemIcon } from "@/lib/dota";
import SimDraft from "@/components/SimDraft";

type Tend = { games: number; win: number; min: number; first_pick_win: number | null; radiant_win: number | null; dire_win: number | null; early_win: number | null; late_win: number | null;
  comebacks: number; throws: number; first_rosh: number | null; picks: [string, number][]; bans: [string, number][] };
type Team = { id: number; name: string; tag: string; region: string; style: string; logo: [number, string, string, number]; roster: number[]; rosters: number[][]; slot: number | null;
  split: [number, number] | null; active: boolean; rank: number | null; ti: string | null; place: string | null; tend: Tend; coach: number[]; founded: number; earn: number; earn_season?: number; past?: Past[]; record?: [number, number] | null; cp?: number; events?: [number, string][] };
type Player = { id: number; name: string; pos: number; age: number; region: string; skill: number; agg: number; games: number; win: number; k: number; d: number; a: number; kda: number;
  sig: string; pool: number; top: [string, number, number][]; best: [string, number, number] | null; teams: number[];
  status: "team" | "free" | "retired" | "banned" | "away"; team: number | null; earn: number; earn_season?: number; career: [string, string][]; ban: { years: number; team: number; games: number[]; season?: number; active?: boolean } | null };
type Coach = { id: number; name: string; real: string; age: number; region: string; past: string; teams: number[]; note: string };
type Report = [string, string, string, { t: number[]; p: number[]; g: number[] }, string?];
type Past = { season: number; rank: number | null; place: string | null; record: [number, number] | null; coach: number };
type Hist = { season: number; champion: number; runner_up: number; score: [number, number]; mvp: number; fmvp: number; coach: string; pool: number; first: number; names: Record<string, string>; pnames: Record<string, string> };
type Series = { stage: number; round: string; a: number; b: number; score: [number, number]; bo: number; games: number[]; ev?: number };
type Ev = { name: string; tier: "Major" | "Minor"; city: string; pool: number; prize: Record<string, number>; points: Record<string, number>; invited: number[]; quals: Record<string, number[]>; field: number[];
  place: Record<string, string>; winner: number; real?: string; fmt?: string; runner: number; score: [number, number]; lb_run: boolean; series: [number, number]; swiss?: [number, number, number][]; groups?: [number, number][][] };
type Stat = { games: number; dur_med: number; dur_p10: number; dur_p90: number; kills: number; radiant_win: number; lead20: number; first_rosh: number | null };
type League = { seed: number; patch: string; heroes: string[]; names: Record<string, string>; teams: Team[]; players: Player[]; moves: [string, number | null, number | null, number | null, string][];
  news: [string, string][]; series: Series[]; groups: [number, number][][]; champion: number; runner_up: number; prize: Record<string, number>; pool: number; awards: [string, number, string][];
  records: { upsets: [number, number][]; comebacks: [number, number][]; longest: number[]; fastest: number[]; bloodiest: number[] };
  styles: Record<string, { blurb: string; win: number; min: number; kills: number }>; hero_meta: [string, number, number, number, number][]; calibration: { sim: Stat; real_pro: Stat; real_all: Stat }; inames: string[];
  reports: Report[]; coaches: Coach[]; season?: number; history?: Hist[]; offseason?: [string, number | null, number | null, number | null, string][]; bans: { player: number; team: number; years: number; games: number[]; season?: number }[];
  format?: "circuit"; events?: Ev[]; cp?: [number, number][]; cp_h1?: Record<string, number>; tiq?: Record<string, number[]>; tiq_slots?: Record<string, number>; tiq_ev?: number; tw_after?: number; tiq_after?: number; teams_n?: number };
// [radiant, dire, winner (0 radiant), seconds, radiant kills, dire kills, radiant heroes, dire heroes, bans, lead every 5 min (hundreds), [rosh r, rosh d, first rosh], towers, barracks, radiant picked first, stage, round, events?]
type Game = [number, number, number, number, number, number, number[], number[], number[], number[], number[], number[], number[], number, number, string | number, [number, string, number][]?, [number, number, number, number][]?, [number, number, number[]][]?];

const POS = ["Carry", "Mid", "Offlane", "Soft support", "Hard support"];
const STAGE_L = ["Split 1", "Split 2", "Last chance qualifier", "TI groups", "TI main event"], STAGE_C = ["", "", "Qualifier", "TI groups", "TI main event", "Minor", "Major"];
const TABS = ["Season", "News", "Circuit", "The International", "Standings", "Teams", "Players", "Transfers", "Model"] as const;
const TIER: Record<string, string> = { Major: "#f5b83d", Minor: "#5b9dff", "Tier 1": "#f5b83d" };
const tail = (r: string) => r.split(" · ").pop() ?? r;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const pct = (v: number | null) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const btn = { lineHeight: "inherit", verticalAlign: "baseline", background: "none", border: 0, color: "inherit", cursor: "pointer", padding: 0, font: "inherit", textAlign: "left" as const, textTransform: "none" as const, letterSpacing: "normal" };
const REGION: Record<string, string> = { WEU: "Western Europe", EEU: "Eastern Europe", CN: "China", SEA: "Southeast Asia", NA: "North America", SA: "South America", MESWA: "Middle East & South Asia" };
const Scroll = ({ children }: { children: React.ReactNode }) => <div className="simtbl" style={{ overflowX: "auto", WebkitOverflowScrolling: "touch", maxWidth: "100%" }}><style>{".simtbl td.num,.simtbl th.num{white-space:nowrap}"}</style>{children}</div>;
const RegionTag = ({ r }: { r: string }) => <span title={REGION[r]} style={{ fontSize: 10, letterSpacing: ".06em", padding: "1px 5px", border: "1px solid var(--line)", borderRadius: 4, color: "var(--mut)", marginLeft: 6, whiteSpace: "nowrap" }}>{r}</span>;
const STATUS = { team: "Active", free: "Free agent", retired: "Retired", banned: "Banned", away: "Stepped away" } as const;
const CAT: Record<string, string> = { Circuit: "#f472b6", Champions: "#f5b83d", "The International": "#38bdf8", Transfer: "#5b9dff", Coaching: "#a78bfa", Retirement: "#94a3b8", Rookie: "#34d399", Upset: "#fb923c", Meta: "#2dd4bf", League: "#eab308", Scandal: "#f04f4f", Results: "#8b9bb4" };
const NEWSCSS = ".nf-chips{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;margin:6px 0}.nf-chip{flex:none;border:1px solid var(--line);border-radius:999px;padding:3px 10px;font:inherit;font-size:12px;background:none;color:var(--mut);cursor:pointer;white-space:nowrap;text-transform:none;letter-spacing:normal}.nf-chip[aria-pressed=true]{color:var(--fg,#fff);border-color:var(--acc);background:rgba(56,189,248,.08)}"
  + ".nf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}.nf-card{display:flex;flex-direction:column;gap:6px;padding:12px 14px;cursor:default;border-left-width:3px!important;min-width:0}"
  + ".nf-cat{font-size:10px;letter-spacing:.08em;text-transform:uppercase;font-weight:700}.nf-head{font-weight:800;font-size:16px;line-height:1.25}.nf-body{font-size:14px;line-height:1.45;color:var(--mut)}.nf-refs{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;font-size:12px;margin-top:auto;padding-top:4px}"
  + ".nf-stage{display:flex;align-items:center;gap:10px;margin:18px 0 8px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}.nf-stage:after{content:'';flex:1;border-top:1px solid var(--line)}"
  + ".nf-feat{display:grid;grid-template-columns:auto 1fr;gap:16px;align-items:center;padding:16px 18px;cursor:default;margin-bottom:10px;border-left-width:4px!important}.nf-feat .nf-head{font-size:22px}.nf-feat .nf-body{font-size:15px}@media(max-width:600px){.nf-feat{grid-template-columns:1fr}.nf-feat .nf-head{font-size:19px}.nf-grid{grid-template-columns:1fr}}";
const UX = [
  ".simbtn{line-height:inherit;vertical-align:baseline}",
  // tab bar: sticks under the site header, scrolls sideways on phones
  ".simtabs{position:sticky;top:57px;z-index:8;display:flex;gap:4px;overflow-x:auto;margin:6px -4px 14px;padding:8px 4px;background:var(--bg);scrollbar-width:none;border-bottom:1px solid var(--line)}.simtabs::-webkit-scrollbar{display:none}",
  ".simtabs button{flex:none;border:0;background:none;color:var(--mut);padding:6px 12px;border-radius:6px;font-size:13px;letter-spacing:.06em;cursor:pointer}.simtabs button[aria-selected=true]{color:var(--acc);background:rgba(69,200,255,.1)}",
  "@media(max-width:760px){.simtabs{top:0}}",
  // segmented season switch
  ".simseg{display:inline-flex;border:1px solid var(--line);border-radius:8px;padding:2px;gap:2px}.simseg button{border:0;background:none;color:var(--mut);padding:4px 12px;border-radius:6px;font-size:12px;letter-spacing:.06em;cursor:pointer}.simseg button[aria-pressed=true]{background:rgba(69,200,255,.14);color:var(--acc)}",
  // tables that turn into labelled cards on phones
  "@media(max-width:640px){table.rt thead{display:none}table.rt,table.rt tbody{display:block}table.rt tr{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;padding:12px 0;border-bottom:1px solid var(--line)}table.rt td{display:block;border:0;padding:0;text-align:left!important;white-space:normal!important}table.rt td[data-l]:before{content:attr(data-l);display:block;font-size:10px;color:var(--mut);text-transform:uppercase;letter-spacing:.08em;margin-bottom:2px}table.rt td.wide{grid-column:1/-1}}",
  // game sheet: a modal on desktop, a bottom sheet on phones
  ".simsheet{position:fixed;inset:0;z-index:1500;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow-y:auto;overscroll-behavior:contain}",
  ".simsheet>.card{width:100%;max-width:980px;margin:0;cursor:default;position:relative}",
  ".simsheet .x{position:sticky;top:8px;display:block;margin:-4px -4px -28px auto;width:34px;height:34px;border-radius:17px;border:1px solid var(--line-2,var(--line));background:var(--panel);color:inherit;cursor:pointer;font-size:15px;z-index:2;padding:0;line-height:1}",
  "@media(max-width:760px){.simsheet{padding:24px 0 0;display:block}.simsheet>.card{border-radius:14px 14px 0 0;padding-bottom:calc(76px + env(safe-area-inset-bottom));min-height:calc(100dvh - 24px)}}",
  ".champ{display:flex;gap:16px;align-items:center;margin:12px 0 18px;cursor:default}@media(max-width:640px){.champ{flex-direction:column;align-items:flex-start;gap:10px}}",
  // scoreboard rows: one line on desktop, two on phones (items below)
  ".sb{display:grid;grid-template-columns:30px minmax(120px,1.3fr) 70px 46px 2.6fr 30px;align-items:center;gap:6px 8px;padding:5px 0;border-bottom:1px solid var(--line);font-size:12px}",
  ".sb.h{color:var(--mut);font-size:10px;letter-spacing:.08em;text-transform:uppercase}.sb .its{display:flex;gap:3px;overflow-x:auto;scrollbar-width:none}.sb .its::-webkit-scrollbar{display:none}",
  ".sbit{display:inline-flex;flex-direction:column;align-items:center;font-size:10px;color:var(--mut);flex:none}.sbit img{width:33px;height:24px;border-radius:2px;object-fit:cover}",
  "@media(max-width:640px){.sb{grid-template-columns:28px 1fr auto auto;}.sb .its{grid-column:2/-1}.sb .nt{display:none}.sb.h .ith{display:none}}",
  // bracket rounds scroll sideways on phones
  "@media(max-width:640px){.rounds{grid-auto-flow:column;grid-template-columns:none!important;grid-auto-columns:82%;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:6px}.rounds>div{scroll-snap-align:start}}",
  // move lists
  ".mv{display:grid;grid-template-columns:78px minmax(90px,1fr) 2fr 1.2fr;gap:4px 10px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line);font-size:13px}.mv .k{font-size:10px;text-transform:uppercase;letter-spacing:.08em;font-weight:700}",
  "@media(max-width:640px){.mv{grid-template-columns:auto 1fr}.mv .ft{grid-column:1/-1}.mv .nt{grid-column:1/-1;font-size:12px}}",
  ".simsearch{width:100%;max-width:340px;padding:7px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:inherit;font:inherit;font-size:14px}",
  ".evg{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}.evc{display:flex;flex-direction:column;gap:6px;padding:12px 14px;text-align:left;border-left-width:3px!important}.evc .tr{font-size:10px;letter-spacing:.08em;text-transform:uppercase;font-weight:700}.evbreak{grid-column:1/-1;display:flex;align-items:center;gap:10px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--mut)}.evbreak:before,.evbreak:after{content:'';flex:1;border-top:1px dashed var(--line)}",
  ".tl{display:grid;grid-template-columns:130px 1fr;gap:4px 12px;padding:7px 0;border-bottom:1px solid var(--line)}@media(max-width:640px){.tl{grid-template-columns:1fr;gap:0}}",
].join("");
const KIND: Record<string, string> = { sign: "#5b9dff", transfer: "#f5b83d", trade: "#2dd4bf", release: "#94a3b8", debut: "#34d399", retire: "#a78bfa", "new team": "#eab308", return: "#fb923c", "step away": "#f472b6" };
const usd = (v: number) => `$${Math.round(v).toLocaleString("en")}`;
const WIKI = ".infobox{float:right;width:280px;margin:0 0 12px 18px;cursor:default}.infobox table{width:100%;font-size:13px}.infobox td{padding:3px 4px;vertical-align:top}.infobox td:first-child{color:var(--mut);white-space:nowrap}@media(max-width:700px){.infobox{float:none;width:auto;margin:0 0 12px}}.ban{border-color:#c0392b!important;background:rgba(192,57,43,.08)}";
const ord = (p: string) => (p.includes("–") ? p : p + (p === "1" ? "st" : p === "2" ? "nd" : p === "3" ? "rd" : "th"));

// Team emblems: a badge in one of five shapes, a mascot picked from the team's name, and a two-colour palette from the team's hue.
const FRAMES = ["M16 1.5 L29 6 V15.5 C29 23.5 23.5 28.5 16 31 C8.5 28.5 3 23.5 3 15.5 V6 Z", "M16 1.5 A14.5 14.5 0 1 1 15.99 1.5 Z", "M16 1.5 L28.5 8.5 V23.5 L16 30.5 L3.5 23.5 V8.5 Z",
  "M4 3 L12 3 L16 6 L20 3 L28 3 V17 L16 30.5 L4 17 Z", "M6 2 H26 L30 7 V18 C30 24 22 29 16 31 C10 29 2 24 2 18 V7 Z"];
const MASCOT: Record<string, string> = { Wolves: "wolf", Jackals: "wolf", Hounds: "wolf", Coyotes: "wolf", Ravens: "bird", Owls: "bird", Herons: "bird", Phoenix: "bird", Serpents: "snake", Vipers: "snake",
  Monarchs: "crown", Dynasty: "crown", Embers: "flame", Lanterns: "flame", Tide: "wave", Rift: "bolt", Legion: "swords", Vanguard: "swords", Ronin: "swords", Titans: "helm", Spectres: "skull",
  Covenant: "eye", Pact: "eye", Order: "eye", Oath: "eye", Union: "eye", Cartel: "eye", Lotus: "lotus", Saints: "star", Mantis: "claws" };
const star = Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 4.3 : 10.5; return `${(16 + r * Math.cos(a)).toFixed(2)},${(16.5 + r * Math.sin(a)).toFixed(2)}`; }).join(" ");
function Mascot({ kind, p, s, b }: { kind: string; p: string; s: string; b: string }) {
  switch (kind) {
    case "wolf": return <><path d="M7 7 L13 12 L16 10.5 L19 12 L25 7 L24.5 16 L21.5 21 L16 26 L10.5 21 L7.5 16 Z" fill={p} /><path d="M11 15.5 L14.5 16.5 L12 18 Z M21 15.5 L17.5 16.5 L20 18 Z" fill={b} /><path d="M14.5 21 L16 23.2 L17.5 21 Z" fill={s} /></>;
    case "bird": return <><path d="M16 9 L18 13 L28 9.5 L25 15 L29 15.5 L22 19.5 L18.5 19 L17 25 L16 27 L15 25 L13.5 19 L10 19.5 L3 15.5 L7 15 L4 9.5 L14 13 Z" fill={p} /><path d="M16 9 L17.2 11.5 L16 12.6 L14.8 11.5 Z" fill={s} /></>;
    case "snake": return <><path d="M20.5 9.5 C13 8.5 10.5 13 14.5 15.5 C18.5 18 22 20 17.5 23.5 C15 25.3 11.5 24.5 10.5 23.5" fill="none" stroke={p} strokeWidth="3.4" strokeLinecap="round" /><circle cx="21" cy="9.8" r="2.7" fill={p} /><path d="M23.4 9.6 L25.8 8.9 M23.4 10 L25.6 11.2" stroke={s} strokeWidth=".9" strokeLinecap="round" /></>;
    case "crown": return <><path d="M7 22 L7 11 L11.5 15.5 L16 8 L20.5 15.5 L25 11 L25 22 Z" fill={p} /><rect x="7" y="22.6" width="18" height="2.8" rx=".6" fill={s} /><circle cx="16" cy="18.4" r="1.5" fill={b} /><circle cx="11" cy="19" r="1" fill={b} /><circle cx="21" cy="19" r="1" fill={b} /></>;
    case "flame": return <><path d="M16 6 C19 10 23.5 12.5 22.5 19 C21.8 23.5 19 26 16 26 C12.5 26 9.5 23.5 9.5 19.5 C9.5 15.5 12.5 14 12.5 10.5 C14.6 12.4 15 14.5 15.6 16.5 C17.2 13.5 17.3 9.5 16 6 Z" fill={p} /><path d="M16 16 C17.8 18.5 19 19.8 18.6 22 C18.3 23.8 17.2 24.6 16 24.6 C14.6 24.6 13.5 23.6 13.5 22 C13.5 20 15.2 19 16 16 Z" fill={s} /></>;
    case "wave": return <><path d="M5 21 C9 21 10 12.5 16 11.3 C21 10.3 24.5 13 24.5 16.3 C24.5 18.6 22.3 19.6 20.7 18.7 C22.2 17.2 20.7 15 18.6 15.7 C15.6 16.7 15.6 21.2 19.2 22.7 C22.2 24 25.5 22.7 27 21.2 L27 25.5 L5 25.5 Z" fill={p} /><path d="M5 25.5 L27 25.5 L27 27 L5 27 Z" fill={s} /></>;
    case "bolt": return <path d="M18.5 5 L9 18.3 L14.8 18.3 L12.8 27 L23 13.3 L17.2 13.3 Z" fill={p} stroke={s} strokeWidth=".9" strokeLinejoin="round" />;
    case "swords": return <>{[38, -38].map((r) => <g key={r} transform={`rotate(${r} 16 16)`}><path d="M16 3.5 L17.7 6.5 L17.7 20 L14.3 20 L14.3 6.5 Z" fill={p} /><rect x="11.3" y="20" width="9.4" height="2" rx=".8" fill={s} /><rect x="15" y="22" width="2" height="4.6" rx=".6" fill={s} /></g>)}</>;
    case "helm": return <><path d="M9 7.5 C12 2.8 20 2.8 23 7.5 L21 8.1 C18.5 5.4 13.5 5.4 11 8.1 Z" fill={s} /><path d="M16 6 C10 6 7.5 10.5 7.5 16 L7.5 26 L12.5 26 L12.5 20.5 L14.2 17.5 L14.2 13.5 L17.8 13.5 L17.8 17.5 L19.5 20.5 L19.5 26 L24.5 26 L24.5 16 C24.5 10.5 22 6 16 6 Z" fill={p} /></>;
    case "skull": return <><path d="M16 5.5 C10.5 5.5 7.5 9.5 7.5 14.5 C7.5 17.5 9 19.5 11 20.5 L11 24.5 L21 24.5 L21 20.5 C23 19.5 24.5 17.5 24.5 14.5 C24.5 9.5 21.5 5.5 16 5.5 Z" fill={p} /><circle cx="12.5" cy="15" r="2.4" fill={b} /><circle cx="19.5" cy="15" r="2.4" fill={b} /><path d="M16 17.4 L14.8 20 L17.2 20 Z" fill={b} /><path d="M13.6 22 V24.5 M16 22 V24.5 M18.4 22 V24.5" stroke={b} strokeWidth="1" /><circle cx="12.5" cy="15" r=".8" fill={s} /><circle cx="19.5" cy="15" r=".8" fill={s} /></>;
    case "eye": return <><path d="M16 4.5 L27.5 25 L4.5 25 Z" fill={p} /><path d="M9.5 18.5 C12.5 14.5 19.5 14.5 22.5 18.5 C19.5 22.5 12.5 22.5 9.5 18.5 Z" fill={b} /><circle cx="16" cy="18.5" r="2.3" fill={s} /></>;
    case "lotus": return <><path d="M16 23 C10.5 22 7 17.5 7 12.5 C11 13.5 14.5 17 16 23 Z M16 23 C21.5 22 25 17.5 25 12.5 C21 13.5 17.5 17 16 23 Z" fill={s} /><path d="M16 7 C19.5 11 19.5 18 16 23 C12.5 18 12.5 11 16 7 Z" fill={p} /><path d="M8 24 C12 25.5 20 25.5 24 24 L23 26 C19 27 13 27 9 26 Z" fill={p} /></>;
    case "star": return <><polygon points={star} fill={p} /><circle cx="16" cy="16.5" r="2.2" fill={s} /></>;
    default: return <>{["M8 24 C10 17.5 13 11.5 17.5 6.5", "M12.5 25.5 C14.5 19 17.5 13 22 8", "M17 26.5 C19 20.5 22 15 26 10.5"].map((d, i) => <path key={i} d={d} fill="none" stroke={i === 1 ? s : p} strokeWidth="2.6" strokeLinecap="round" />)}</>;
  }
}
export function Logo({ t, size = 28 }: { t: Team; size?: number }) {
  const id = "lg" + useId().replace(/[^a-zA-Z0-9]/g, ""), [shape, fg, bg, pat] = t.logo;
  const h = Number(fg.match(/\d+/)?.[0] ?? 200), h2 = Number(bg.match(/\d+/)?.[0] ?? 40);
  const p = `hsl(${h},78%,60%)`, s = [`hsl(${h},35%,92%)`, "hsl(43,92%,60%)", `hsl(${h2},80%,66%)`, "hsl(210,16%,80%)"][pat], b = `hsl(${h},45%,9%)`;
  const frame = FRAMES[shape];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden style={{ flex: "none", verticalAlign: "middle" }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={`hsl(${h},42%,22%)`} /><stop offset="1" stopColor={`hsl(${h},50%,8%)`} /></linearGradient></defs>
      <path d={frame} fill={`url(#${id})`} stroke={p} strokeWidth="1.6" strokeLinejoin="round" />
      <path d={frame} fill="none" stroke={s} strokeWidth="1" opacity=".55" transform="translate(16 16.4) scale(.84) translate(-16 -16.4)" />
      <g transform="translate(16 16.6) scale(.8) translate(-16 -16)"><Mascot kind={MASCOT[t.name.split(" ").pop() ?? ""] ?? "claws"} p={p} s={s} b={b} /></g>
    </svg>
  );
}

function Lead({ g }: { g: number[] }) {
  if (!g.length) return null;
  const w = 240, h = 46, max = Math.max(30, ...g.map(Math.abs)), x = (i: number) => (i / Math.max(1, g.length - 1)) * w, y = (v: number) => h / 2 - (v / max) * (h / 2 - 2);
  return (
    <svg width={w} height={h} aria-label="Radiant gold lead every 5 minutes" style={{ display: "block", maxWidth: "100%" }}>
      <line x1="0" x2={w} y1={h / 2} y2={h / 2} stroke="var(--line)" />
      <polyline points={g.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke="var(--acc)" strokeWidth="2" />
    </svg>
  );
}

export default function SimLeague() {
  const [L, setL] = useState<League | null>(null), [G, setG] = useState<Game[] | null>(null);
  const [seasons, setSeasons] = useState<number[]>([]), [sn, setSn] = useState<number | null>(null);
  const [nStage, setNStage] = useState("All"), [nCat, setNCat] = useState("All"), [q, setQ] = useState(""), [mk, setMk] = useState("all");
  const [tab, setTab] = useState<(typeof TABS)[number]>("Season"), [region, setRegion] = useState("All");
  const [who, setWho] = useState<keyof typeof STATUS | "top" | "coaches">("top");
  const [ev, setEv] = useState<number | null>(null);
  const [team, setTeam] = useState<number | null>(null), [player, setPlayer] = useState<number | null>(null), [game, setGame] = useState<number | null>(null);
  useEffect(() => { if (game == null) return; const o = document.body.style.overflow; document.body.style.overflow = "hidden";
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setGame(null); }; window.addEventListener("keydown", k);
    return () => { document.body.style.overflow = o; window.removeEventListener("keydown", k); }; }, [game]);
  useEffect(() => { fetch("/data/sim/index.json").then((r) => r.json()).then((ix: { seasons: number[] }) => {
    const q = Number(new URLSearchParams(window.location.search).get("s")); setSeasons(ix.seasons); setSn(ix.seasons.includes(q) ? q : ix.seasons[ix.seasons.length - 1]); }); }, []);
  useEffect(() => { if (sn == null) return; setL(null); setG(null); setGame(null); setTeam(null); setPlayer(null); setEv(null); setNStage("All"); setNCat("All");
    fetch(`/data/sim/s${sn}/league.json`).then((r) => r.json()).then(setL); }, [sn]);
  useEffect(() => { if (sn != null && L && !G && (team != null || tab === "Season" || tab === "News" || tab === "The International" || tab === "Circuit")) fetch(`/data/sim/s${sn}/games.json`).then((r) => r.json()).then(setG); }, [team, tab, G, L, sn]);
  const pickSeason = (n: number) => { setSn(n); const u = new URL(window.location.href); u.searchParams.set("s", String(n)); window.history.replaceState(null, "", u); };
  const standings = useMemo(() => (L ? L.teams.filter((t) => t.active).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)) : []), [L]);
  const Seasons = () => seasons.length > 1 ? <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "14px 0 0" }}><style>{UX}</style>
    <div className="simseg" role="group" aria-label="Season">{seasons.map((n) => <button key={n} onClick={() => pickSeason(n)} aria-pressed={sn === n}>Season {n}</button>)}</div></div> : <style>{UX}</style>;
  if (!L || sn == null) return <><Seasons /><p className="mut">Loading the season…</p></>;
  const circ = L.format === "circuit", STAGE = circ ? STAGE_C : STAGE_L, tabs = TABS.filter((t) => (circ ? t !== "Standings" : t !== "Circuit"));
  if (!tabs.includes(tab as never)) setTimeout(() => setTab(circ ? "Circuit" : "Standings"));
  const rec = (t: Team): [number, number] | null => (t.record !== undefined ? t.record ?? null : t.split ? [t.split[0] + t.split[1], 198 - t.split[0] - t.split[1]] : null);
  const T = (i: number) => L.teams[i], P = (i: number) => L.players[i], H = (i: number) => L.heroes[i], nm = (h: string) => L.names[h] ?? h;
  const toTop = () => requestAnimationFrame(() => { const bar = document.getElementById("simtabs"); if (bar && bar.getBoundingClientRect().top < 0 || (bar && bar.getBoundingClientRect().top > window.innerHeight)) window.scrollTo({ top: window.scrollY + bar!.getBoundingClientRect().top - 60 }); else if (bar && window.scrollY > bar.offsetTop) window.scrollTo({ top: bar.offsetTop - 60 }); });
  const openTeam = (i: number) => { setGame(null); setTeam(i); setTab("Teams"); toTop(); };
  const openPlayer = (i: number) => { setGame(null); setPlayer(i); setTab("Players"); toTop(); };
  const TN = ({ i, size = 20 }: { i: number; size?: number }) => <button style={{ ...btn, display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => openTeam(i)}><Logo t={T(i)} size={size} />{T(i).name}</button>;
  const PN = ({ i }: { i: number }) => <button style={{ ...btn, fontWeight: 700, textDecoration: P(i).status === "banned" ? "line-through" : undefined }} onClick={() => openPlayer(i)}>{P(i).name}</button>;
  const CN = (i: number) => L.coaches[i];
  const isTI = (i: number) => G != null && G[i].length > 16;
  const NewsCard = ({ r, feat }: { r: Report; feat?: boolean }) => { const [when, head, body, ref, cat = "Results"] = r, col = CAT[cat] ?? "var(--acc)";
    return <article className={`card ${feat ? "nf-feat" : "nf-card"}`} style={{ borderLeftColor: col }}>
      {feat && ref.t[0] != null && <div style={{ display: "flex", gap: 6 }}>{ref.t.slice(0, 2).map((t) => <Logo key={t} t={T(t)} size={64} />)}</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span className="nf-cat" style={{ color: col }}>{cat}</span><span className="mut small">· {when}</span></div>
        <div className="nf-head">{head}</div>
        <div className="nf-body">{body}</div>
        {(ref.t.length + ref.p.length + ref.g.length > 0) && <div className="nf-refs">
          {ref.t.map((t) => <TN key={"t" + t} i={t} size={16} />)}{ref.p.map((p) => <PN key={"p" + p} i={p} />)}
          {ref.g.map((gi, n) => <span key={"g" + gi} style={{ whiteSpace: "nowrap" }}><GL i={gi}>Game {n + 1}</GL>{isTI(gi) && <a href={`/model-training/watch/?s=${sn}&g=${gi}&view=3d`} title="Watch in 3D" style={{ marginLeft: 4 }}>▶</a>}</span>)}</div>}
      </div></article>; };
  const Moves = ({ l, first }: { l: [string, number | null, number | null, number | null, string][]; first: string }) => {
    const ql = q.toLowerCase(), rows = l.filter(([kind]) => mk === "all" || kind === mk || (mk === "sign" && (kind === "debut" || kind === "trade"))).filter(([, p, f, t]) => !ql || [p != null ? P(p).name : "", f != null ? T(f).name : "", t != null ? T(t).name : ""].some((x) => x.toLowerCase().includes(ql)));
    return <div>{rows.map(([kind, p, from, to, note], i) => <div key={i} className="mv">
      <span className="k" style={{ color: KIND[kind] ?? "var(--mut)" }}>{kind}</span>
      <span>{p != null ? <PN i={p} /> : <span className="mut">–</span>}</span>
      <span className="ft" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>{from != null ? <TN i={from} size={16} /> : <span className="mut">{kind === "debut" ? first : "Free agent"}</span>}<span className="mut">→</span>{to != null ? <TN i={to} size={16} /> : <span className="mut">{kind === "retire" ? "Retired" : kind === "step away" ? "Stepped away" : "Free agent"}</span>}</span>
      <span className="nt mut small">{note}</span></div>)}{!rows.length && <p className="mut">No moves match.</p>}</div>; };
  const News = ({ l }: { l: Report[] }) => <div className="nf-grid"><style>{NEWSCSS}</style>{l.map((r, i) => <NewsCard key={i} r={r} />)}</div>;
  const Hi = ({ h, s = 24 }: { h: string; s?: number }) => <img src={heroIcon(h)} alt={nm(h)} title={nm(h)} width={s} height={s} loading="lazy" style={{ verticalAlign: "middle" }} />;
  const Heroes = ({ l }: { l: number[] }) => <span style={{ display: "inline-flex", gap: 2, flexWrap: "wrap" }}>{l.map((h) => <Hi key={h} h={H(h)} />)}</span>;
  const GL = ({ i, children }: { i: number; children: React.ReactNode }) => <button style={{ ...btn, color: "var(--acc)" }} onClick={() => setGame(i)}>{children}</button>;
  const win = (x: Game) => (x[2] ? x[1] : x[0]), lose = (x: Game) => (x[2] ? x[0] : x[1]);
  const seriesOf = (stage: number) => L.series.filter((s) => s.stage === stage);
  const Rounds = ({ stage, list }: { stage?: number; list?: Series[] }) => { const all = list ?? seriesOf(stage!); return (
    <div className="rounds" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 10 }}>
      {[...new Set(all.map((s) => s.round))].map((r) => <div key={r}><div className="mut small" style={{ textTransform: "uppercase", letterSpacing: ".08em", margin: "6px 0" }}>{tail(r)}</div>
        {all.filter((s) => s.round === r).map((s, i) => (
          <div key={i} className="card" style={{ padding: "6px 10px", marginBottom: 6, cursor: "default" }}>
            {[0, 1].map((k) => { const won = s.score[k] > s.score[1 - k];
              return <div key={k} style={{ display: "flex", alignItems: "center", opacity: won ? 1 : 0.6, fontWeight: won ? 700 : 400 }}><TN i={k ? s.b : s.a} size={18} /><span style={{ flex: 1 }} /><b>{s.score[k]}</b></div>; })}
            {G && <div className="small" style={{ marginTop: 4 }}>{s.games.map((gi, n) => <span key={gi} style={{ marginRight: 10, whiteSpace: "nowrap" }}><GL i={gi}>G{n + 1} {clock(G[gi][3])}</GL>{isTI(gi) && <a href={`/model-training/watch/?s=${sn}&g=${gi}&view=3d`} title="Watch in 3D" style={{ marginLeft: 4 }}>▶</a>}</span>)}</div>}
          </div>))}</div>)}
    </div>
  ); };
  const champ = T(L.champion), gf = L.series[L.series.length - 1], g = game != null && G ? G[game] : null, c = L.calibration;

  return (
    <>
      <Seasons />
      <div className="card champ">
        <Logo t={champ} size={56} />
        <div style={{ flex: 1, minWidth: 0 }}><div className="mut small">Season {sn} TI champion · seed {L.seed} · patch {L.patch} · ${L.pool.toLocaleString("en")} prize pool</div>
          <div style={{ fontSize: 24, fontWeight: 800 }}>{champ.name}</div>
          <div className="mut">{champ.style} · {REGION[champ.region]} · {circ ? (champ.ti === "Invited" ? `#${champ.rank} in circuit points` : `came through the ${champ.region} TI qualifier`) : champ.ti === "Invited" ? `season #${champ.rank}` : "came through the last chance qualifier"} · beat {T(L.runner_up).name} {Math.max(...gf.score)}–{Math.min(...gf.score)} in the Grand Final</div>
          <div className="small" style={{ marginTop: 4 }}>{champ.roster.map((p) => <span key={p} style={{ marginRight: 10, whiteSpace: "nowrap", display: "inline-block" }}><PN i={p} /> <span className="mut">{POS[P(p).pos - 1]}</span></span>)}</div></div>
      </div>

      <div role="tablist" className="simtabs" id="simtabs">
        {tabs.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={(e) => { setTab(t); setQ(""); if (t === "Teams") setTeam(null); if (t === "Players") setPlayer(null);
          (e.currentTarget as HTMLElement).scrollIntoView({ inline: "center", block: "nearest" }); const bar = document.getElementById("simtabs"); if (bar && bar.getBoundingClientRect().top <= 60) window.scrollTo({ top: window.scrollY + bar.parentElement!.getBoundingClientRect().top - 0, behavior: "auto" }); }}>{t}</button>)}
      </div>

      {g && (<div className="simsheet" onClick={(e) => { if (e.target === e.currentTarget) setGame(null); }} role="dialog" aria-modal="true" aria-label="Game">
        <div className="card">
          <button className="x" onClick={() => setGame(null)} aria-label="Close">✕</button>
          <div className="mut small" style={{ marginBottom: 4 }}>{STAGE[g[14]]}{g[15] ? ` · ${g[15]}` : ""} · {clock(g[3])} · {T(win(g)).name} win</div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 17, fontWeight: 800 }}>
            <span onClick={() => setGame(null)}><TN i={g[0]} size={26} /></span> <span><span className="rad">{g[4]}</span> – <span className="dire">{g[5]}</span></span> <span onClick={() => setGame(null)}><TN i={g[1]} size={26} /></span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", alignItems: "center", marginTop: 8 }}>
            <span className="rad small">Radiant</span><Heroes l={g[6]} />
            <span className="dire small">Dire</span><Heroes l={g[7]} />
            <span className="mut small">Gold lead</span><Lead g={g[9]} />
          </div>
          <p className="mut small" style={{ margin: "6px 0 0" }}>Roshan {g[10][0]}–{g[10][1]}{g[10][2] ? `, first at ${g[10][2]}:00` : ""} · towers {g[11][0]}–{g[11][1]} · barracks {g[12][0]}–{g[12][1]} · {T(g[13] ? g[0] : g[1]).name} had first pick</p>
          {g[17] && g[18] ? (<><div className="mut small" style={{ margin: "10px 0 4px", textTransform: "uppercase", letterSpacing: ".08em" }}>Scoreboard and item timings</div>
            <div><div className="sb h"><span /><span>Player</span><span className="num">K/D/A</span><span className="num">Lvl 6</span><span className="ith">Items, minute bought</span><span className="nt ith" /></div>
              {g[17].map(([pid, k, d, a], s) => { const b = g[18]![s], h = (s < 5 ? g[6] : g[7])[s % 5], its: [number, number][] = [];
                for (let i = 0; i + 1 < b[2].length; i += 2) its.push([b[2][i], b[2][i + 1]]);
                return <div key={s} className="sb" style={s === 5 ? { borderTop: "2px solid var(--line-2, var(--line))" } : undefined}>
                  <Hi h={H(h)} s={26} /><span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><span className={s < 5 ? "rad" : "dire"}>▍</span><PN i={pid} /> <span className="mut">pos {s % 5 + 1}</span></span>
                  <span className="num">{k}/{d}/{a}</span><span className="num mut">{b[0] ? clock(b[0]) : "–"}</span>
                  <span className="its">{its.map(([t, it], j) => <span key={j} className="sbit" title={`${L.inames[it].replace(/_/g, " ")} at ${clock(t)}`}><img src={itemIcon(L.inames[it])} alt={L.inames[it]} loading="lazy" />{t > 0 ? clock(t) : "start"}</span>)}
                    {b[1] >= 0 && <span className="sbit" title={`Neutral: ${L.inames[b[1]].replace(/_/g, " ")}`}><img src={itemIcon(L.inames[b[1]])} alt={L.inames[b[1]]} loading="lazy" style={{ borderRadius: "50%", width: 24 }} />neutral</span>}</span>
                  <span className="nt" /></div>; })}
            </div>
            <p className="mut small" style={{ margin: "2px 0 0" }}>Each player follows a real 7.42a build from our games: same hero and role, a game of similar length and the same result, with its real item and level 6 timings.</p></>)
            : <p className="mut small" style={{ margin: "8px 0 0" }}>Player lines and item timings are kept for qualifier and TI games.</p>}
          <details open><summary className="small" style={{ cursor: "pointer", marginTop: 8 }}>Draft: picks and bans in order</summary>
            <SimDraft seq={g[8]} radiantFirst={!!g[13]} radiant={T(g[0])} dire={T(g[1])} heroes={L.heroes} names={L.names} /></details>
          {g.length > 16 && <p style={{ margin: "10px 0 0" }}><a href={`/model-training/watch/?s=${sn}&g=${game}&view=3d`} className="card" style={{ display: "inline-block", padding: "6px 14px", color: "var(--acc)" }}>▶ Watch this game in 3D</a> <a href={`/model-training/watch/?s=${sn}&g=${game}`} className="small" style={{ marginLeft: 8 }}>or on the 2D map</a></p>}
          {g[16] && <><div className="mut small" style={{ margin: "12px 0 4px", textTransform: "uppercase", letterSpacing: ".08em" }}>Timeline</div><ul className="small" style={{ columns: "160px 3", margin: 0, paddingLeft: 18 }}>{g[16].map(([m, what, w], i) => <li key={i}><b>{m}:00</b> <span className={w ? "dire" : "rad"}>{T(w ? g[1] : g[0]).tag}</span> {what}</li>)}</ul></>}
        </div></div>)}

      {tab === "Season" && (<>

        {L.history && L.history.length > 1 && <><h2>Hall of champions</h2>
          <Scroll><table className="rt"><thead><tr><th>Season</th><th>Champion</th><th>Grand Final</th><th>Finals MVP</th><th>Season MVP</th><th>Coach</th><th className="num">Prize pool</th></tr></thead><tbody>
            {L.history.map((h) => <tr key={h.season} style={h.season === sn ? { fontWeight: 700 } : undefined}><td className="wide">{h.season === sn ? <>Season {h.season}</> : <button style={{ ...btn, color: "var(--acc)" }} onClick={() => pickSeason(h.season)}>Season {h.season}</button>}</td>
              <td data-l="Champion">{L.teams[h.champion] ? <TN i={h.champion} size={18} /> : h.names[h.champion]}</td><td data-l="Grand Final">{h.score[0]}–{h.score[1]} vs {h.names[h.runner_up]}</td>
              <td data-l="Finals MVP">{L.players[h.fmvp] ? <PN i={h.fmvp} /> : h.pnames[h.fmvp]}</td><td data-l="Season MVP">{L.players[h.mvp] ? <PN i={h.mvp} /> : h.pnames[h.mvp]}</td><td data-l="Coach" className="mut">{h.coach}</td><td data-l="Prize pool" className="num">{usd(h.pool)}</td></tr>)}
          </tbody></table></Scroll></>}
        <h2>Regions</h2>
        <Scroll><table className="rt"><thead><tr><th>Region</th><th className="num">Teams</th><th className="num">At TI</th><th>Best team</th><th>Best TI finish</th></tr></thead><tbody>
          {Object.entries(REGION).map(([r, full]) => { const ts = standings.filter((t) => t.region === r), ti = L.teams.filter((t) => t.region === r && t.place), best = ti.sort((a, b) => parseInt(a.place!) - parseInt(b.place!))[0];
            return <tr key={r}><td className="wide"><b>{r}</b> <span className="mut">{full}</span></td><td data-l="Teams" className="num">{ts.length}</td><td data-l="At TI" className="num">{ti.length}</td><td data-l="Best team">{ts[0] ? <TN i={ts[0].id} size={16} /> : "–"}</td><td data-l="Best TI finish">{best ? <>{ord(best.place!)}, <TN i={best.id} size={16} /></> : <span className="mut">–</span>}</td></tr>; })}
        </tbody></table></Scroll>
        <h2>Awards</h2>
        <Scroll><table className="rt"><tbody>{L.awards.map(([what, p, why]) => <tr key={what}><td className="wide mut small" style={{ textTransform: "uppercase", letterSpacing: ".06em" }}>{what}</td><td>{p < 0 ? <b>{why.split(",")[0]}</b> : <><PN i={p} /> <span className="mut">{POS[P(p).pos - 1]}{P(p).teams.length ? `, ${T(P(p).teams[P(p).teams.length - 1]).name}` : ""}</span></>}</td><td className="mut">{why}</td></tr>)}</tbody></table></Scroll>
        <h2>Records</h2>
        {G ? <Scroll><table className="rt"><tbody>
          {L.records.upsets.slice(0, 3).map(([i, ch]) => <tr key={"u" + i}><td>Upset</td><td><GL i={i}>{T(win(G[i])).name} beat {T(lose(G[i])).name}</GL></td><td className="mut">{Math.round(ch * 100)}% chance before the game</td></tr>)}
          {L.records.comebacks.slice(0, 3).map(([i, gold]) => <tr key={"c" + i}><td>Comeback</td><td><GL i={i}>{T(win(G[i])).name} over {T(lose(G[i])).name}</GL></td><td className="mut">won from {(gold / 1000).toFixed(1)}k gold down</td></tr>)}
          <tr><td>Longest game</td><td><GL i={L.records.longest[0]}>{T(G[L.records.longest[0]][0]).name} vs {T(G[L.records.longest[0]][1]).name}</GL></td><td className="mut">{clock(G[L.records.longest[0]][3])}</td></tr>
          <tr><td>Fastest win</td><td><GL i={L.records.fastest[0]}>{T(win(G[L.records.fastest[0]])).name} over {T(lose(G[L.records.fastest[0]])).name}</GL></td><td className="mut">{clock(G[L.records.fastest[0]][3])}</td></tr>
          <tr><td>Most kills</td><td><GL i={L.records.bloodiest[0]}>{T(G[L.records.bloodiest[0]][0]).name} vs {T(G[L.records.bloodiest[0]][1]).name}</GL></td><td className="mut">{G[L.records.bloodiest[0]][4] + G[L.records.bloodiest[0]][5]} kills</td></tr>
        </tbody></table></Scroll> : <p className="mut">Loading games…</p>}
        <details style={{ marginTop: 24 }}><summary style={{ cursor: "pointer" }}><b>Season log</b> <span className="mut small">{L.news.length} entries, in order</span></summary>
        <ol style={{ listStyle: "none", padding: 0 }}>{L.news.map(([when, what], i) => <li key={i} className="tl"><span className="mut small">{when}</span><span>{what}</span></li>)}</ol></details>
      </>)}

      {tab === "News" && (() => {
        const stages = [...new Set(L.reports.map((r) => r[0]))], cats = [...new Set(L.reports.map((r) => r[4] ?? "Results"))];
        const feat = L.reports.filter((r) => r[4] === "Champions" || (r[4] === "Scandal" && r[1].includes("banned")) || r[1].startsWith("No more league") || r[1].startsWith("The scene contracts"));
        const list = L.reports.filter((r) => (nStage === "All" || r[0] === nStage) && (nCat === "All" || (r[4] ?? "Results") === nCat) && !(nStage === "All" && nCat === "All" && feat.includes(r)));
        return (<>
          <style>{NEWSCSS}</style>
          <h2>Season {sn} news</h2>
          <p className="mut small" style={{ margin: "0 0 8px" }}>{L.reports.length} reports. Every one comes from something that happened in the simulated games, transfers and offseason.</p>
          {nStage === "All" && nCat === "All" && feat.map((r, i) => <NewsCard key={i} r={r} feat />)}
          <div className="nf-chips" role="group" aria-label="When">{["All", ...stages].map((x) => <button key={x} className="nf-chip" aria-pressed={nStage === x} onClick={() => setNStage(x)}>{x}{x !== "All" ? ` · ${L.reports.filter((r) => r[0] === x).length}` : ""}</button>)}</div>
          <div className="nf-chips" role="group" aria-label="Topic">{["All", ...cats].map((x) => <button key={x} className="nf-chip" aria-pressed={nCat === x} onClick={() => setNCat(x)} style={x !== "All" ? { borderColor: nCat === x ? CAT[x] : undefined } : undefined}>
            {x !== "All" && <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 9, background: CAT[x], marginRight: 6 }} />}{x}</button>)}</div>
          {(nStage === "All" ? stages : [nStage]).map((st) => { const l = list.filter((r) => r[0] === st); return l.length ? <section key={st}><div className="nf-stage">{st}</div><News l={l} /></section> : null; })}
          {!list.length && <p className="mut">No reports match.</p>}
        </>); })()}

      {tab === "The International" && (<>
        <h2>Final placements</h2>
        <Scroll><table className="rt"><thead><tr><th>Place</th><th>Team</th><th className="num">Prize</th><th>Route</th></tr></thead><tbody>
          {Object.entries(L.prize).map(([p, share]) => L.teams.filter((t) => t.place === p).map((t) => <tr key={t.id}><td style={{ fontWeight: 800 }}>{ord(p)}</td><td><TN i={t.id} /><RegionTag r={t.region} /></td><td data-l="Prize" className="num">${Math.round((L.pool * share) / 100).toLocaleString("en")}</td><td data-l="Route" className="mut">{t.ti === "Invited" ? (circ ? `Invited (#${t.rank} in circuit points)` : `Invited (season #${t.rank})`) : circ ? `${REGION[t.region]} qualifier` : "Last chance qualifier"}</td></tr>))}
        </tbody></table></Scroll>
        <h2>Main event</h2><Rounds stage={4} />
        <h2>Group stage</h2>
        <p className="mut small">Each pair plays a best of 2: two points for a 2–0, one each for a 1–1. The top four start in the upper bracket, the bottom four in the lower bracket.</p>
        <div className="gcols">{L.groups.map((grp, gi) => (
          <Scroll><table key={gi}><thead><tr><th>Group {"AB"[gi]}</th><th className="num">Points</th></tr></thead><tbody>
            {grp.map(([t, pts], k) => <tr key={t} style={k === 3 ? { borderBottom: "2px solid var(--acc)" } : undefined}><td><TN i={t} /></td><td className="num">{pts}</td></tr>)}</tbody></table></Scroll>))}</div>
        <details style={{ margin: "10px 0" }}><summary>All group stage series</summary><Rounds stage={3} /></details>
        {circ ? <><h2>Regional TI qualifiers</h2>
          <p className="mut small">{L.events!.length > 8 ? `The top eight in circuit points after event ${(L.tiq_after ?? 7) + 1} are invited. The other eight places go through double-elimination qualifiers for the top eight teams left in each region (${Object.entries(L.tiq_slots ?? {}).map(([r, k]) => `${r} ${k}`).join(", ")}; Middle East and South Asia teams play in Western Europe), as in June 2025. Three more events follow before TI.` : `The top eight in circuit points are invited. The next eight places go through closed qualifiers for the top eight teams left in each region (${Object.entries(L.tiq_slots ?? {}).map(([r, k]) => `${r} ${k}`).join(", ")}): best of 3, with best-of-5 deciding series.`}</p>
          <Rounds list={L.series.filter((s) => s.ev === (L.tiq_ev ?? 8))} /></> : <><h2>Last chance qualifier</h2>
        <p className="mut small">Season places 13 to 28 play two best-of-3 rounds; the four teams that win both go to TI.</p>
        <Rounds stage={2} /></>}
      </>)}

      {tab === "Circuit" && circ && L.events && (ev == null ? (<>
        <h2>The circuit</h2>
        {L.events.length > 8 ? <p className="mut small" style={{ maxWidth: 760 }}>This season copies the real 2024–25 calendar, from TI 2024 to TI 2025: {L.events.length} tier 1 events from different organisers, {L.teams_n} teams after 25 organisations folded. Event names are invented; each card says which real event it copies, with its prize pool, size and format (Swiss into a double-elimination playoff, or two groups into one). Each event invites the top of the circuit points ranking and fills the rest through regional closed qualifiers. TI invites and qualifiers happen in June, after event {(L.tiq_after ?? 11) + 1}; three more events follow before TI.</p> :
        <p className="mut small" style={{ maxWidth: 760 }}>No league this season. Eight events run by different organisers lead to TI: four majors ($1,000,000, 16 teams) and four minors ($250,000, 12 teams, for teams outside the top 12). Each one invites the top of the circuit points ranking and fills the rest through closed qualifiers in all seven regions. The minor winner gets an invite to the next major. After the eighth event the top eight in points go straight to TI.</p>}
        <div className="evg">{L.events.map((x, e) => [e === (L.tw_after ?? 3) + 1 && <div key="tw" className="evbreak">Transfer window</div>, L.events!.length > 8 && e === (L.tiq_after ?? 7) + 1 && <div key="tq" className="evbreak">TI invites and regional TI qualifiers</div>,
          <button key={e} className="card evc" onClick={() => { setEv(e); toTop(); }} style={{ ...btn, padding: "12px 14px", borderLeft: `3px solid ${TIER[x.tier]}` }}>
            <span className="tr" style={{ color: TIER[x.tier] }}>{x.tier} · {x.city} · {usd(x.pool)}</span>
            <b style={{ fontSize: 17 }}>{x.name}</b>{x.real && <span className="mut small" style={{ marginTop: -4 }}>Copies {x.real}</span>}
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Logo t={T(x.winner)} size={26} /><span><b>{T(x.winner).name}</b><br /><span className="mut small">{x.score[0]}–{x.score[1]} over {T(x.runner).name}</span></span></span>
          </button>])}
          <div className="evbreak">{L.events.length > 8 ? "The International" : "TI qualifiers, then The International"}</div></div>
        <h2>Circuit points</h2>
        <p className="small">Region: {["All", ...Object.keys(REGION)].map((r) => <button key={r} onClick={() => setRegion(r)} style={{ ...btn, marginRight: 10, color: region === r ? "var(--acc)" : "var(--mut)", fontWeight: region === r ? 700 : 400 }}>{r}</button>)}</p>
        <Scroll><table className="rt"><thead><tr><th>#</th><th>Team</th><th className="num">Points</th><th>Best result</th><th className="num">Events</th><th className="num">Games</th><th>TI</th></tr></thead><tbody>
          {standings.filter((t) => region === "All" || t.region === region).map((t) => { const best = [...(t.events ?? [])].sort((a, b) => parseInt(a[1]) - parseInt(b[1]) || (L.events![a[0]].tier === "Major" ? -1 : 1))[0], r = rec(t);
            return <tr key={t.id} style={t.rank === 8 && region === "All" ? { borderBottom: "2px solid var(--acc)" } : undefined}><td className="num">{t.rank}</td><td className="wide"><TN i={t.id} /><RegionTag r={t.region} /></td><td data-l="Points" className="num"><b>{t.cp}</b></td>
              <td data-l="Best result">{best ? <>{ord(best[1])} <button style={{ ...btn, color: "var(--acc)" }} onClick={() => { setEv(best[0]); toTop(); }}>{L.events![best[0]].name}</button></> : <span className="mut">–</span>}</td>
              <td data-l="Events" className="num">{t.events?.length ?? 0}</td><td data-l="Games" className="num">{r ? `${r[0]}–${r[1]}` : "–"}</td>
              <td data-l="TI" className="small">{t.place ? `${ord(t.place)} at TI` : t.ti === "LCQ" ? <span className="mut">Out in qualifier</span> : ""}</td></tr>; })}
        </tbody></table></Scroll>
        <p className="mut small">{L.events.length > 8 ? `Final ranking after all ${L.events.length} events. The TI invites went to the top eight after event ${(L.tiq_after ?? 11) + 1}.` : "The top eight are invited to TI."} Ties on points go to the better game win rate. A team that folded at the transfer window keeps its first-half points under its old name.</p>
      </>) : (() => { const x = L.events[ev], sr = L.series.filter((s) => s.ev === ev), main = sr.filter((s) => s.stage >= 5), quals = sr.filter((s) => s.stage === 2);
        const order = Object.keys(x.points), placed = Object.entries(x.place).sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1]));
        return (<div>
          <button style={{ ...btn, color: "var(--acc)" }} onClick={() => setEv(null)}>← All events</button>
          <div className="card champ" style={{ borderLeft: `4px solid ${TIER[x.tier]}` }}><Logo t={T(x.winner)} size={56} />
            <div style={{ minWidth: 0 }}><div className="small" style={{ color: TIER[x.tier], fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase" }}>{x.tier} · event {ev + 1} of {L.events.length} · {x.city} · {usd(x.pool)}</div>
              <div style={{ fontSize: 24, fontWeight: 800 }}>{x.name}</div>{x.real && <div className="mut small">Copies the format of {x.real}</div>}
              <div className="mut">Won by <TN i={x.winner} size={16} />, {x.score[0]}–{x.score[1]} over {T(x.runner).name}{x.lb_run ? " from the lower bracket" : ""}</div></div></div>
          <h2>Placements</h2>
          <Scroll><table className="rt"><thead><tr><th>Place</th><th>Team</th><th>Route</th><th className="num">Points</th><th className="num">Prize</th></tr></thead><tbody>
            {placed.map(([t, p]) => <tr key={t}><td style={{ fontWeight: 800 }}>{ord(p)}</td><td className="wide"><TN i={+t} /><RegionTag r={T(+t).region} /></td><td data-l="Route" className="mut">{x.invited.includes(+t) ? "Invited" : `${x.real && T(+t).region === "MESWA" ? "WEU" : T(+t).region} qualifier`}</td>
              <td data-l="Points" className="num">{x.points[p]}</td><td data-l="Prize" className="num">{usd((x.pool * x.prize[p]) / 100)}</td></tr>)}
          </tbody></table></Scroll>
          <h2>Playoffs</h2>
          <Rounds list={main.filter((s) => !s.round.includes("Swiss") && !s.round.includes("Group"))} />
          {x.swiss && <><h2>Swiss stage</h2>
            <p className="mut small">16 teams, best of 3. Teams on the same record meet; three wins go through to the playoffs, three losses go home.</p>
            <Scroll><table className="rt"><thead><tr><th>Team</th><th className="num">Record</th><th>Result</th></tr></thead><tbody>
              {x.swiss.map(([t, w, l]) => <tr key={t}><td className="wide"><TN i={t} /></td><td data-l="Record" className="num"><b>{w}–{l}</b></td><td data-l="Result" className={w === 3 ? "" : "mut"}>{w === 3 ? "Playoffs" : "Out"}</td></tr>)}
            </tbody></table></Scroll>
            <details style={{ margin: "10px 0" }}><summary>All Swiss series</summary><Rounds list={main.filter((s) => s.round.includes("Swiss"))} /></details></>}
          {x.groups && <><h2>Group stage</h2>
            <p className="mut small">{x.real ? `Two groups of ${x.groups[0].length}, every pair plays a best of 2. The top four of each group go to the double-elimination playoffs.` : "Two groups of six, every pair plays a best of 2. The top two of each group play the semifinals."}</p>
            <div className="gcols">{x.groups.map((grp, gi) => <Scroll key={gi}><table><thead><tr><th>Group {"AB"[gi]}</th><th className="num">Points</th></tr></thead><tbody>
              {grp.map(([t, pts], k) => <tr key={t} style={k === (x.real ? 3 : 1) ? { borderBottom: "2px solid var(--acc)" } : undefined}><td><TN i={t} /></td><td className="num">{pts}</td></tr>)}</tbody></table></Scroll>)}</div>
            <details style={{ margin: "10px 0" }}><summary>All group series</summary><Rounds list={main.filter((s) => s.round.includes("Group"))} /></details></>}
          <h2>Regional qualifiers</h2>
          <p className="mut small">Closed qualifiers, best of 3: six teams from each region by circuit points and two from the open qualifier, for {Object.keys(x.quals).length} regions. {x.real ? `The top ${x.invited.length} in circuit points are invited; Middle East and South Asia teams play in the Western European qualifier.` : x.tier === "Minor" ? "Teams in the top 12 skip minors." : "The top six and the last minor's winner are invited."}</p>
          <details><summary>All qualifier series</summary><Rounds list={quals} /></details>
          <p style={{ marginTop: 16 }}>{ev > 0 && <button style={{ ...btn, color: "var(--acc)", marginRight: 16 }} onClick={() => { setEv(ev - 1); toTop(); }}>← {L.events[ev - 1].name}</button>}{ev < L.events.length - 1 && <button style={{ ...btn, color: "var(--acc)" }} onClick={() => { setEv(ev + 1); toTop(); }}>{L.events[ev + 1].name} →</button>}</p>
        </div>); })())}

      {tab === "Standings" && (<>
        <h2>Season standings</h2>
        <p className="small">Region: {["All", ...Object.keys(REGION)].map((r) => <button key={r} onClick={() => setRegion(r)} style={{ ...btn, marginRight: 10, color: region === r ? "var(--acc)" : "var(--mut)", fontWeight: region === r ? 700 : 400 }}>{r}</button>)}</p>
        <Scroll><table><thead><tr><th>#</th><th>Team</th><th>Style</th><th className="num">Split 1</th><th className="num">Split 2</th><th className="num">Season</th><th>TI</th></tr></thead><tbody>
          {standings.filter((t) => region === "All" || t.region === region).map((t) => { const [a, b] = t.split!; return (
            <tr key={t.id} style={t.rank === 12 || t.rank === 28 ? { borderBottom: "2px solid var(--acc)" } : undefined}><td>{t.rank}</td><td><TN i={t.id} /><RegionTag r={t.region} />{L.teams.some((o) => o.slot === t.slot && o.id !== t.id) && <span className="mut small"> (bought slot)</span>}</td>
              <td className="mut">{t.style}</td><td className="num">{a}–{99 - a}</td><td className="num">{b}–{99 - b}</td><td className="num"><b>{a + b}–{198 - a - b}</b></td>
              <td className="small">{t.place ? `${ord(t.place)} at TI` : t.ti === "LCQ" ? <span className="mut">Out in LCQ</span> : ""}</td></tr>); })}
        </tbody></table></Scroll>
        <p className="mut small">Top 12 are invited to TI; 13th to 28th play the last chance qualifier. A slot bought at the transfer window keeps its Split 1 record.</p>
      </>)}

      {tab === "Teams" && (team == null ? (
        <><input className="simsearch" type="search" placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search teams" style={{ marginBottom: 10 }} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 8 }}>
          {[...L.teams].filter((t) => !q || (t.name + " " + t.tag).toLowerCase().includes(q.toLowerCase())).sort((a, b) => (a.active ? a.rank ?? 999 : 1000 + a.id) - (b.active ? b.rank ?? 999 : 1000 + b.id)).map((t) => <button key={t.id} className="card" onClick={() => setTeam(t.id)} style={{ ...btn, padding: 10, display: "flex", gap: 10, alignItems: "center", opacity: t.active ? 1 : 0.55 }}><Logo t={t} size={34} /><span><b>{t.name}</b><br /><span className="mut small">{t.region} · {t.active ? `#${t.rank} · ${t.style}` : circ ? "Folded" : "Not in the league"}</span></span></button>)}
        </div></>) : (() => { const t = T(team), d = t.tend, before = t.rosters[0] ?? [];
        return (
          <div>
            <button style={{ ...btn, color: "var(--acc)" }} onClick={() => setTeam(null)}>← All teams</button>
            <style>{WIKI}</style>
            <h2 style={{ marginTop: 10 }}>{t.name}</h2>
            <div className="card infobox">
              <div style={{ textAlign: "center", margin: "4px 0 8px" }}><Logo t={t} size={96} /><div style={{ fontWeight: 800, marginTop: 4 }}>{t.name}</div></div>
              <table><tbody>
                <tr><td>Tag</td><td>{t.tag}</td></tr><tr><td>Region</td><td>{REGION[t.region]}</td></tr><tr><td>Founded</td><td>{t.founded}</td></tr>
                <tr><td>Status</td><td>{t.active ? "Active" : "Disbanded"}</td></tr><tr><td>Playstyle</td><td>{t.style}</td></tr>
                <tr><td>Coach</td><td>{t.coach.length ? CN(t.coach[t.coach.length - 1]).name : "–"}</td></tr>
                {t.coach.length > 1 && <tr><td>Former coaches</td><td>{t.coach.slice(0, -1).map((c) => CN(c).name).join(", ")}</td></tr>}
                <tr><td>Season</td><td>{t.active ? `#${t.rank}${circ ? ` (${t.cp} pts)` : ""}, ${rec(t)?.join("–")}` : "–"}</td></tr>
                <tr><td>The International</td><td>{t.place ? `${ord(t.place)} place` : t.ti === "LCQ" ? (circ ? "Out in the TI qualifier" : "Out in the last chance qualifier") : "Did not qualify"}</td></tr>
                <tr><td>Earnings</td><td>{usd(t.earn)}{sn > 1 && t.earn_season && t.earn_season !== t.earn ? <span className="mut"> ({usd(t.earn_season)} this season)</span> : ""}</td></tr>
              </tbody></table>
            </div>
            <p><b>{t.name}</b> ({t.tag}) {t.active ? "is" : "was"} a Dota 2 team from {REGION[t.region]}, founded in {t.founded}. They play a {t.style.toLowerCase()} game: {L.styles[t.style].blurb.replace(/\.$/, "").toLowerCase()}.
              {t.active ? (circ ? ` They finished the circuit ${ord(String(t.rank))} with ${t.cp} points and a ${rec(t)?.join("–")} record in games` : ` They finished the season ${ord(String(t.rank))} with a ${rec(t)?.join("–")} record`) : circ ? " The organisation folded at the transfer window" : " The organisation sold its league slot at the transfer window"}{t.place ? ` and placed ${ord(t.place)} at The International` : t.ti === "LCQ" ? `, but went out in the ${circ ? "TI" : "last chance"} qualifier` : ""}.
              {t.coach.length ? ` ${t.coach.length > 1 ? "Their coach since the transfer window" : "Their coach"} is ${CN(t.coach[t.coach.length - 1]).name} (${CN(t.coach[t.coach.length - 1]).real}), a ${CN(t.coach[t.coach.length - 1]).past}.` : ""}</p>
            {L.bans.some((b) => b.team === t.id) && <div className="card ban" style={{ cursor: "default", margin: "10px 0" }}><b>Integrity case.</b> {L.bans.filter((b) => b.team === t.id).map((b, i) => <span key={i}>{i ? " " : ""}<PN i={b.player} /> was banned for {b.years} years for match fixing{b.season && b.season !== sn ? ` in Season ${b.season}` : ""}.</span>)} The organisation released the players.</div>}
            {circ && (t.events?.length ?? 0) > 0 && <><h2>Circuit results</h2><Scroll><table className="rt"><thead><tr><th>Event</th><th>Tier</th><th>Place</th><th className="num">Points</th><th className="num">Prize</th></tr></thead><tbody>
              {t.events!.map(([e, p]) => { const x = L.events![e]; return <tr key={e}><td className="wide"><button style={{ ...btn, color: "var(--acc)", fontWeight: 700 }} onClick={() => { setEv(e); setTab("Circuit"); toTop(); }}>{x.name}</button></td>
                <td data-l="Tier" style={{ color: TIER[x.tier] }}>{x.tier}</td><td data-l="Place" style={{ fontWeight: p === "1" ? 800 : 400 }}>{ord(p)}</td><td data-l="Points" className="num">{x.points[p]}</td><td data-l="Prize" className="num">{usd((x.pool * x.prize[p]) / 100)}</td></tr>; })}
            </tbody></table></Scroll></>}
            {(t.past?.filter((x) => x.season !== sn).length ?? 0) > 0 && <><h2>Seasons</h2><Scroll><table className="rt"><thead><tr><th>Season</th><th className="num">Rank</th><th className="num">Record</th><th>The International</th><th>Coach</th></tr></thead><tbody>
              {[...t.past!.filter((x) => x.season !== sn), ...(t.active ? [{ season: sn, rank: t.rank, place: t.place, record: rec(t), coach: t.coach[t.coach.length - 1] }] : [])].map((x) => <tr key={x.season}><td className="wide"><b>Season {x.season}</b></td><td data-l="Rank" className="num">{x.rank ? `#${x.rank}` : "–"}</td>
                <td data-l="Record" className="num">{x.record ? `${x.record[0]}–${x.record[1]}` : "–"}</td><td data-l="The International">{x.place ? `${ord(x.place)} place` : <span className="mut">–</span>}</td><td data-l="Coach" className="mut">{CN(x.coach)?.name}</td></tr>)}
            </tbody></table></Scroll></>}
            <h2>{sn > 1 ? `Season ${sn} headlines` : "History"}</h2>
            {L.reports.some((r) => r[3].t.includes(t.id)) ? <News l={L.reports.filter((r) => r[3].t.includes(t.id))} /> : <p className="mut">A quiet season: no headlines.</p>}
            <div style={{ clear: "both" }} />
            <h2>Roster</h2>
            <Scroll><table className="rt"><thead><tr><th>Role</th><th>Player</th><th className="num">Age</th><th className="num">KDA</th><th>Signature</th><th>Change</th></tr></thead><tbody>
              {(t.active ? t.roster : before).map((p, k) => <tr key={p}><td className="mut">{POS[k]}</td><td><PN i={p} /></td><td data-l="Age" className="num">{P(p).age}</td><td data-l="KDA" className="num">{P(p).kda}</td><td data-l="Signature"><Hi h={P(p).sig} /> {nm(P(p).sig)}</td>
                <td className="small mut">{t.active && before[k] != null && before[k] !== p ? <>replaced <PN i={before[k]} /></> : ""}</td></tr>)}
            </tbody></table></Scroll>
            {t.active && before.some((p) => !t.roster.includes(p)) && <><h3>Former players</h3>
              <Scroll><table><thead><tr><th>Role</th><th>Player</th><th>Now</th></tr></thead><tbody>
                {before.filter((p) => !t.roster.includes(p)).map((p) => { const q = P(p); return <tr key={p}><td>{POS[q.pos - 1]}</td><td><PN i={p} /></td>
                  <td>{q.status === "team" && q.team != null ? <TN i={q.team} size={16} /> : <span className={q.status === "banned" ? "dire" : "mut"}>{STATUS[q.status]}</span>}</td></tr>; })}
              </tbody></table></Scroll></>}
            <h2>Tendencies</h2>
            <div className="gcols"><Scroll><table><tbody>
              <tr><td>Win rate</td><td className="num">{pct(d.win)}</td></tr><tr><td>Average game</td><td className="num">{d.min} min</td></tr>
              <tr><td>Win rate, games under 35 min</td><td className="num">{pct(d.early_win)}</td></tr><tr><td>Win rate, games over 45 min</td><td className="num">{pct(d.late_win)}</td></tr>
              <tr><td>Radiant / Dire</td><td className="num">{pct(d.radiant_win)} / {pct(d.dire_win)}</td></tr><tr><td>With first pick</td><td className="num">{pct(d.first_pick_win)}</td></tr>
              <tr><td>Comebacks (won from 5k+ down)</td><td className="num">{d.comebacks}</td></tr><tr><td>Throws (lost from 10k+ up)</td><td className="num">{d.throws}</td></tr>
              <tr><td>Average first Roshan of their games</td><td className="num">{d.first_rosh ?? "–"} min</td></tr>
            </tbody></table></Scroll>
              <div><p className="mut small" style={{ margin: "0 0 4px" }}>Most picked</p>{d.picks.map(([h, n]) => <div key={h}><Hi h={h} /> {nm(h)} <span className="mut">{n}</span></div>)}
                <p className="mut small" style={{ margin: "10px 0 4px" }}>Their most common bans</p>{d.bans.map(([h, n]) => <div key={h}><Hi h={h} /> {nm(h)} <span className="mut">{n}</span></div>)}</div></div>
            <h2>Games</h2>
            {G ? (<details><summary>All {d.games} games</summary><Scroll><table className="small"><tbody>{G.map((x, i) => [x, i] as const).filter(([x]) => x[0] === team || x[1] === team).map(([x, i]) => {
              const side = x[0] === team ? 0 : 1, won = x[2] === side;
              return <tr key={i} onClick={() => setGame(i)} style={{ cursor: "pointer" }}><td className={won ? "rad" : "dire"}>{won ? "W" : "L"}</td><td>vs {T(side ? x[0] : x[1]).name}</td><td className="mut">{STAGE[x[14]]}{x[15] ? ` · ${x[15]}` : ""}</td><td><Heroes l={side ? x[7] : x[6]} /></td><td className="num">{clock(x[3])}</td></tr>; })}</tbody></table></Scroll></details>) : <p className="mut">Loading games…</p>}
          </div>); })())}

      {tab === "Players" && (player != null ? (() => { const p = P(player);
        return (
          <div>
            <button style={{ ...btn, color: "var(--acc)" }} onClick={() => setPlayer(null)}>← All players</button>
            <style>{WIKI}</style>
            <h2 style={{ marginTop: 10 }}>{p.name}</h2>
            <div className="card infobox">
              {p.team != null && <div style={{ textAlign: "center", margin: "4px 0 8px" }}><Logo t={T(p.team)} size={64} /></div>}
              <table><tbody>
                <tr><td>Status</td><td className={p.status === "banned" ? "dire" : undefined}><b>{STATUS[p.status]}</b>{p.ban ? ` (${p.ban.years} years{p.ban.active === false ? ", served" : ""})` : ""}</td></tr>
                <tr><td>Team</td><td>{p.team != null ? <TN i={p.team} size={16} /> : "–"}</td></tr>
                <tr><td>Role</td><td>{POS[p.pos - 1]}</td></tr><tr><td>Age</td><td>{p.age}</td></tr><tr><td>Region</td><td>{REGION[p.region]}</td></tr>
                <tr><td>Signature hero</td><td><Hi h={p.sig} s={18} /> {nm(p.sig)}</td></tr>
                <tr><td>Earnings</td><td>{usd(p.earn)}{sn > 1 && p.earn_season && p.earn_season !== p.earn ? <span className="mut"> ({usd(p.earn_season)} this season)</span> : ""}</td></tr>
                <tr><td>Teams</td><td>{p.teams.length ? p.teams.map((t, i) => <div key={i}><TN i={t} size={16} /></div>) : "–"}</td></tr>
              </tbody></table>
            </div>
            <p><b>{p.name}</b> {p.status === "retired" ? "is a retired" : p.status === "banned" ? "is a banned" : "is a"} {p.age}-year-old {POS[p.pos - 1].toLowerCase()} player from {REGION[p.region]}{p.status === "team" && p.team != null ? `, playing for ${T(p.team).name}` : p.status === "free" ? ", currently a free agent" : ""}.
              {" "}{p.agg > 0.66 ? "An aggressive player who takes fights and dies for them." : p.agg < 0.33 ? "A safe player who is rarely caught out." : ""} Best known for {nm(p.sig)}.</p>
            {p.ban && <div className={`card${p.ban.active === false ? "" : " ban"}`} style={{ cursor: "default", margin: "10px 0" }}><b>{p.ban.active === false ? "Served a match-fixing ban." : "Banned for match fixing."}</b> {p.name} was banned for {p.ban.years} years{p.ban.season && p.ban.season !== sn ? ` after Season ${p.ban.season}` : ""} following an integrity review of Split 2 games {T(p.ban.team).name} lost as clear favourites.{p.ban.active === false ? " The ban has run out." : ""}
              {p.ban.games.length > 0 && <div className="small" style={{ marginTop: 4 }}>Flagged games: {p.ban.games.map((gi, n) => <span key={gi} style={{ marginRight: 8 }}><GL i={gi}>{n + 1}</GL></span>)}</div>}</div>}
            <h2>Career</h2>
            <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>{p.career.map(([when, what], i) => <li key={i} style={{ display: "flex", gap: 12, padding: "4px 0", borderBottom: "1px solid var(--line)" }}><span className="mut small" style={{ width: 120, flex: "none" }}>{when}</span><span>{what}</span></li>)}</ol>
            {L.reports.some((r) => r[3].p.includes(p.id)) && <><h2>In the news</h2><News l={L.reports.filter((r) => r[3].p.includes(p.id))} /></>}
            <div style={{ clear: "both" }} />
            <h2>Season stats</h2>
            <Scroll><table><tbody>
              <tr><td>Games</td><td className="num">{p.games}</td></tr><tr><td>Win rate</td><td className="num">{pct(p.win)}</td></tr>
              <tr><td>Kills / deaths / assists per game</td><td className="num">{p.k} / {p.d} / {p.a}</td></tr><tr><td>KDA</td><td className="num">{p.kda}</td></tr>
              <tr><td>Tendency</td><td className="num">{p.agg > 0.66 ? "Aggressive: takes fights, dies for them" : p.agg < 0.33 ? "Safe: rarely caught, fewer kills" : "Balanced"}</td></tr>
              <tr><td>Heroes played</td><td className="num">{p.pool}</td></tr>
              <tr><td>Signature hero</td><td className="num"><Hi h={p.sig} /> {nm(p.sig)}</td></tr>
              {p.best && <tr><td>Best hero (8+ games)</td><td className="num"><Hi h={p.best[0]} /> {nm(p.best[0])}, {pct(p.best[2])} in {p.best[1]}</td></tr>}
            </tbody></table></Scroll>
            <p className="mut small" style={{ margin: "10px 0 4px" }}>Most played</p>
            {p.top.map(([h, n, w]) => <div key={h}><Hi h={h} /> {nm(h)} <span className="mut">{n} games, {pct(w)} wins</span></div>)}
          </div>); })() : (
        <><h2>Players</h2>
          <input className="simsearch" type="search" placeholder={who === "coaches" ? "Search coaches" : "Search players"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          <div className="nf-chips" style={{ marginTop: 8 }}><style>{NEWSCSS}</style>{([["top", "Top players"], ["free", "Free agents"], ["away", "Stepped away"], ["retired", "Retired"], ["banned", "Banned"], ["coaches", "Coaches"]] as const).map(([k, label]) => <button key={k} className="nf-chip" aria-pressed={who === k} onClick={() => setWho(k)}>{label}{k !== "top" ? ` · ${k === "coaches" ? L.coaches.length : L.players.filter((p) => p.status === k).length}` : ""}</button>)}</div>
          
          {who === "coaches" ? (<Scroll><table className="small rt"><thead><tr><th>Coach</th><th>Name</th><th className="num">Age</th><th>Region</th><th>Background</th><th>Teams</th><th>Note</th></tr></thead><tbody>
            {L.coaches.filter((c) => !q || (c.name + c.real).toLowerCase().includes(q.toLowerCase())).map((c) => <tr key={c.id}><td><b>{c.name}</b></td><td className="mut">{c.real}</td><td data-l="Age" className="num">{c.age}</td><td data-l="Region">{c.region}</td><td data-l="Background" className="mut">{c.past}</td>
              <td data-l="Teams">{c.teams.length ? c.teams.map((t, i) => <span key={i} style={{ whiteSpace: "nowrap" }}>{i ? " → " : ""}<TN i={t} size={16} /></span>) : <span className="mut">Without a team</span>}</td><td data-l="Note" className="mut">{c.note}</td></tr>)}
          </tbody></table></Scroll>) : (<>
          <Scroll><table className="small"><thead><tr><th>Player</th><th>Team</th><th>Role</th><th className="num">Age</th><th className="num">Games</th><th className="num">Win</th><th className="num">K/D/A</th><th className="num">KDA</th><th className="num">Earnings</th><th>Signature</th></tr></thead><tbody>
            {(q ? L.players.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) && (who === "top" || p.status === who)) : who === "top" ? L.players.filter((p) => p.games >= (circ ? 30 : 60)).sort((a, b) => b.win * 3 + b.kda / 4 - (a.win * 3 + a.kda / 4)).slice(0, 150) : L.players.filter((p) => p.status === who).sort((a, b) => b.skill - a.skill)).slice(0, 300).map((p) => <tr key={p.id}><td><PN i={p.id} /></td>
              <td>{p.team != null ? <TN i={p.team} size={16} /> : <span className={p.status === "banned" ? "dire" : "mut"}>{STATUS[p.status]}</span>}</td>
              <td className="mut">{POS[p.pos - 1]}</td><td className="num">{p.age}</td><td className="num">{p.games}</td><td className="num">{pct(p.win)}</td><td className="num">{p.k}/{p.d}/{p.a}</td><td className="num">{p.kda}</td><td className="num">{usd(p.earn)}</td><td><Hi h={p.sig} s={20} /></td></tr>)}
          </tbody></table></Scroll><p className="mut small">{who === "top" ? `The 150 strongest players with ${circ ? 30 : 60} or more games.` : who === "free" ? "Players without a team at the end of the season, strongest first." : who === "retired" ? "Players who have retired." : who === "away" ? "Players taking a break: burnout, streaming, an analyst desk, personal reasons. Some come back the next season." : "Players banned after the season's integrity review."} Click a name for their wiki page.</p></>)}</>))}

      {tab === "Transfers" && (<>
        <style>{NEWSCSS}</style>
        <input className="simsearch" type="search" placeholder="Search a player or team" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search moves" />
        <div className="nf-chips" style={{ margin: "8px 0 12px" }}>{([["all", "All moves"], ["sign", "Signings"], ["transfer", "Buyouts"], ["release", "Releases"], ["retire", "Retirements"], ["step away", "Stepped away"], ["new team", "New teams"]] as const).map(([k, label]) =>
          <button key={k} className="nf-chip" aria-pressed={mk === k} onClick={() => setMk(k)}>{k !== "all" && <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 9, background: KIND[k], marginRight: 6 }} />}{label}</button>)}</div>
        {L.offseason && L.offseason.length > 0 && <details open={!!q || mk !== "all"} style={{ margin: "0 0 14px" }}><summary style={{ cursor: "pointer" }}><b>Offseason, after Season {sn - 1}</b> <span className="mut small">{L.offseason.length} moves: retirements, relegation, the rookie class and the post-TI shuffle</span></summary>
          <Moves l={L.offseason} first="Rookie" /></details>}
        <h2>{circ ? `Transfer window, after event ${(L.tw_after ?? 3) + 1}` : "Transfer window, between Split 1 and Split 2"}</h2>
        <Moves l={L.moves} first="Academy" />
      </>)}

      {tab === "Model" && (<>
        <h2>Is it faithful to the game?</h2>
        <p>The model was tuned until its league games matched our real 7.42a games on the numbers below. It decides who wins, how long it takes and roughly how; it does not play out individual fights.
          Drafts follow the 7.42 captain&apos;s mode order, with picks and bans weighed by hero strength, synergy, counters, the team&apos;s style and each player&apos;s hero pool.
          Teams get stronger or weaker as players improve, age, change teams and build chemistry.</p>
        <Scroll><table><thead><tr><th></th><th className="num">Simulated</th><th className="num">Real pro</th><th className="num">Real, all ranks</th></tr></thead><tbody>
          {([["Games", "games", (v: number) => v.toLocaleString("en")], ["Median length (min)", "dur_med"], ["Shortest 10% under (min)", "dur_p10"], ["Longest 10% over (min)", "dur_p90"], ["Kills per game", "kills"],
            ["Radiant win rate", "radiant_win", (v: number) => `${(v * 100).toFixed(1)}%`], ["Median gold lead at 20 min", "lead20", (v: number) => `${(v / 1000).toFixed(1)}k`], ["First Roshan (min)", "first_rosh"]] as [string, keyof Stat, ((v: number) => string)?][])
            .map(([label, k, f]) => <tr key={k}><td>{label}</td>{[c.sim, c.real_pro, c.real_all].map((s, i) => <td key={i} className="num">{s[k] == null ? "–" : f ? f(s[k] as number) : s[k]}</td>)}</tr>)}
        </tbody></table></Scroll>
        <h2>Playstyles</h2>
        <Scroll><table className="rt"><thead><tr><th>Style</th><th>How they play</th><th className="num">Win rate</th><th className="num">Avg length</th><th className="num">Kills/game</th></tr></thead><tbody>
          {Object.entries(L.styles).map(([k, s]) => <tr key={k}><td className="wide"><b>{k}</b></td><td className="wide mut">{s.blurb}</td><td data-l="Win rate" className="num">{(s.win * 100).toFixed(1)}%</td><td data-l="Avg length" className="num">{s.min} min</td><td data-l="Kills/game" className="num">{s.kills}</td></tr>)}
        </tbody></table></Scroll>
        <h2>Hero meta in the simulation</h2>
        <Scroll><table><thead><tr><th>Hero</th><th className="num">Picks</th><th className="num">Win rate</th><th className="num">Bans</th><th>Power curve</th></tr></thead><tbody>
          {L.hero_meta.slice(0, 25).map(([h, p, w, b, late]) => <tr key={h}><td><Hi h={h} s={22} /> {nm(h)}</td><td className="num">{p}</td><td className="num">{(w * 100).toFixed(1)}%</td><td className="num">{b}</td><td className="mut">{late > 0.7 ? "Late game" : late < -0.7 ? "Early game" : "Even"}</td></tr>)}
        </tbody></table></Scroll>
      </>)}

      <p className="mut small" style={{ marginTop: 24 }}>Every team, player, logo and game on this page is invented; no real players or teams are represented. Run <code>python3 pipeline/sim_league.py --seed N</code> for a different season.</p>
    </>
  );
}
