import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readIndex } from "@/lib/index-data";
import ReplayViewer from "@/components/ReplayViewer";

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
  return <ReplayViewer summary={m} />;
}
