"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { MatchLite } from "@/lib/site";
import { usePlayer } from "@/lib/player";
import ParseRequest from "@/components/ParseRequest";
import { fmtClock, heroIcon, itemIcon } from "@/lib/dota";

const OD = "https://api.opendota.com/api";
const ROLE = ["", "carry", "mid", "offlane", "soft support", "hard support"];
const MARKS = [5, 10, 15, 20];
type Bench = Record<string, any>;

// OpenDota's lane_role is 1 safe, 2 mid, 3 off, 4 jungle. In each team-lane the player with the most last hits at 10:00
// is the core (safe -> 1, mid -> 2, off -> 3); the others are 5 (safe lane) or 4. Same rule as the benchmark data.
function positions(players: any[]): number[] {
  const out = new Array(players.length).fill(4);
  for (const side of [true, false]) {
    for (const lane of [1, 2, 3, 4]) {
      const here = players.map((p, i) => ({ p, i })).filter(({ p }) => (p.player_slot < 128) === side && (p.lane_role || 4) === lane);
      if (!here.length) continue;
      const core = here.reduce((a, b) => ((b.p.lh_t?.[10] ?? b.p.last_hits ?? 0) > (a.p.lh_t?.[10] ?? a.p.last_hits ?? 0) ? b : a));
      for (const { i } of here) out[i] = i === core.i && lane <= 3 ? lane : lane === 1 ? 5 : 4;
    }
  }
  return out;
}

const cap = (item: string) => item.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
interface Finding { severity: number; title: string; detail: string; t?: number; study: string }

export default function Review({ heroIds, names, replays }: { heroIds: Record<string, string>; names: Record<string, string>; replays: MatchLite[] }) {
  const ours = replays.map((r) => r.id);
  const [player] = usePlayer();
  const [id, setId] = useState("");
  const [match, setMatch] = useState<any>(null);
  const [bench, setBench] = useState<Bench[] | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(matchId: string) {
    const clean = (matchId.match(/\d{6,}/) || [""])[0];   // accepts an id or a pasted OpenDota / Dotabuff link
    if (!clean) { setMsg("Enter a match ID: the number in the match's OpenDota or Dotabuff link."); return; }
    setBusy(true); setMsg(""); setMatch(null); setSlot(null);
    try {
      const [m, b] = await Promise.all([
        fetch(`${OD}/matches/${clean}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status === 404 ? "OpenDota does not know this match." : `OpenDota answered ${r.status}.`)))),
        bench ? Promise.resolve(null) : fetch("/data/benchmarks/hero_role_benchmarks.json").then((r) => r.json()),
      ]);
      if (b) setBench(b.rows);
      setMatch(m);
      if (!m.players?.[0]?.lh_t) setMsg("OpenDota has this match but has not parsed its replay yet, so the minute-by-minute numbers are missing. Ask it to parse, then load again in a minute.");
    } catch (e: any) { setMsg(e.message || String(e)); }
    setBusy(false);
  }
  async function requestParse() {
    setBusy(true);
    try { await fetch(`${OD}/request/${match.match_id}`, { method: "POST" }); setMsg("Parse requested. It usually takes a minute or two: press Load again then."); }
    catch { setMsg("Could not reach OpenDota to request the parse."); }
    setBusy(false);
  }

  // /review/?match=123 loads straight away (the home page's review box links here)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("match");
    if (q) { setId(q); load(q); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // if one of the visitor's saved heroes is in the match, that is them
  useEffect(() => {
    if (!match || slot != null) return;
    const i = (match.players || []).findIndex((p: any) => player.heroes.includes(heroIds[p.hero_id]));
    if (i >= 0) setSlot(i);
  }, [match, player.heroes, heroIds, slot]);

  const players: any[] = match?.players || [];
  const pos = match ? positions(players) : [];
  const me = slot != null ? players[slot] : null;
  const parsed = !!me?.lh_t;
  // benchmark row: this hero in this position, top-bracket first; else this hero in its best-sampled position
  let row: Bench | null = null, exact = true;
  if (me && bench) {
    const rank = (r: Bench) => (r.bracket === "immortal" ? 3 : r.bracket === "divine" ? 2 : r.bracket === "pro" && r.patch_scope === "7.42+7.42a" ? 1 : 0);
    const mine = bench.filter((r) => r.hero_id === me.hero_id && rank(r) > 0);
    const same = mine.filter((r) => r.role === `pos${pos[slot!]}`).sort((a, b) => rank(b) - rank(a) || b.n - a.n);
    row = same[0] || mine.sort((a, b) => b.n - a.n)[0] || null;
    exact = !!same[0];
  }

  const findings: Finding[] = [];
  const table: { m: number; lh: [number, number]; gold: [number, number]; xp: [number, number] }[] = [];
  const items: { item: string; mine: number; usual: number; rate: number }[] = [];
  if (me && row && parsed) {
    for (const m of MARKS) {
      if (me.lh_t[m] == null || row[`lh_${m}_med`] == null) continue;
      table.push({ m, lh: [me.lh_t[m], row[`lh_${m}_med`]], gold: [me.gold_t[m], row[`gold_${m}_med`]], xp: [me.xp_t[m], row[`xp_${m}_med`]] });
    }
    const gaps = table.map((r) => ({ m: r.m, lh: r.lh[0] / (r.lh[1] || 1), gold: r.gold[0] / (r.gold[1] || 1) }));
    const firstBehind = gaps.find((g) => g.gold < 0.85);
    if (firstBehind) {
      const r = table.find((x) => x.m === firstBehind.m)!;
      findings.push({ study: "how high-level players farm up to that point", severity: (1 - firstBehind.gold) * 10 + 2, t: firstBehind.m * 60, title: `Behind on gold by ${firstBehind.m}:00`,
        detail: `${r.gold[0].toLocaleString("en")} gold earned against a usual ${Math.round(r.gold[1]).toLocaleString("en")} (${Math.round(firstBehind.gold * 100)}%). Last hits: ${r.lh[0]} against ${Math.round(r.lh[1])}.` });
    }
    const worstLh = [...gaps].sort((a, b) => a.lh - b.lh)[0];
    if (worstLh && worstLh.lh < 0.8 && pos[slot!] <= 3) {
      const r = table.find((x) => x.m === worstLh.m)!;
      findings.push({ study: "their last-hitting and farming pattern", severity: (1 - worstLh.lh) * 8, t: worstLh.m * 60, title: `Last hits were the weakest point at ${worstLh.m}:00`, detail: `${r.lh[0]} last hits against a usual ${Math.round(r.lh[1])} for ${names[heroIds[me.hero_id]] || "this hero"} as ${ROLE[pos[slot!]]}.` });
    }
    const first: Record<string, number> = {};
    for (const p of me.purchase_log || []) if (!(p.key in first)) first[p.key] = p.time;
    for (const it of (row.items || []).filter((i: any) => i.buy_rate >= 0.4 && !["boots", "magic_wand"].includes(i.item))) {
      if (first[it.item] != null) items.push({ item: it.item, mine: first[it.item], usual: it.median_t, rate: it.buy_rate });
    }
    items.sort((a, b) => a.usual - b.usual);
    const late = items.filter((i) => i.mine - i.usual >= 150).sort((a, b) => (b.mine - b.usual) - (a.mine - a.usual))[0];
    if (late) findings.push({ study: "how they reach that item on time", severity: Math.min(8, (late.mine - late.usual) / 60), t: Math.max(0, late.usual - 240), title: `${cap(late.item)} came ${Math.round((late.mine - late.usual) / 60)} minutes late`,
      detail: `Bought at ${fmtClock(late.mine)}; the usual time is ${fmtClock(late.usual)} (${Math.round(late.rate * 100)}% of players buy it).` });
    const skipped = (row.items || []).filter((i: any) => i.buy_rate >= 0.75 && first[i.item] == null && i.median_t < (match.duration || 0) - 300 && !["boots", "magic_wand"].includes(i.item))[0];
    if (skipped) findings.push({ study: "when they buy it and how they use it", t: skipped.median_t, severity: 3, title: `No ${cap(skipped.item)}`, detail: `${Math.round(skipped.buy_rate * 100)}% of high-level players buy it on this hero, usually by ${fmtClock(skipped.median_t)}.` });
    const per10 = (me.deaths || 0) / Math.max(1, (match.duration || 600) / 600);
    if (row.deaths_per10_med != null && per10 >= row.deaths_per10_med * 1.5 && me.deaths >= 4) {
      findings.push({ study: "how they position in fights", severity: (per10 / (row.deaths_per10_med || 1)) * 2, title: `Died ${me.deaths} times`, detail: `${per10.toFixed(1)} deaths per 10 minutes against a usual ${row.deaths_per10_med.toFixed(1)}.` });
    }
    findings.sort((a, b) => b.severity - a.severity);
  }
  const inOurs = match && ours.includes(String(match.match_id));
  // Step 3: high-level replays of the same hero in the same position, winners first, to open at the moment a finding is about
  const heroKey = me ? heroIds[me.hero_id] : "";
  const sameHero = me ? replays.map((r) => ({ r, i: r.heroes.indexOf(heroKey) })).filter(({ i }) => i >= 0) : [];
  const sameRole = sameHero.filter(({ r, i }) => Number(r.pos[i]) === pos[slot!]);
  const study = (sameRole.length ? sameRole : sameHero).sort((a, b) => Number((b.i < 5) === b.r.rw) - Number((a.i < 5) === a.r.rw)).slice(0, 2);
  const cell = (a: number, b: number, lowIsBad = true) => {
    const r = a / (b || 1), cls = (lowIsBad ? r < 0.85 : r > 1.15) ? "dire" : (lowIsBad ? r > 1.1 : r < 0.9) ? "rad" : "";
    return <td className={`num ${cls}`}>{Math.round(a).toLocaleString("en")} <small className="mut">/ {Math.round(b).toLocaleString("en")}</small></td>;
  };

  return (
    <div className="review">
      <form className="filters" onSubmit={(e) => { e.preventDefault(); load(id); }}>
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder="Match ID or OpenDota link" aria-label="Match ID" inputMode="numeric" style={{ width: 280 }} />
        <button disabled={busy}>{busy ? "Loading…" : "Load"}</button>
        {match && !players[0]?.lh_t && <button type="button" disabled={busy} onClick={requestParse}>Ask OpenDota to parse</button>}
      </form>
      {msg && <p className="note">{msg}</p>}

      {match && (
        <>
          <h2>Which hero were you?</h2>
          <div className="pick">
            {players.map((p, i) => (
              <button key={i} className={`pickhero ${p.player_slot < 128 ? "rad" : "dire"}${slot === i ? " on" : ""}`} onClick={() => setSlot(i)}>
                <img src={heroIcon(heroIds[p.hero_id] || "")} alt="" width={30} height={30} />
                <span><b>{names[heroIds[p.hero_id]] || `Hero ${p.hero_id}`}</b><small>{ROLE[pos[i]]} · {p.kills}/{p.deaths}/{p.assists}</small></span>
              </button>
            ))}
          </div>
        </>
      )}

      {me && !row && bench && <p className="note">No benchmark for this hero yet.</p>}
      {me && row && (
        <>
          <h2>{names[heroIds[me.hero_id]]} as {ROLE[pos[slot!]]} <span className="mut">· compared with {row.n} {row.bracket} games{exact ? "" : ` as ${row.role.replace("pos", "position ")} (no benchmark for your position)`}</span></h2>
          {!parsed && <p className="note">Only end-of-game numbers are available until the replay is parsed.</p>}
          {parsed && (findings.length ? (
            <ol className="findings">
              {findings.slice(0, 4).map((f, i) => (
                <li key={i}><b>{f.title}.</b> {f.detail}
                  {study.length > 0 && (
                    <span className="studylinks">Study {f.study}:{" "}
                      {study.map(({ r, i: s }, k2) => (
                        <Link key={r.id} href={`/match/${r.id}/?t=${Math.max(0, (f.t ?? 0) - 60)}`}>Replay {k2 + 1}: {names[heroKey]} {(s < 5) === r.rw ? "win" : "loss"}, {r.bracket}{f.t != null ? ` at ${fmtClock(Math.max(0, f.t - 60))}` : ""} →</Link>
                      ))}
                    </span>
                  )}
                  {f.t != null && inOurs && <> <Link href={`/match/${match.match_id}/?t=${Math.max(0, f.t - 60)}`}>Your own game at {fmtClock(Math.max(0, f.t - 60))} →</Link></>}</li>
              ))}
            </ol>
          ) : <p className="rad">Nothing stands out: you were at or above the usual pace on farm, items and deaths.</p>)}
          {table.length > 0 && (
            <div className="scroll data">
              <table><thead><tr><th>Time</th><th className="num">Last hits</th><th className="num">Gold earned</th><th className="num">XP</th></tr></thead>
                <tbody>{table.map((r) => <tr key={r.m}><td>{r.m}:00</td>{cell(r.lh[0], r.lh[1])}{cell(r.gold[0], r.gold[1])}{cell(r.xp[0], r.xp[1])}</tr>)}</tbody></table>
              <p className="mut small">Yours / the median for this hero and position. Red is more than 15% behind, green more than 10% ahead.</p>
            </div>
          )}
          {items.length > 0 && (
            <>
              <h3>Item timings</h3>
              <div className="itemgrid">
                {items.map((i) => {
                  const d = i.mine - i.usual;
                  return (
                    <div key={i.item} className="itemcell"><img src={itemIcon(i.item)} alt="" loading="lazy" />
                      <span><b>{fmtClock(i.mine)}</b><small className={d >= 150 ? "dire" : d <= -90 ? "rad" : ""}>usual {fmtClock(i.usual)} ({d >= 0 ? "+" : "−"}{fmtClock(Math.abs(d))})</small></span></div>
                  );
                })}
              </div>
            </>
          )}
          {!inOurs && <ParseRequest matchId={String(match.match_id)} />}
          <p className="mut small" style={{ marginTop: 14 }}>
            {inOurs ? <Link href={`/match/${match.match_id}/`}>Watch this match on the map →</Link>
              : <a href={`https://www.opendota.com/matches/${match.match_id}`}>Open it on OpenDota →</a>}
            {" "}· <Link href={`/hero/${heroIds[me.hero_id]}/`}>{names[heroIds[me.hero_id]]} guide →</Link>
          </p>
          <p className="next">Next: <Link href={`/replays/?hero=${heroKey}&role=${pos[slot!]}`}>study {sameRole.length || sameHero.length} high-level {names[heroKey]} replays →</Link>{" "}
            or <Link href="/prepare/">prepare your next game →</Link></p>
        </>
      )}
    </div>
  );
}
