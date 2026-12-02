import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { HeroChip, WinBar, wrClass } from "@/components/OdBits";
import PlayerSearch from "@/components/PlayerSearch";
import { od, odOpt, OdError, TTL } from "@/lib/opendota/client";
import { getHeroes, type Hero } from "@/lib/opendota/constants";
import { day, dur, LANE_ROLES, modeName, parseAccountId, pct, rankInfo } from "@/lib/opendota/format";

// On-demand ISR: a profile is built on first visit and kept for 1 h. Transient OpenDota errors throw (so they are never cached).
export const revalidate = 3600;
export const dynamicParams = true;
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ accountId: string }> };

interface Profile {
  profile: { account_id: number; personaname: string | null; name: string | null; avatarfull: string | null; profileurl: string | null; last_login: string | null; loccountrycode: string | null } | null;
  rank_tier: number | null; leaderboard_rank: number | null;
}
interface Recent { match_id: number; player_slot: number; radiant_win: boolean; hero_id: number; start_time: number; duration: number; game_mode: number; lobby_type: number; kills: number; deaths: number; assists: number; lane_role?: number | null; gold_per_min?: number; xp_per_min?: number }
interface HeroRec { hero_id: number; last_played: number; games: number; win: number }
interface Peer { account_id: number; personaname: string | null; avatar: string | null; games: number; win: number; with_games: number; with_win: number; last_played: number }
interface Counts { lane_role?: Record<string, { games: number; win: number }> }

async function load(raw: string) {
  const id = parseAccountId(raw);
  if (!id) notFound();
  if (String(id) !== raw) redirect(`/players/${id}/`); // Steam ID64 -> 32-bit account id
  const p = await od<Profile>(`/players/${id}`, TTL.player).catch((e) => { if (e instanceof OdError && e.status === 404) return null; throw e; });
  return { id, p };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { accountId } = await params;
  const id = parseAccountId(accountId);
  const p = id ? await odOpt<Profile>(`/players/${id}`, TTL.player) : null;
  return { title: p?.profile?.personaname ? `${p.profile.personaname} · player` : "Player", robots: { index: false, follow: true } };   // a person's profile: reachable, but not put into search results
}

export default async function PlayerPage({ params }: Props) {
  const { id, p } = await load((await params).accountId);
  if (!p || !p.profile) {
    return (
      <div className="od-page">
        <div className="panel od-empty">
          <h1>No public profile for {id}</h1>
          <p className="mut">OpenDota has no data for this account. The ID may be wrong, or the player has never exposed their match history.</p>
          <PlayerSearch />
        </div>
      </div>
    );
  }

  // The core calls throw on any OpenDota failure (so a rate-limited answer is never cached as a page). Peers and lane counts are optional extras.
  const [recent, heroes, peers, counts, heroMap] = await Promise.all([
    od<Recent[]>(`/players/${id}/recentMatches`, TTL.player),
    od<HeroRec[]>(`/players/${id}/heroes`, TTL.player),
    odOpt<Peer[]>(`/players/${id}/peers`, TTL.player),
    odOpt<Counts>(`/players/${id}/counts`, TTL.player),
    getHeroes(),
  ]);

  const prof = p.profile, rank = rankInfo(p.rank_tier, p.leaderboard_rank);
  // Overall record = the sum over the per-hero list (same numbers as /wl, one call fewer).
  const wl = { win: heroes.reduce((n, h) => n + h.win, 0), lose: heroes.reduce((n, h) => n + h.games - h.win, 0) };
  const total = wl.win + wl.lose;
  const priv = (recent.length) === 0 && total === 0;
  const name = prof.personaname || prof.name || "Anonymous";
  const H = (hid: number): Hero | undefined => heroMap[hid];

  // Lane / role: lifetime counts need parsed matches; fall back to the 20 recent games.
  let lanes = Object.entries(counts?.lane_role ?? {}).filter(([k, v]) => LANE_ROLES[k] && v.games > 0).map(([k, v]) => ({ label: LANE_ROLES[k], ...v }));
  let laneNote = "Across parsed matches.";
  if (lanes.length === 0 && recent.some((m) => m.lane_role && LANE_ROLES[m.lane_role])) {
    const agg: Record<string, { games: number; win: number }> = {};
    for (const m of recent) if (m.lane_role && LANE_ROLES[m.lane_role]) { const a = (agg[m.lane_role] ??= { games: 0, win: 0 }); a.games++; if ((m.player_slot < 128) === m.radiant_win) a.win++; }
    lanes = Object.entries(agg).map(([k, v]) => ({ label: LANE_ROLES[k], ...v }));
    laneNote = "From the last 20 matches; lifetime lane data needs parsed replays.";
  }
  const topHeroes = heroes.filter((h) => h.games > 0).slice(0, 20);
  const topPeers = (peers ?? []).filter((x) => x.with_games > 1).sort((a, b) => b.with_games - a.with_games).slice(0, 10);

  return (
    <div className="od-page">
      <div className="od-head">
        {prof.avatarfull ? <img className="od-avatar" src={prof.avatarfull} alt="" width={96} height={96} /> : <span className="od-avatar" />}
        <div>
          <p className="mut small"><Link href="/players/">Players</Link> / {id}</p>
          <h1>{name}</h1>
          <p className="od-rank">
            {rank.icon ? (
              <span className="medal"><img src={rank.icon} alt="" width={44} height={44} />{rank.starIcon && <img className="star" src={rank.starIcon} alt="" width={44} height={44} />}</span>
            ) : null}
            <b>{rank.label}</b>
            {total > 0 && <span className="mut"> · {wl.win.toLocaleString("en")}W {wl.lose.toLocaleString("en")}L · <span className={wl.win / total >= 0.5 ? "rad" : "dire"}>{pct(wl.win, total)}</span> win rate</span>}
          </p>
          <p className="small">
            <a href={`https://www.opendota.com/players/${id}`} target="_blank" rel="noopener noreferrer">OpenDota</a>{" "}
            <a href={`https://www.dotabuff.com/players/${id}`} target="_blank" rel="noopener noreferrer">Dotabuff</a>{" "}
            {prof.profileurl && <a href={prof.profileurl} target="_blank" rel="noopener noreferrer">Steam</a>}
          </p>
        </div>
        <PlayerSearch />
      </div>

      {priv && (
        <div className="panel od-empty">
          <h2>Match history is private</h2>
          <p className="mut">This player has not turned on &quot;Expose Public Match Data&quot; in Dota 2 (Settings → Options → Social), so OpenDota has no games to show.</p>
        </div>
      )}

      {!priv && (
        <>
          <section className="panel od-sec">
            <h2>Recent matches</h2>
            {(
              <div className="od-scroll">
                <table className="od-table">
                  <thead><tr><th className="l">Hero</th><th>Result</th><th>Mode</th><th>Duration</th><th>K / D / A</th><th>GPM / XPM</th><th>Played</th></tr></thead>
                  <tbody>
                    {recent.map((m) => {
                      const won = (m.player_slot < 128) === m.radiant_win;
                      return (
                        <tr key={m.match_id}>
                          <td className="l"><HeroChip hero={H(m.hero_id)} id={m.hero_id} /></td>
                          <td><Link href={`/matches/${m.match_id}/`} className={won ? "rad" : "dire"}><b>{won ? "Won" : "Lost"}</b></Link></td>
                          <td className="mut">{modeName(m.game_mode, m.lobby_type)}</td>
                          <td>{dur(m.duration)}</td>
                          <td>{m.kills} / {m.deaths} / {m.assists}</td>
                          <td className="mut">{m.gold_per_min ?? "–"} / {m.xp_per_min ?? "–"}</td>
                          <td className="mut">{day(m.start_time)}</td>
                        </tr>
                      );
                    })}
                    {recent.length === 0 && <tr><td colSpan={7} className="mut">No recent matches.</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="od-cols">
            <section className="panel od-sec">
              <h2>Heroes</h2>
              {topHeroes.length === 0 ? <p className="mut">No hero data.</p> : (
                <div className="od-scroll">
                  <table className="od-table">
                    <thead><tr><th className="l">Hero</th><th>Games</th><th>Win rate</th><th></th></tr></thead>
                    <tbody>
                      {topHeroes.map((h) => (
                        <tr key={h.hero_id}>
                          <td className="l"><HeroChip hero={H(h.hero_id)} id={h.hero_id} /></td>
                          <td>{h.games}</td>
                          <td className={wrClass(h.win, h.games)}>{pct(h.win, h.games)}</td>
                          <td className="od-barcell"><WinBar win={h.win} games={h.games} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {heroes.length > topHeroes.length && <p className="mut small">Top {topHeroes.length} of {heroes.length} heroes by games.</p>}
            </section>

            <div className="od-stack">
              <section className="panel od-sec">
                <h2>Lanes and roles</h2>
                {lanes.length === 0 ? <p className="mut">OpenDota has no lane data, because it needs parsed replays.</p> : (
                  <>
                    <table className="od-table od-bracket"><tbody>
                      {lanes.map((l) => (
                        <tr key={l.label}><th className="l">{l.label}</th><td>{l.games}</td><td className={wrClass(l.win, l.games)}>{pct(l.win, l.games)}</td><td className="od-barcell"><WinBar win={l.win} games={l.games} /></td></tr>
                      ))}
                    </tbody></table>
                    <p className="mut small">{laneNote}</p>
                  </>
                )}
              </section>
              <section className="panel od-sec">
                <h2>Peers</h2>
                {topPeers.length === 0 ? <p className="mut">No frequent teammates found.</p> : (
                  <ul className="od-peers">
                    {topPeers.map((x) => (
                      <li key={x.account_id}>
                        <Link href={`/players/${x.account_id}/`}>
                          {x.avatar ? <img src={x.avatar} alt="" width={28} height={28} loading="lazy" /> : <span className="od-noavatar sm" />}
                          <span>{x.personaname || `Player ${x.account_id}`}</span>
                        </Link>
                        <span className="mut">{x.with_games} together · <span className={wrClass(x.with_win, x.with_games)}>{pct(x.with_win, x.with_games, 0)}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </>
      )}
      <p className="mut small">Last Steam login {prof.last_login ? prof.last_login.slice(0, 10) : "unknown"}. Stats refresh hourly.</p>
    </div>
  );
}
