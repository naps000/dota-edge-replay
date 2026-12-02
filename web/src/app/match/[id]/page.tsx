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
  return { title: m?.teams ? `${m.teams[0]} vs ${m.teams[1]}` : `Match ${id}` };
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
  return <ReplayViewer summary={m} insights={insights} heroIds={(site as any).hero_ids || {}} roles={roles} typical={site.typical || {}} />;
}
