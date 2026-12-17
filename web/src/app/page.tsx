import Link from "next/link";
import { readSite } from "@/lib/site";
import HomeStart from "@/components/HomeStart";
import { proLeagues, proMatches } from "@/lib/pro";
import { fmtClock } from "@/lib/dota";
import { EXT, SOURCES } from "@/lib/sources";

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

export default function Home() {
  const site = readSite();
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  const n = (v: number) => v.toLocaleString("en");
  // newest pro replays from the tournaments on /pro/, at most two each so one event does not fill the panel
  const listed = new Set(proLeagues().map((l) => l.name));
  const seen: Record<string, number> = {};
  const pro = proMatches()
    .filter((m) => listed.has(m.league))
    .filter((m) => (seen[m.league] = (seen[m.league] || 0) + 1) <= 2)
    .slice(0, 5);
  return (
    <div className="index home">
      <section className={`hero-band${pro.length ? " split" : ""}`}>
        <div className="hero-copy">
          <h1>Get better at Dota, <em>one game at a time</em></h1>
          <p>Prepare with what high-level players do on your hero, review your own game against them, then study the replays that show how.
            All in the browser, nothing to install.</p>
          <HomeStart names={names} />
        </div>
        {pro.length > 0 && (
          <aside className="latest" aria-label="Latest pro replays">
            <div className="latest-head"><h2>Latest pro replays</h2><Link href="/pro/">All tournaments →</Link></div>
            <ul>
              {pro.map((m) => (
                <li key={m.id}>
                  <Link href={`/match/${m.id}/`}>
                    <span className="lg">{m.league}</span>
                    <span className="vs"><b className={m.rw ? "won" : ""}>{m.teams[0]}</b><i>{m.rs}<u>:</u>{m.ds}</i><b className={m.rw ? "" : "won"}>{m.teams[1]}</b></span>
                    <span className="when">{day.format(new Date(m.start * 1000))} · {fmtClock(m.dur)} · patch {m.patch}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        )}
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
      <p className="mut more-links">Also here: <Link href="/heroes/">a guide for every hero</Link>, <Link href="/meta/">the meta by role</Link> and <Link href="/pro/">pro tournaments to watch</Link>.</p>

      <section className="sources" aria-labelledby="sources-h">
        <h2 className="section" id="sources-h">Built on open data <span className="mut">· and open itself</span></h2>
        <ul>
          {SOURCES.map((s) => (
            <li key={s.key}><a href={s.href} {...EXT}><b>{s.name}</b><span>{s.does}</span><i>{s.key === "code" ? "View the code" : `Visit ${s.name}`} ↗</i></a></li>
          ))}
        </ul>
        <p className="mut small">A fan project, not affiliated with or endorsed by Valve, OpenDota or Liquipedia. <Link href="/about/#sources">How each one is used</Link>.</p>
      </section>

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
