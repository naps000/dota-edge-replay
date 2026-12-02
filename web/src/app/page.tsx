import Link from "next/link";
import { readSite } from "@/lib/site";
import HomeStart from "@/components/HomeStart";

export default function Home() {
  const site = readSite();
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  const n = (v: number) => v.toLocaleString("en");
  return (
    <div className="index home">
      <section className="hero-band">
        <h1>Get better at Dota, <em>one game at a time</em></h1>
        <p>Prepare with what high-level players do on your hero, review your own game against them, then study the replays that show how.
          All in the browser, nothing to install.</p>
        <HomeStart names={names} />
      </section>

      <ol className="cycle">
        <li><Link href="/prepare/"><span>1</span><b>Prepare</b><p>Pick your role and heroes. See what is strong this patch, your hero&apos;s timings and power spikes, and who counters it.</p></Link></li>
        <li><Link href="/review/"><span>2</span><b>Review</b><p>Paste a match ID after a game and see where you fell behind the benchmark for your hero and role.</p></Link></li>
        <li><Link href="/replays/"><span>3</span><b>Study</b><p>Each weak spot links to high-level replays of that hero in that role, opened at the moment that matters.</p></Link></li>
      </ol>

      <dl className="facts">
        <div><dt>{n(site.totals.all)}</dt><dd>matches analysed</dd></div>
        <div><dt>{n(site.totals.replays)}</dt><dd>replays to study</dd></div>
        <div><dt>{site.totals.heroes}</dt><dd>hero guides</dd></div>
        <div><dt>{site.totals.patch}</dt><dd>patch</dd></div>
      </dl>
      <p className="mut more-links">Also here: <Link href="/heroes/">a guide for every hero</Link> and <Link href="/meta/">the meta by role</Link>.</p>

      {/* listed so teams can see where this is going; nothing in it works yet */}
      <section className="teams" aria-disabled="true" aria-label="Team analytics, private and not open yet">
        <div className="teams-head">
          <h2>Team analytics</h2><span className="soon">Private</span>
          <p>Planned for teams and coaches: the same data, organised around a roster and an opponent. Private, and not open yet.</p>
        </div>
        <div className="teamgrid" aria-hidden="true">
          {[["Opponent scouting", "Hero pools, lanes and timings of the team you play next."], ["Draft room", "Bans and picks against one opponent, from their recent games."],
            ["Scrim review", "Upload a scrim and compare all five players with their benchmarks."], ["Player pools", "Each player's heroes, form and gaps over the last patch."],
            ["Team timings", "When your team takes Roshan, smokes and towers, against the top teams."], ["Shared notes", "Mark moments in a replay and send them to the roster."]].map(([t, d], k) => (
            <div className="teamtile" key={t}><b>{t}</b><span>{d}</span><i>{[5, 8, 4, 9, 6, 7, 3].map((h, x) => <u key={x} style={{ height: `${((h + k * 2) % 9 + 2) * 9}%` }} />)}</i></div>
          ))}
        </div>
      </section>
    </div>
  );
}
