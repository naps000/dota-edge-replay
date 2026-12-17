import type { Metadata } from "next";
import Link from "next/link";
import { proLeagues, type ProMatch } from "@/lib/pro";
import { readSite } from "@/lib/site";
import { fmtClock, heroIcon } from "@/lib/dota";
import { breadcrumbs, jsonLd } from "@/lib/seo";
import { EXT_SEARCH, liquipedia } from "@/lib/sources";

export const metadata: Metadata = {
  title: "Pro Dota 2 tournaments to watch on the map",
  description: "Professional Dota 2 tournaments in the DOTA EDGE replay library: every team, their record in the games held here, and each replay on a 2D map with the reasoning. Links to Liquipedia for brackets and rosters.",
};

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const span = (a: number, b: number) => { const x = day.format(new Date(a * 1000)), y = day.format(new Date(b * 1000)); return x === y ? x : `${x} to ${y}`; };

function Game({ m, names }: { m: ProMatch; names: Record<string, string> }) {
  return (
    <Link href={`/match/${m.id}/`} className="card">
      <div className="card-top"><span className="badge pro">Pro</span><span className="mut">{day.format(new Date(m.start * 1000))} · {fmtClock(m.dur)}</span></div>
      {[0, 1].map((side) => {
        const won = (side === 0) === m.rw;
        return (
          <div key={side} className={`side-row ${side === 0 ? "rad" : "dire"}${won ? " won" : ""}`}>
            <div className="who">
              <b>{m.teams[side]}</b>
              <div className="lineup">{m.heroes.slice(side * 5, side * 5 + 5).map((h, i) => <img key={i} src={heroIcon(h)} alt={names[h] || h} title={names[h] || h} loading="lazy" width={28} height={28} />)}</div>
            </div>
            <span className="kills">{side === 0 ? m.rs : m.ds}</span>
          </div>
        );
      })}
    </Link>
  );
}

export default function Pro() {
  const leagues = proLeagues(), site = readSite();
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  const total = leagues.reduce((n, l) => n + l.matches.length, 0);
  return (
    <div className="index pro">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbs([["DOTA EDGE", "/"], ["Pro tournaments", "/pro/"]])) }} />
      <p className="step">Study the best</p>
      <h1>Pro tournaments</h1>
      <p className="mut lead">{total} professional games from {leagues.length} recent tournaments, each one playable on the map with the reasoning behind every smoke, fight and Roshan.
        Brackets, rosters and results live on <a href={liquipedia.home} target="_blank" rel="noopener noreferrer">Liquipedia</a>; every tournament and team here links to its page there.</p>

      {leagues.length > 1 && (
        <nav className="projump" aria-label="Tournaments">
          {leagues.map((l, i) => <a key={l.name} href={`#t${i}`}><b>{l.name}</b><span>{l.matches.length} replays</span></a>)}
        </nav>
      )}

      {leagues.map((l, i) => (
        <section key={l.name} id={`t${i}`} className="league">
          <header>
            <h2 className="section">{l.name} <span className="mut">· {l.matches.length} replays · {l.teams.length} teams · {span(l.first, l.last)}</span></h2>
            <p className="league-links">
              <Link href={`/replays/?league=${encodeURIComponent(l.name)}`}>All {l.matches.length} replays →</Link>
              <a href={liquipedia.search(l.name)} {...EXT_SEARCH}>Bracket and results on Liquipedia ↗</a>
            </p>
          </header>
          <div className="league-body">
            <div className="cards">{l.matches.slice(0, 6).map((m) => <Game key={m.id} m={m} names={names} />)}</div>
            <table className="proteams">
              <caption>Teams, by games won in the replays held here</caption>
              <thead><tr><th>Team</th><th title="Games in the replay library">Games</th><th>Won</th><th>Lost</th></tr></thead>
              <tbody>
                {l.teams.map((t) => (
                  <tr key={t.name}>
                    <td><a href={liquipedia.search(t.name)} {...EXT_SEARCH} title={`${t.name} on Liquipedia`}>{t.name}</a></td>
                    <td>{t.games}</td><td className="rad">{t.wins}</td><td className="dire">{t.games - t.wins}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {!leagues.length && <p className="mut">No professional replays are in the library right now. <Link href="/replays/">Browse every replay</Link>.</p>}
      <p className="mut small">Records count only the games in this library, not a team&apos;s full tournament run. Team and tournament names are as recorded in the match data.
        Liquipedia is an independent wiki; DOTA EDGE links to it and copies nothing from it.</p>
    </div>
  );
}
