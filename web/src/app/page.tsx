import { readIndex } from "@/lib/index-data";
import MatchList from "@/components/MatchList";

export default function Home() {
  const { matches } = readIndex();
  return (
    <div className="index">
      <h1>Replays</h1>
      <p className="mut">Pick a match to watch it play out on the map.</p>
      <MatchList matches={matches} />
    </div>
  );
}
