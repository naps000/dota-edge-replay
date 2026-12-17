import type { Metadata } from "next";
import { liquipedia, valve } from "@/lib/sources";
import Link from "next/link";
import { notFound } from "next/navigation";
import MatchupsTable, { type MatchupRow } from "@/components/MatchupsTable";
import { WinBar } from "@/components/OdBits";
import { heroPortrait, itemIcon } from "@/lib/dota";
import { readIndex } from "@/lib/index-data";
import { od, OdError, TTL } from "@/lib/opendota/client";
import { BRACKETS, getHeroStats, getItems, num } from "@/lib/opendota/constants";
import { day, dur } from "@/lib/opendota/format";

// On-demand ISR: nothing is fetched at build time, each hero page is built on first visit and kept for 24 h.
export const revalidate = 86400;
export const dynamicParams = true;
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const h = (await getHeroStats()).find((x) => String(x.id) === id);
  return { title: h ? `${h.localized_name} stats` : "Hero stats" };
}

const PHASES: [string, string][] = [["start_game_items", "Starting"], ["early_game_items", "Early game"], ["mid_game_items", "Mid game"], ["late_game_items", "Late game"]];
type Pop = Record<string, Record<string, number>>;

export default async function HeroPage({ params }: Props) {
  const { id } = await params;
  const stats = await getHeroStats();
  const h = stats.find((x) => String(x.id) === id);
  if (!h) notFound();

  const [pop, vs, itemNames] = await Promise.all([
    od<Pop>(`/heroes/${h.id}/itemPopularity`, TTL.hero).catch((e) => { if (e instanceof OdError && e.transient) throw e; return null; }),
    od<{ hero_id: number; games_played: number; wins: number }[]>(`/heroes/${h.id}/matchups`, TTL.hero).catch((e) => { if (e instanceof OdError && e.transient) throw e; return null; }),
    getItems(),
  ]);

  const byId = new Map(stats.map((s) => [s.id, s]));
  const matchups: MatchupRow[] = (vs ?? []).flatMap((m) => { const o = byId.get(m.hero_id); return o && m.games_played > 0 ? [{ id: o.id, label: o.localized_name, name: o.name, games: m.games_played, wins: m.wins }] : []; });

  // Win rate across brackets (Herald..Divine, plus pro). Immortal is skipped while OpenDota reports it empty.
  const rate = BRACKETS.filter((b) => b.key !== "all").map((b) => {
    const pick = b.key === "pro" ? h.pro_pick : num(h[`${b.key}_pick`]), win = b.key === "pro" ? h.pro_win : num(h[`${b.key}_win`]);
    return { ...b, pick, win };
  }).filter((b) => b.pick > 0);

  // Our own replays featuring this hero.
  const replays = readIndex().matches.filter((m) => m.heroes.some((x) => x.name === h.name));
  const shown = replays.slice(0, 12);
  const heroTeamWin = (m: (typeof replays)[number]) => { const t = m.heroes.find((x) => x.name === h.name)?.team; return t ? (t === 2) === m.radiant_win : null; };
  const maxPop = (p: Record<string, number>) => Math.max(1, ...Object.values(p));

  return (
    <div className="od-page">
      <div className="od-head">
        <img className="od-portrait" src={heroPortrait(h.name)} alt="" width={128} height={72} />
        <div>
          <p className="mut small"><Link href="/stats/heroes/">Hero stats</Link> / {h.localized_name}</p>
          <h1>{h.localized_name}</h1>
          <p className="mut">{h.primary_attr === "all" ? "Universal" : ({ str: "Strength", agi: "Agility", int: "Intelligence" } as Record<string, string>)[h.primary_attr]} · {h.attack_type} · {h.roles.join(", ")}</p>
          <p className="small"><Link href={`/hero/${h.name.replace("npc_dota_hero_", "")}/`}>Play guide from our replays →</Link>{" "}
            <a href={`https://www.opendota.com/heroes/${h.id}`} target="_blank" rel="noopener noreferrer">OpenDota</a>{" "}
            <a href={`https://www.dotabuff.com/heroes/${h.name.replace("npc_dota_hero_", "").replace(/_/g, "-")}`} target="_blank" rel="noopener noreferrer">Dotabuff</a>{" "}
            <a href={liquipedia.hero(h.localized_name)} target="_blank" rel="noopener noreferrer">Liquipedia</a>{" "}
            <a href={valve.hero(h.localized_name)} target="_blank" rel="noopener noreferrer">dota2.com</a></p>
        </div>
      </div>

      <section className="panel od-sec">
        <h2>Win rate by rank</h2>
        <table className="od-table od-bracket">
          <tbody>
            {rate.map((b) => (
              <tr key={b.key}>
                <th className="l">{b.label}</th>
                <td className={b.win / b.pick >= 0.5 ? "rad" : "dire"}>{((100 * b.win) / b.pick).toFixed(1)}%</td>
                <td className="od-barcell"><WinBar win={b.win} games={b.pick} /></td>
                <td className="mut">{b.pick.toLocaleString("en")} games</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel od-sec">
        <h2>Popular items</h2>
        {!pop ? <p className="mut">OpenDota has no item data for this hero.</p> : (
          <div className="od-phases">
            {PHASES.map(([k, label]) => {
              const p = pop[k] ?? {}, top = Object.entries(p).sort((a, b) => b[1] - a[1]).slice(0, 8), mx = maxPop(p);
              return (
                <div key={k}>
                  <h3>{label}</h3>
                  {top.length === 0 && <p className="mut small">No data.</p>}
                  <ul>
                    {top.map(([iid, n]) => {
                      const it = itemNames[iid];
                      return (
                        <li key={iid} title={`${n.toLocaleString("en")} purchases`}>
                          {it ? <img src={itemIcon(it.name)} alt="" width={34} height={25} loading="lazy" /> : <span />}
                          <span>{it ? it.label : `Item #${iid}`}</span>
                          <i style={{ width: `${(100 * n) / mx}%` }} />
                          <b>{n.toLocaleString("en")}</b>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
        <p className="mut small">Purchase counts in OpenDota&apos;s sample of matches, by when the item was bought. Bars are relative within each phase.</p>
      </section>

      <section className="panel od-sec">
        <h2>Matchups</h2>
        {matchups.length ? <MatchupsTable rows={matchups} /> : <p className="mut">OpenDota has no matchup data for this hero.</p>}
        <p className="mut small">Win rate of {h.localized_name} when the other hero is on the enemy team.</p>
      </section>

      <section className="panel od-sec">
        <h2>Replays on DOTA EDGE with {h.localized_name}</h2>
        {shown.length === 0 ? <p className="mut">We have no replay with this hero yet.</p> : (
          <>
            <ul className="od-replays">
              {shown.map((m) => {
                const w = heroTeamWin(m);
                return (
                  <li key={m.match_id}>
                    <Link href={`/match/${m.match_id}/`}>
                      <span className={`badge ${m.tier || "personal"}`}>{m.tier === "pro" ? "Pro" : m.tier === "high_mmr" ? "High MMR" : "Match"}</span>{" "}
                      {m.league || `Match ${m.match_id}`} · {dur(m.duration)} · {day(m.start_time)}
                      {w !== null && <b className={w ? "rad" : "dire"}> {w ? "Won" : "Lost"}</b>}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <p className="mut small">{replays.length > shown.length ? `Showing ${shown.length} of ${replays.length} replays. ` : `${replays.length} replay${replays.length === 1 ? "" : "s"}. `}<Link href="/replays/">Browse all replays</Link></p>
          </>
        )}
      </section>
    </div>
  );
}
