import Link from "next/link";
import { readIndex } from "@/lib/index-data";
import { readSite, type MatchLite } from "@/lib/site";
import MatchList from "@/components/MatchList";

export default function Home() {
  const { matches } = readIndex();
  const site = readSite();
  const patches = [...new Set(matches.map((m) => m.patch).filter(Boolean))].sort();
  const lite: MatchLite[] = matches.map((m: any) => ({
    id: m.match_id, tier: m.tier || "personal", bracket: m.bracket || m.tier || "personal", patch: m.patch, start: m.start_time, dur: m.duration,
    rw: m.radiant_win, rs: m.radiant_score, ds: m.dire_score, heroes: m.heroes.map((h: any) => h.name.replace("npc_dota_hero_", "")),
    pos: site.roles[m.match_id] || "", focus: m.focus_slot, teams: m.teams, league: m.league,
  }));
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  const n = (v: number) => v.toLocaleString("en");
  return (
    <div className="index">
      <section className="hero-band">
        <h1>Learn Dota from <em>high-level games</em></h1>
        <p>DOTA EDGE turns pro and top-bracket matches into replays you can study on the map, a guide for every hero,
          and an in-game overlay. Everything is measured from parsed matches on patch {patches.at(-1) || "7.42"}.</p>
        <dl className="facts">
          <div><dt>{n(site.totals.replays || matches.length)}</dt><dd>replays to watch</dd></div>
          <div><dt>{n(site.totals.all)}</dt><dd>matches analysed</dd></div>
          <div><dt>{site.totals.heroes}</dt><dd>hero guides</dd></div>
        </dl>
        <div className="entries">
          <a href="#replays" className="entry"><b>Watch replays</b><span>Find a game by hero, role and bracket, then scrub through fights, wards and rotations.</span></a>
          <Link href="/heroes/" className="entry"><b>Hero guides</b><span>How each hero is played, countered and paired: timings, power spikes, builds and matchups.</span></Link>
          <Link href="/meta/" className="entry"><b>Meta</b><span>The strongest heroes this patch by role, and the items high-level players buy most.</span></Link>
          <Link href="/review/" className="entry"><b>Review your game</b><span>Paste a match ID and see where you fell behind the benchmark for your hero.</span></Link>
          <Link href="/overlay/" className="entry"><b>In-game overlay</b><span>Timers, cooldowns and hero notes on top of the game, a minute before they matter.</span></Link>
        </div>
      </section>
      <h2 id="replays" className="section">Replays</h2>
      <MatchList matches={lite} names={names} />
    </div>
  );
}
