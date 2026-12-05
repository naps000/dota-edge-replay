"use client";
// Plays one simulated TI game on the replay viewer: /model-training/watch/?g=<game index>
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import ReplayViewer from "@/components/ReplayViewer";
import SimDraft from "@/components/SimDraft";
import { loadCreeps, loadMatch } from "@/lib/load";
import { buildSimMatch, type SimGame } from "@/lib/simReplay";
import type { MatchSummary } from "@/lib/types";

type League = { heroes: string[]; items: Record<string, string[]>; inames: string[]; teams: { name: string; tag: string }[]; names: Record<string, string> };

export default function SimWatch({ refSummary, heroIds, typical }: { refSummary: MatchSummary; heroIds: Record<string, string>; typical: Record<string, number> }) {
  const [state, setState] = useState<{ i: number; g: SimGame; L: League; casts: Record<string, number>; sn: number } | null>(null), [err, setErr] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), i = Number(q.get("g")), sn = Number(q.get("s")) || 1;
    Promise.all([`/data/sim/s${sn}/league.json`, `/data/sim/s${sn}/games.json`, "/data/cast-slots.json"].map((u) => fetch(u).then((r) => r.json()))).then(([L, G, casts]) => {
      const g = G[i] as SimGame | undefined;
      if (!g || g[14] < 3) { setErr("Only games from The International (groups and main event) can be watched."); return; }
      setState({ i, g, L, casts, sn });
    }).catch((e) => setErr(String(e)));
  }, []);
  const summary = useMemo<MatchSummary | null>(() => {
    if (!state) return null; const { g, L, i } = state, names: [string, string] = [L.teams[g[0]].name, L.teams[g[1]].name];
    return { match_id: `sim-s${state.sn}-${i}`, patch: "7.42a", start_time: 0, duration: g[3], radiant_win: g[2] === 0, radiant_score: g[4], dire_score: g[5], focus_slot: -1, tier: "pro", league: "Model training", teams: names,
      heroes: [...g[6], ...g[7]].map((h, s) => ({ name: `npc_dota_hero_${L.heroes[h]}`, team: (s < 5 ? 2 : 3) as 2 | 3 })) };
  }, [state]);
  const source = useMemo(() => state && summary ? { load: async () => {
    const [ref, refCreeps] = await Promise.all([loadMatch(refSummary), loadCreeps(refSummary).catch(() => null)]);
    return buildSimMatch(state.g, { id: summary.match_id, heroes: state.L.heroes, items: state.L.items, inames: state.L.inames, casts: state.casts, teams: summary.teams!, ref, refCreeps });
  } } : undefined, [state, summary, refSummary]);
  if (err) return <div className="prose"><p>{err}</p><p><Link href="/model-training/">Back to the season</Link></p></div>;
  if (!state || !summary || !source) return <p className="mut" style={{ padding: 20 }}>Building the replay…</p>;
  const { g } = state;
  return (
    <>
      <p className="small" style={{ margin: "10px 16px" }}><Link href={`/model-training/?s=${state.sn}`}>← Model training</Link> · <b>{summary.teams![0]} vs {summary.teams![1]}</b> · {typeof g[15] === "string" ? g[15] : ""} ·{" "}
        <span className="mut">a simulated game: the draft, kills, objectives, gold and result come from the model; hero movement and fights are generated to match them.</span></p>
      <ReplayViewer summary={summary} heroIds={heroIds} typical={typical} source={source} />
      <details className="card" style={{ margin: "12px 16px", cursor: "default" }}><summary style={{ cursor: "pointer" }}><b>Draft</b> <span className="mut small">picks and bans in captain&apos;s mode order</span></summary>
        <SimDraft seq={g[8]} radiantFirst={!!g[13]} radiant={state.L.teams[g[0]]} dire={state.L.teams[g[1]]} heroes={state.L.heroes} names={state.L.names} /></details>
    </>
  );
}
