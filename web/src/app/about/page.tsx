
export const metadata = { title: "About DOTA EDGE", description: "How DOTA EDGE works: replays parsed with an open-source parser, benchmarks from Immortal and pro games, the controls of the replay viewer, and what the project is and is not." };
export default function About() {
  return (
    <div className="prose">
      <h1>About</h1>
      <p>DOTA EDGE Replay Studio is an open-source, <b>non-commercial</b> fan project. It rebuilds Dota 2 matches as an interactive 2D map
        from Valve&apos;s public replay files.</p>
      <h2>Controls</h2>
      <ul>
        <li><kbd>Space</kbd> play / pause, <kbd>←</kbd> <kbd>→</kbd> step 5 s (hold <kbd>Shift</kbd> for 30 s).</li>
        <li>Scroll or pinch to zoom the map, drag to pan, double-click to reset. Hero names appear when zoomed in.</li>
        <li>Click or drag the gold/XP graph to jump in time. Click an event in the feed to jump to 5 s before it.</li>
      </ul>
      <h2>How it works</h2>
      <ol>
        <li>A replay (<code>.dem</code>) is downloaded from Valve&apos;s replay CDN, using match metadata from the OpenDota API.</li>
        <li>A Go extractor built on <a href="https://github.com/dotabuff/manta">dotabuff/manta</a> samples heroes every second and creeps every two seconds,
          and records wards, buildings, map objectives, items, net worth, XP and combat-log events.</li>
        <li>The result is one small gzipped JSON file per match that this static site plays back in the browser.</li>
      </ol>
      <p>All positions come from the replay itself. The terrain image is only a backdrop and is versioned per patch.</p>
      <h2>Credits &amp; legal</h2>
      <ul>
        <li>Dota 2, its map, hero and item art, and its trademarks are property of <a href="https://www.valvesoftware.com/">Valve Corporation</a>.
          This project is not affiliated with or endorsed by Valve.</li>
        <li>Hero and item icons are loaded from Valve&apos;s public CDN.</li>
        <li>The 7.42 top-down map render is from <a href="https://github.com/sikleq/Oldgrowth">sikleq/Oldgrowth</a>; the map art is Valve&apos;s.</li>
        <li>The 7.40 top-down map render is by u/Bu3nyy, redistributed via <a href="https://github.com/timkurvers/redota">ReDota</a>.</li>
        <li>Match metadata: <a href="https://www.opendota.com/">OpenDota</a>. Replay parsing: dotabuff/manta (MIT).</li>
        <li>Source code (MIT): <a href="https://github.com/naps000/dota-edge-replay">github.com/naps000/dota-edge-replay</a>.</li>
      </ul>
    </div>
  );
}
