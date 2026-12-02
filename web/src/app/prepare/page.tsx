import type { Metadata } from "next";
import { readSite } from "@/lib/site";
import Prepare from "@/components/Prepare";

export const metadata: Metadata = { title: "Prepare" };

export default function PreparePage() {
  const site = readSite();
  return (
    <div className="prose guide">
      <p className="step">Step 1 of 3</p>
      <h1>Prepare</h1>
      <p>Pick your role and the heroes you play. You get what is strong this patch and, for each of your heroes, the timings high-level
        players hit, when the hero is strongest, and who counters it.</p>
      <Prepare heroes={site.meta.heroes} bench={site.bench} />
    </div>
  );
}
