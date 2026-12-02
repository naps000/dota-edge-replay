import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HeroChip } from "@/components/OdBits";
import { itemIcon } from "@/lib/dota";
import { readIndex } from "@/lib/index-data";
import { od, OdError, TTL } from "@/lib/opendota/client";
import { getHeroes, getItems } from "@/lib/opendota/constants";
import { day, dur, modeName } from "@/lib/opendota/format";

// Finished matches never change: OpenDota data is cached 7 days, the rendered page 1 day. Built on first visit, nothing at build time.
export const revalidate = 86400;
export const dynamicParams = true;
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ id: string }> };

interface P {
  account_id: number | null; personaname: string | null; name: string | null; hero_id: number; isRadiant: boolean; level: number;
  kills: number; deaths: number; assists: number; last_hits: number; denies: number; gold_per_min: number; xp_per_min: number; net_worth?: number;
  hero_damage: number; tower_damage: number; hero_healing: number; item_neutral?: number;
  item_0: number; item_1: number; item_2: number; item_3: number; item_4: number; item_5: number; backpack_0?: number; backpack_1?: number; backpack_2?: number;
}
interface M {
  match_id: number; duration: number; start_time: number; radiant_win: boolean; radiant_score: number; dire_score: number; game_mode: number; lobby_type: number;
  patch?: number; players: P[]; league?: { name?: string } | null; radiant_team?: { name?: string } | null; dire_team?: { name?: string } | null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> { return { title: `Match ${(await params).id} scoreboard`, robots: { index: false, follow: true } }; }   // endless thin pages: the replay pages are the ones to index

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));

export default async function MatchPage({ params }: Props) {
  const { id } = await params;
  if (!/^\d{5,12}$/.test(id)) notFound();
  const [m, heroes, items] = await Promise.all([
    od<M>(`/matches/${id}`, TTL.match).catch((e) => { if (e instanceof OdError && e.status === 404) return null; throw e; }),
    getHeroes(), getItems(),
  ]);
  const links = (
    <p className="small">
      <a href={`https://www.opendota.com/matches/${id}`} target="_blank" rel="noopener noreferrer">OpenDota</a>{" "}
      <a href={`https://www.dotabuff.com/matches/${id}`} target="_blank" rel="noopener noreferrer">Dotabuff</a>
    </p>
  );
  if (!m || !m.players?.length) {
    return (
      <div className="od-page"><div className="panel od-empty">
        <h1>Match {id} not found</h1>
        <p className="mut">OpenDota has no record of this match. It may be too new, from a private lobby, or the ID is wrong.</p>
        {links}
      </div></div>
    );
  }

  const inIndex = readIndex().matches.some((x) => x.match_id === id);
  const rad = m.players.filter((p) => p.isRadiant), dire = m.players.filter((p) => !p.isRadiant);
  const title = m.radiant_team?.name && m.dire_team?.name ? `${m.radiant_team.name} vs ${m.dire_team.name}` : `Match ${id}`;

  const Team = ({ side, list, won }: { side: "Radiant" | "Dire"; list: P[]; won: boolean }) => (
    <section className="panel od-sec">
      <h2 className={side === "Radiant" ? "rad" : "dire"}>{side}{won && " · Victory"}</h2>
      <div className="od-scroll">
        <table className="od-table od-score">
          <thead><tr><th className="l">Player</th><th>Lvl</th><th>K / D / A</th><th>LH / DN</th><th>GPM / XPM</th><th>NW</th><th>Hero dmg</th><th>Heal</th><th>Tower dmg</th><th className="l">Items</th></tr></thead>
          <tbody>
            {list.map((p, i) => {
              const its = [p.item_0, p.item_1, p.item_2, p.item_3, p.item_4, p.item_5];
              const neutral = p.item_neutral ? items[p.item_neutral] : undefined;
              const who = p.personaname || p.name || "Anonymous";
              return (
                <tr key={i}>
                  <td className="l">
                    <HeroChip hero={heroes[p.hero_id]} id={p.hero_id} />
                    <small className="od-who">{p.account_id ? <Link href={`/players/${p.account_id}/`}>{who}</Link> : <span className="mut">{who}</span>}</small>
                  </td>
                  <td>{p.level}</td><td>{p.kills} / {p.deaths} / {p.assists}</td><td>{p.last_hits} / {p.denies}</td><td>{p.gold_per_min} / {p.xp_per_min}</td>
                  <td>{k(p.net_worth ?? 0)}</td><td>{k(p.hero_damage)}</td><td>{k(p.hero_healing)}</td><td>{k(p.tower_damage)}</td>
                  <td className="l"><span className="od-items">
                    {its.map((iid, j) => (iid && items[iid] ? <img key={j} src={itemIcon(items[iid].name)} alt={items[iid].label} title={items[iid].label} width={34} height={25} loading="lazy" /> : <span key={j} className="empty" />))}
                    {neutral ? <img className="neutral" src={itemIcon(neutral.name)} alt={neutral.label} title={neutral.label} width={25} height={25} loading="lazy" /> : null}
                  </span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div className="od-page">
      <div className="od-head">
        <div>
          <p className="mut small">Match {id}{m.league?.name ? ` · ${m.league.name}` : ""}</p>
          <h1>{title}</h1>
          <p className="od-score-line">
            <span className="rad">{m.radiant_score}</span> <span className="mut">–</span> <span className="dire">{m.dire_score}</span>
            <b className={m.radiant_win ? "rad" : "dire"}> {m.radiant_win ? "Radiant" : "Dire"} victory</b>
          </p>
          <p className="mut">{dur(m.duration)} · {modeName(m.game_mode, m.lobby_type)} · {day(m.start_time)}</p>
          {inIndex
            ? <p><Link href={`/match/${id}/`} className="od-cta">Watch the replay on DOTA EDGE →</Link></p>
            : <p className="mut small">We do not have a replay of this match on DOTA EDGE.</p>}
          {links}
        </div>
      </div>
      <Team side="Radiant" list={rad} won={m.radiant_win} />
      <Team side="Dire" list={dire} won={!m.radiant_win} />
      <p className="mut small">Match data is final and cached for a week. If OpenDota has not parsed the replay, some numbers (like net worth) can be missing.</p>
    </div>
  );
}
