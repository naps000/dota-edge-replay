import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "The data behind DOTA EDGE", description: "What the DOTA EDGE dataset holds: parsed replays, match summaries, hero profiles and benchmarks, their sample sizes, sources and how the dataset has grown." };

const REPO = "https://github.com/naps000/dota-edge-replay/blob/main";
const read = (file: string) => {
  const p = path.join(process.cwd(), "public", "data", file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
};
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const day = (t: number | null) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : "?");
const n = (v: number) => v.toLocaleString("en");

export default function Data() {
  const log = read("dataset_log.json");
  const summary = read("benchmarks/bracket_summary.json");
  const now = log?.now;
  return (
    <div className="prose data">
      <h1>Data</h1>
      <p>Everything on this site and in the in-game companion is computed from parsed Dota 2 matches. This page shows what the
        dataset holds, where the files are, and how it has grown.</p>

      {now && (
        <dl className="facts">
          <div><dt>{n(now.replays)}</dt><dd>replays to watch</dd></div>
          <div><dt>{n(now.stats_matches + now.draft_matches)}</dt><dd>matches analysed</dd></div>
          <div><dt>{n(now.stats_matches)}</dt><dd>of them parsed in depth</dd></div>
          <div><dt>{now.hero_profiles}</dt><dd>heroes with learned notes</dd></div>
        </dl>
      )}

      {now && (
        <>
          <h2>What is in it</h2>
          <ul>
            <li><b>{n(now.replays)} full replays</b> with a second-by-second timeline (hero and creep positions, wards, items, events), stored on
              Vercel Blob and playable on this site.</li>
            <li><b>{n(now.stats_matches)} match summaries</b> ({n(now.stats_detailed)} with per-minute map zone, kill involvement and smoke use),
              from {day(now.date_from)} to {day(now.date_to)}: {Object.entries(now.stats_by_tier as Record<string, number>).map(([k, v]) => `${n(v)} ${k.replace("high_mmr", "top-bracket")}`).join(", ")}.</li>
            <li><b>{now.hero_profiles} hero profiles</b> and {now.hero_role_profiles} hero-and-position profiles: when a hero farms or fights, where, and
              when key items and level 6 arrive.</li>
            <li><b>{now.builds} item builds</b> by hero and position, and learned counter items for {now.counter_heroes} enemy heroes.</li>
            <li><b>Draft data</b>: hero strength, counters and synergies from {n(now.draft_matches)} Divine-and-above ranked All Pick matches.</li>
          </ul>
        </>
      )}

      {summary && (
        <>
          <h2>Benchmark sample by bracket</h2>
          <div className="scroll">
            <table>
              <thead><tr><th>Bracket</th><th>Patch</th><th>Matches</th><th>Median length</th><th>First Roshan</th><th>First Tormentor</th></tr></thead>
              <tbody>
                {summary.rows.map((r: any, i: number) => (
                  <tr key={i}><td>{r.bracket}</td><td>{r.patch_scope}</td><td>{n(r.matches)}</td><td>{mmss(r.duration_med_s)}</td>
                    <td>{r.first_roshan_med_s ? mmss(r.first_roshan_med_s) : "–"}</td><td>{r.first_tormentor_med_s ? mmss(r.first_tormentor_med_s) : "–"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h2>Files</h2>
      <ul>
        <li><a href="/data/index.json">index.json</a>: every watchable replay with its timeline addresses.</li>
        <li><a href="/data/benchmarks/hero_role_benchmarks.json">hero_role_benchmarks.json</a>: per hero, position and bracket: last hits, gold and XP at 5/10/15/20 minutes, lane results, item timings.</li>
        <li><a href="/data/benchmarks/hero_meta_listing.csv">hero_meta_listing.csv</a>: pick and win rate per hero and bracket.</li>
        <li><a href="/data/benchmarks/bracket_summary.json">bracket_summary.json</a>: the table above.</li>
        <li><a href={`${REPO}/data/stats`}>data/stats/*.jsonl</a>: one line per analysed match (per-minute net worth, XP, last hits, zones, item timings, kills, wards, objectives).</li>
        <li><a href={`${REPO}/companion`}>companion/*.json</a>: the same data as shipped with the separate <a href="/overlay/">in-game overlay</a>, so both show the same numbers.</li>
        <li><a href="/data/guides.json">guides.json</a>: the hero guides (against, with and as each hero, per position) shown under <a href="/heroes/">Heroes</a>.</li>
        <li><a href="/data/dataset_log.json">dataset_log.json</a>: the numbers and history shown on this page.</li>
      </ul>

      <h2>Guide</h2>
      <p>The formats, the rules used (positions, lane results, key items) and the full pipeline are documented in{" "}
        <a href={`${REPO}/docs/DATASET.md`}>docs/DATASET.md</a>; the overlay&apos;s use of the data is in{" "}
        <a href={`${REPO}/companion/README.md`}>companion/README.md</a>. No Steam ids, account ids or player names are published.</p>

      {log?.history?.length > 0 && (
        <>
          <h2>Update log</h2>
          <div className="scroll">
            <table>
              <tbody>
                {log.history.map((h: any) => (
                  <tr key={h.commit}><td className="mut" style={{ whiteSpace: "nowrap" }}>{h.date}</td><td>{h.summary}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
