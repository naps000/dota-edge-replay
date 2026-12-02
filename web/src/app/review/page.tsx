import type { Metadata } from "next";
import { readIndex } from "@/lib/index-data";
import { liteMatches, readSite } from "@/lib/site";
import Review from "@/components/Review";

export const metadata: Metadata = { title: "Review your game" };

export default function ReviewPage() {
  const site = readSite() as any;
  const names = Object.fromEntries(site.meta.heroes.map((h: any) => [h.key, h.name]));
  return (
    <div className="prose guide">
      <p className="step">Step 2 of 3</p>
      <h1>Review your game</h1>
      <p>Paste a match ID and pick your hero. Your farm, items and deaths are compared with high-level players on the same hero
        in the same position, and the biggest gaps are listed first.</p>
      <Review heroIds={site.hero_ids || {}} names={names} replays={liteMatches(readIndex().matches, site.roles)} />
      <p className="mut small" style={{ marginTop: 28 }}>
        The match is fetched from OpenDota by your browser; nothing is sent to or stored on this site. Minute-by-minute numbers need OpenDota to
        have parsed the replay, which you can request here. Benchmarks are medians from top-bracket and pro games on the current patch, so they are
        a demanding yardstick. Positions are estimated from lanes and last hits.
      </p>
    </div>
  );
}
