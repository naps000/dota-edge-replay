import type { Metadata } from "next";
import SimLeague from "@/components/SimLeague";

export const metadata: Metadata = { title: "Model training: a simulated Dota 2 pro season", description: "100 generated teams play a double round robin and a TI-style playoff, simulated from patch 7.42a hero, draft and pro game data." };

export default function ModelTraining() {
  return (
    <div className="prose data guide">
      <h1>Model training</h1>
      <p>A pro Dota 2 scene that never happened: 100 invented teams and their players, coaches, transfers, scandals and a TI every season, simulated from real patch 7.42a data.</p>
      <details className="small" style={{ margin: "-4px 0 6px" }}><summary style={{ cursor: "pointer" }} className="mut">How it works</summary>
        <p>In Seasons 1 and 2, 100 teams with their own playstyles play a double round robin in two splits (9,900 games). From Season 3 there is no league: like the real scene, an open circuit of four majors and four minors, each with invites and regional closed qualifiers, decides the eight direct TI invites by circuit points, and eight more teams come through regional TI qualifiers. Halfway through each season a transfer window lets teams sign, release and trade players, and the weakest organisations fold or sell their slots.
          The top 12 are invited to a TI-style event, places 13 to 28 fight for four more spots in a last chance qualifier, and the 16 play groups and a double-elimination main event. Between seasons, players age and retire, the bottom four are relegated, a rookie class arrives and rosters reshuffle.</p>
        <p>The teams, players, logos and games are all generated. The model behind them is fitted to real patch 7.42a data: hero strength, roles, synergies and counters from about 380,000 Divine-and-above games,
          each hero&apos;s power curve and real item builds from our replays, and game length, kills, Roshan timing and side balance from our pro games.</p></details>
      <SimLeague />
    </div>
  );
}
