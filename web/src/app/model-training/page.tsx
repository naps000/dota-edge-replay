import type { Metadata } from "next";
import SimLeague from "@/components/SimLeague";

export const metadata: Metadata = { title: "Model training: a simulated Dota 2 pro season", description: "100 generated teams play a double round robin and a TI-style playoff, simulated from patch 7.42a hero, draft and pro game data." };

export default function ModelTraining() {
  return (
    <div className="prose data guide">
      <h1>Model training</h1>
      <p>A pro season that never happened. 100 invented teams, each with its own playstyle and five invented players, play a double round robin in two splits (9,900 games), with a transfer window in between where teams sign, release and trade players and three organisations sell their slots. The top 12 are invited to a TI-style event, places 13 to 28 fight for four more spots in a last chance qualifier, and the 16 play groups and a double-elimination main event.
        The teams, players, logos and games are all generated. The model behind them is fitted to real patch 7.42a data: hero strength, roles, synergies and counters from about 380,000 Divine-and-above games,
        each hero&apos;s power curve from our replays, and game length, kills, Roshan timing and side balance from our pro games.</p>
      <SimLeague />
    </div>
  );
}
