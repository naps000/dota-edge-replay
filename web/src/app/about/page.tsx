export default function About() {
  return (
    <div className="prose">
      <h1>About &amp; credits</h1>
      <p>DOTA EDGE Replay Studio is an open-source, <b>non-commercial</b> fan project. It rebuilds Dota 2 matches as an interactive 2D map
        from Valve&apos;s public replay files.</p>
      <h2>How it works</h2>
      <ol>
        <li>A replay (<code>.dem</code>) is downloaded from Valve&apos;s replay CDN, using match metadata from the OpenDota API.</li>
        <li>A Go extractor built on <a href="https://github.com/dotabuff/manta">dotabuff/manta</a> (MIT) samples heroes every second and creeps every two seconds,
          and also records wards, buildings, map objectives, items, net worth, XP and combat-log events.</li>
        <li>The result is a gzipped JSON file per match that this static site plays back in the browser.</li>
      </ol>
      <h2>Map accuracy</h2>
      <p>All positions come from the replay. The terrain image is versioned per patch. For 7.42 the newest available render is from 7.40, so the
        site overlays the 7.42 positions of towers, Twin Gates, camps, shrines, lotus pools, outposts and the Roshan/Tormentor spots straight from the replay.</p>
      <h2>Credits &amp; legal</h2>
      <ul>
        <li>Dota 2, its map, hero and item art, and its trademarks are property of <a href="https://www.valvesoftware.com/">Valve Corporation</a>.
          This project is not affiliated with or endorsed by Valve.</li>
        <li>Hero and item icons are loaded from Valve&apos;s public CDN.</li>
        <li>The 7.42 top-down map render is from <a href="https://github.com/sikleq/Oldgrowth">sikleq/Oldgrowth</a>; the map art is Valve&apos;s.</li>
        <li>The 7.40 top-down map render is by u/Bu3nyy, redistributed via <a href="https://github.com/timkurvers/redota">ReDota</a> (MIT code).</li>
        <li>Match metadata: <a href="https://www.opendota.com/">OpenDota</a>. Replay parsing: dotabuff/manta.</li>
      </ul>
    </div>
  );
}
