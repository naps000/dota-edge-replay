import { readIndex, statsCount } from "@/lib/index-data";
import MatchList from "@/components/MatchList";

export default function Home() {
  const { matches } = readIndex();
  const analysed = statsCount();
  const patches = [...new Set(matches.map((m) => m.patch).filter(Boolean))].sort();
  return (
    <div className="index">
      <section className="hero-band">
        <h1>Every fight, <em>on the map</em></h1>
        <p>Pro and top-bracket Dota 2 matches rebuilt from the replay files. Scrub the timeline and watch rotations, wards and fights unfold.</p>
        <dl className="facts">
          <div><dt>{matches.length}</dt><dd>replays to watch</dd></div>
          {analysed > 0 && <div><dt>{analysed.toLocaleString("en")}</dt><dd>matches analysed</dd></div>}
          {patches.length > 0 && <div><dt>{patches.at(-1)}</dt><dd>current patch</dd></div>}
        </dl>
      </section>
      <MatchList matches={matches} />
    </div>
  );
}
