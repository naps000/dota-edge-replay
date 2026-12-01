import { notFound } from "next/navigation";
import { readIndex } from "@/lib/index-data";
import ReplayViewer from "@/components/ReplayViewer";

export const dynamicParams = false;

export function generateStaticParams() {
  return readIndex().matches.map((m) => ({ id: m.match_id }));
}

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = readIndex().matches.find((x) => x.match_id === id);
  if (!m) notFound();
  return <ReplayViewer summary={m} />;
}
