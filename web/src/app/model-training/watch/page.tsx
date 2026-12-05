import type { Metadata } from "next";
import { readIndex } from "@/lib/index-data";
import { readSite } from "@/lib/site";
import SimWatch from "@/components/SimWatch";

export const metadata: Metadata = { title: "Watch a simulated TI game", description: "A game from the simulated model-training league, played back on the DOTA EDGE replay viewer in 2D and 3D." };

export default function Watch() {
  const site = readSite() as any, idx = readIndex().matches;
  // the map, buildings and creep waves are borrowed from one real pro replay
  const ref = idx.find((m) => m.match_id === "9116672064") ?? idx.find((m) => m.tier === "pro" && m.core && m.creeps) ?? idx.find((m) => m.core && m.creeps)!;
  return <SimWatch refSummary={ref} heroIds={site.hero_ids || {}} typical={site.typical || {}} />;
}
