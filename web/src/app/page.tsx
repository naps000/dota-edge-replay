import Link from "next/link";
import { readIndex } from "@/lib/index-data";
import { fmtClock, heroIcon, heroShort } from "@/lib/dota";

export default function Home() {
  const { matches, generated_at } = readIndex();
  return (
    <div className="index">
      <h1>Matches</h1>
      <p className="mut">
        2D replays rebuilt from Valve replay files: hero movement, creeps, wards, items, net worth/XP and objectives.
        Each match is a pre-parsed, gzipped JSON file. {generated_at && <>Index built {generated_at.replace("T", " ").replace("+00:00", " UTC")}.</>}
      </p>
      <div className="cards">
        {matches.map((m) => {
          const focus = m.focus_slot >= 0 ? m.heroes[m.focus_slot] : null;
          const focusWon = focus ? (focus.team === 2) === m.radiant_win : null;
          return (
            <Link key={m.match_id} href={`/match/${m.match_id}/`} className="card">
              <div className="card-h">
                <b>Match {m.match_id}</b>
                <span className="mut">patch {m.patch || "?"} · {fmtClock(m.duration)} · {new Date(m.start_time * 1000).toISOString().slice(0, 10)}</span>
              </div>
              <div className="score">
                <span style={{ color: "#3ec46d" }}>Radiant {m.radiant_score}</span> – <span style={{ color: "#e0503c" }}>{m.dire_score} Dire</span>
                <span className="mut"> · {m.radiant_win ? "Radiant" : "Dire"} victory</span>
              </div>
              {[2, 3].map((team) => (
                <div key={team} className="lineup">
                  {m.heroes.map((h, i) => h.team === team && (
                    <img key={i} src={heroIcon(h.name)} alt={heroShort(h.name)} title={heroShort(h.name)} className={i === m.focus_slot ? "focus" : ""} />
                  ))}
                </div>
              ))}
              {focus && <div className="mut">Focus: {heroShort(focus.name)} ({focusWon ? "win" : "loss"})</div>}
            </Link>
          );
        })}
      </div>
      {!matches.length && <p>No matches built yet. Run <code>pipeline/build_matches.py</code>.</p>}
    </div>
  );
}
