import type { Metadata } from "next";
import { readIndex } from "@/lib/index-data";
import { liteMatches, readSite } from "@/lib/site";
import MatchList from "@/components/MatchList";

export const metadata: Metadata = { title: "Dota 2 replays on a 2D map, with the reasoning", description: "Watch pro and Immortal Dota 2 replays on a 2D map: fights, smokes, ward ranges and a Why? card that explains each smoke, fight, Roshan and Tormentor. Filter by hero, role and bracket." };

export default function Replays() {
  const site = readSite();
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  return (
    <div className="index">
      <p className="step">Step 3 of 3</p>
      <h1>Study replays</h1>
      <p className="mut">Watch how high-level players handle your hero in your role. Filter the {site.totals.replays} replays, then scrub through
        fights, rotations, items and farm on the map.</p>
      <MatchList matches={liteMatches(readIndex().matches, site.roles)} names={names} />
    </div>
  );
}
