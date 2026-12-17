import Link from "next/link";
import { readSite } from "@/lib/site";
import { LICENSE_URL, REPO, liquipedia, opendota, valve } from "@/lib/sources";

export const metadata = { title: "About DOTA EDGE", description: "How DOTA EDGE works: open source under the MIT license, built on OpenDota data, Valve replay files and Liquipedia for background. Benchmarks from Immortal and pro games, replay controls, and what the project is and is not." };
export default function About() {
  const t = readSite().totals;
  return (
    <div className="prose">
      <h1>About</h1>
      <p>DOTA EDGE is a free, <b>open-source</b>, <b>non-commercial</b> fan project for getting better at Dota 2. It turns Immortal, Divine and professional games into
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
      <h2 id="sources">Sources</h2>
      <p>The site stands on three outside sources. Each is credited here and linked from the pages that use it.</p>
      <dl className="srcs">
        <div>
          <dt><a href={opendota.home}>OpenDota</a></dt>
          <dd>The open Dota 2 data platform. Its public API gives the match details behind every replay, the ranked match samples the benchmarks and
            meta are built from, and the live <Link href="/players/">player</Link>, match and <Link href="/stats/heroes/">hero stats</Link> pages.
            Those pages are fetched through this site&apos;s server and cached, to go easy on OpenDota&apos;s free API. Every replay links to its match on OpenDota.</dd>
        </div>
        <div>
          <dt><a href={valve.home}>Valve</a></dt>
          <dd>Dota 2 is Valve&apos;s game. Replay files come from Valve&apos;s replay servers, which keep them for about nine days after a match; hero and item icons are loaded
            from Valve&apos;s public CDN. Hero pages link to Valve&apos;s official <a href={valve.heroes}>hero pages</a>, and balance changes are in Valve&apos;s <a href={valve.patches}>patch notes</a>.</dd>
        </div>
        <div>
          <dt><a href={liquipedia.home}>Liquipedia</a></dt>
          <dd>The community-run esports wiki. DOTA EDGE does not copy its content: <Link href="/pro/">pro tournaments</Link>, teams and hero guides link to their Liquipedia
            pages for brackets, rosters, results, ability details and version history.</dd>
        </div>
      </dl>
      <h2 id="open-source">Open source</h2>
      <p>All of it is public: the website, the Go replay parser, the data pipeline and the in-game overlay live in one repository,{" "}
        <a href={REPO}>github.com/naps000/dota-edge-replay</a>, under the <a href={LICENSE_URL}>MIT license</a>. You can read how any number is made, run it yourself, or reuse the code.
        The <Link href="/data/">Data</Link> page links to the dataset files and their documentation.</p>
      <h2>Credits &amp; legal</h2>
      <ul>
        <li>Dota 2, its map, hero and item art, and its trademarks are property of <a href={valve.company}>Valve Corporation</a>.
          This project is not affiliated with or endorsed by Valve, OpenDota or Liquipedia.</li>
        <li>Hero and item icons are loaded from Valve&apos;s public CDN.</li>
        <li>The 3D replay view can show hero, creep and building models. They are Valve&apos;s models, reduced in size, from a public export of the game files; this fan project claims no rights to them.</li>
        <li>The 7.42 top-down map render, and the sharper map the 3D view uses on desktop, are from <a href="https://github.com/sikleq/Oldgrowth">sikleq/Oldgrowth</a>; the map art is Valve&apos;s.</li>
        <li>The 7.40 top-down map render is by u/Bu3nyy, redistributed via <a href="https://github.com/timkurvers/redota">ReDota</a>.</li>
        <li>Match metadata and public stats: <a href={opendota.home}>OpenDota</a>. Replay parsing: dotabuff/manta (MIT).</li>
        <li>Built and maintained by <a href="https://github.com/naps000">naps000</a>. Source code (MIT): <a href={REPO}>github.com/naps000/dota-edge-replay</a>.</li>
      </ul>
    </div>
  );
}
