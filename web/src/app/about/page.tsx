import Link from "next/link";
import { readSite } from "@/lib/site";

export const metadata = { title: "About DOTA EDGE", description: "How DOTA EDGE works: replays parsed with an open-source parser, benchmarks from Immortal and pro games, the controls of the replay viewer, and what the project is and is not." };
export default function About() {
  const t = readSite().totals;
  return (
    <div className="prose">
      <h1>About</h1>
      <p>DOTA EDGE is a free, <b>non-commercial</b> fan project for getting better at Dota 2. It turns Immortal, Divine and professional games into
        three steps: <Link href="/prepare/">prepare</Link> for a hero, <Link href="/review/">review</Link> your own match against high-level players, and{" "}
        <Link href="/replays/">study</Link> replays on a 2D map with the reasoning behind each move.</p>
      <p>It currently holds {t.replays.toLocaleString("en")} replays parsed second by second and {t.all.toLocaleString("en")} analysed matches, for patch {t.patch}.
        New replays are added daily. What the dataset contains and how large each sample is: <Link href="/data/">Data</Link>.</p>
      <h2>What the numbers are, and are not</h2>
      <ul>
        <li>Benchmarks are medians per hero and position from Immortal games where there are enough of them, otherwise Divine or pro games. Small samples are marked.</li>
        <li>The &quot;Why?&quot; cards on replays are worked out from positions, gold and item use. They are a reading of the game, not what the players said they intended, and they do not see spell timing or mistakes in execution.</li>
        <li>Matchup figures remove each hero&apos;s overall strength first, so they show the matchup and not just a strong hero.</li>
        <li>Your saved role, heroes and review history stay in your browser. A match you review is fetched from OpenDota by your browser.</li>
      </ul>
      <h2>Replay controls</h2>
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
        <li>The result is a compact timeline per match, stored on Vercel Blob, that the site plays back in the browser.</li>
      </ol>
      <p>All positions come from the replay itself. The terrain image is only a backdrop and is versioned per patch.</p>
      <h2>Credits &amp; legal</h2>
      <ul>
        <li>Dota 2, its map, hero and item art, and its trademarks are property of <a href="https://www.valvesoftware.com/">Valve Corporation</a>.
          This project is not affiliated with or endorsed by Valve.</li>
        <li>Hero and item icons are loaded from Valve&apos;s public CDN.</li>
        <li>The 3D replay view can show hero, creep and building models. They are Valve&apos;s models, reduced in size, from a public export of the game files; this fan project claims no rights to them.</li>
        <li>The 7.42 top-down map render, and the sharper map the 3D view uses on desktop, are from <a href="https://github.com/sikleq/Oldgrowth">sikleq/Oldgrowth</a>; the map art is Valve&apos;s.</li>
        <li>The 7.40 top-down map render is by u/Bu3nyy, redistributed via <a href="https://github.com/timkurvers/redota">ReDota</a>.</li>
        <li>Match metadata: <a href="https://www.opendota.com/">OpenDota</a>. Replay parsing: dotabuff/manta (MIT).</li>
        <li>Source code (MIT): <a href="https://github.com/naps000/dota-edge-replay">github.com/naps000/dota-edge-replay</a>.</li>
      </ul>
    </div>
  );
}
