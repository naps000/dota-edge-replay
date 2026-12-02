import type { Metadata } from "next";
import { readIndex } from "@/lib/index-data";
import { liteMatches, readSite } from "@/lib/site";
import Review from "@/components/Review";
import { readGuides } from "@/lib/guides";

export const metadata: Metadata = { title: "Review your Dota 2 match against Immortal players", description: "Paste a Dota 2 match ID. Your farm, item timings and deaths are compared with Immortal players on the same hero and role, with what they do differently and what to do instead." };

export default function ReviewPage() {
  const site = readSite() as any;
  const names = Object.fromEntries(site.meta.heroes.map((h: any) => [h.key, h.name]));
  // What high-level players do with each hero in each position, phase by phase: where they farm, how often they fight,
  // and the build order. The review turns a gap into "what they do instead" with it.
  const coach: Record<string, Record<string, any>> = {};
  for (const [key, g] of Object.entries(readGuides().heroes)) {
    for (const [role, r] of Object.entries(g.roles)) {
      const c = r.charts as any; if (!c) continue;
      (coach[key] ||= {})[role] = { zones: c.zones, inv: c.inv, items: (c.items || []).slice(0, 6).map((i: any) => [i.name, i.t, i.rate]) };
    }
  }
  return (
    <div className="prose guide">
      <p className="step">Step 2 of 3</p>
      <h1>Review your game</h1>
      <p>Paste a match ID and pick your hero. Your farm, items and deaths are compared with Immortal-bracket players on the same hero
        in the same position. For each gap you see what they do differently and what to do instead next game.</p>
      <Review coach={coach} heroIds={site.hero_ids || {}} names={names} replays={liteMatches(readIndex().matches, site.roles)} />
      <p className="mut small" style={{ marginTop: 28 }}>
        The match is fetched from OpenDota by your browser; nothing is sent to or stored on this site. Minute-by-minute numbers need OpenDota to
        have parsed the replay, which you can request here. Benchmarks are medians from Immortal games on the current patch where we have enough of them, otherwise Divine or pro games: a demanding
        yardstick on purpose, because the point is to show what the next level does differently. Positions are estimated from lanes and last hits.
      </p>
    </div>
  );
}
