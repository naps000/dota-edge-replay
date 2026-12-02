import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readIndex } from "@/lib/index-data";
import ReplayViewer, { type Insight } from "@/components/ReplayViewer";
import { readSite } from "@/lib/site";

export const dynamicParams = false;
type Props = { params: Promise<{ id: string }> };

export function generateStaticParams() {
  return readIndex().matches.map((m) => ({ id: m.match_id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const m = readIndex().matches.find((x) => x.match_id === id);
  if (!m) return { title: `Match ${id}` };
  const proper = Object.fromEntries(readSite().meta.heroes.map((h) => [h.key, h.name]));
  const names = (m as any).heroes.map((h: any) => { const k = h.name.replace("npc_dota_hero_", ""); return proper[k] || k.replace(/_/g, " "); });
  const who = m.teams ? `${m.teams[0]} vs ${m.teams[1]}` : `${(m as any).bracket === "pro" ? "Pro" : (m as any).bracket === "personal" ? "Requested" : "Top-bracket"} match ${id}`;
  const description = `${who}, patch ${m.patch}: ${m.radiant_win ? "Radiant" : "Dire"} win ${m.radiant_score}-${m.dire_score} in ${Math.round(m.duration / 60)} minutes. ${names.slice(0, 5).join(", ")} against ${names.slice(5).join(", ")}. Watch it on a 2D map with fights, smokes, wards and the reasoning.`;
  return { title: `${who} replay`, description, openGraph: { title: `${who} · DOTA EDGE replay`, description, type: "article", url: "./", siteName: "DOTA EDGE", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] } };
}

export default async function MatchPage({ params }: Props) {
  const { id } = await params;
  const m = readIndex().matches.find((x) => x.match_id === id);
  if (!m) notFound();
  // timed guide notes for the ten heroes in their positions, shown while the replay plays
  const site = readSite(), roles = site.roles[id] || "";
  const insights: Insight[] = (m as any).heroes.flatMap((h: any, i: number) => {
    const per = site.notes[h.name.replace("npc_dota_hero_", "")] || {};
    return (per[roles[i]] || per["0"] || []) as Insight[];
  }).sort((a: Insight, b: Insight) => a[0] - b[0]);
  const title = m.teams ? `${m.teams[0]} vs ${m.teams[1]}` : `Match ${id}`;
  return <><h1 className="sr-only">{title} replay: {m.radiant_win ? "Radiant" : "Dire"} win {m.radiant_score}-{m.dire_score}, patch {m.patch}</h1><ReplayViewer summary={m} insights={insights} heroIds={(site as any).hero_ids || {}} roles={roles} typical={site.typical || {}} /></>;
}
