// "Why did they do that?" Explanations for the moments a viewer is most likely to ask about: what the thing is
// (the game mechanic), why it made sense at that moment (worked out from this replay), and what came of it.
import type { GameEvent, MatchData } from "./types";
import { heroAt, idxAt } from "./timeline";
import { areaName, isNight, type Fight, type Smoke } from "./study";
import { fmtClock, heroShort } from "./dota";

export interface Explain {
  t0: number; t1: number;
  kind: "smoke" | "roshan" | "tormentor";
  team: number;
  title: string;
  what: string;      // the mechanic, in plain words
  why: string[];     // reasons read from the game state
  result: string;    // what happened next
}

const SIDE = (team: number) => (team === 2 ? "Radiant" : "Dire");
const gold = (v: number) => `${(Math.round(Math.abs(v) / 100) / 10).toFixed(1)}k`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const early = (t: number, usual?: number) => (!usual ? "" : t < usual - 120 ? "earlier than usual" : t > usual + 120 ? "later than usual" : "about the usual time");

export function explainMoments(d: MatchData, smokes: Smoke[], fights: Fight[], kills: GameEvent[], nwAdv: number[], typical: Record<string, number> = {}): Explain[] {
  const out: Explain[] = [], name = (slot: number) => heroShort(d.heroes[slot].name);
  // net worth lead of a team at a time (positive = that team is ahead)
  const lead = (team: number, t: number) => (team === 2 ? 1 : -1) * (nwAdv[idxAt(d.frames.t, t)] || 0);
  const deadEnemies = (team: number, t: number) => d.heroes.filter((h) => h.team !== team && !heroAt(d, h.slot, t).alive).map((h) => name(h.slot));
  const state = (team: number, t: number, ahead: string, behind: string, even: string) => {
    const l = lead(team, t);
    return l > 3000 ? `${SIDE(team)} were ${gold(l)} gold ahead: ${ahead}` : l < -3000 ? `${SIDE(team)} were ${gold(l)} gold behind: ${behind}` : `The game was close (${gold(l)} gold apart): ${even}`;
  };

  smokes.forEach((m, n) => {
    const why: string[] = [], size = m.heroes.length, names = m.heroes.map((h) => name(h.slot));
    why.push(size >= 4 ? `${size} heroes went together. That many is a move for a team fight or an objective, not for one kill.`
      : size >= 2 ? `${list(names)} went as a small group: the usual shape for catching one enemy who is alone.`
        : `${names[0]} went alone: usually to cross a warded area, place deep wards, or get away safely.`);
    why.push(state(m.team, m.t, "smoking lets the stronger team choose where the fight starts.", "a surprise attack is the cheapest way back, because a fight the enemy sees coming would likely be lost.", "the first kill often decides who takes the next objective.") );
    if (isNight(m.t)) why.push("It was night. Heroes see 800 range instead of 1,800, so a smoked group is noticed even later.");
    if (n === 0 && typical.first_smoke) why.push(`It was the first smoke of the game, ${early(m.t, typical.first_smoke)}: high-level teams use their first one around ${fmtClock(typical.first_smoke)}.`);
    // where it ended, and next to whom it broke
    const first = [...m.heroes].sort((a, b) => a.to - b.to)[0], endAt = heroAt(d, first.slot, first.to), place = areaName(d, endAt.x, endAt.y);
    const broke = first.to < m.t + 49 ? d.heroes.filter((h) => h.team !== m.team).map((h) => ({ h, st: heroAt(d, h.slot, first.to) }))
      .filter((o) => o.st.alive).map((o) => ({ slot: o.h.slot, dist: Math.hypot(o.st.x - endAt.x, o.st.y - endAt.y) })).sort((a, b) => a.dist - b.dist)[0] : null;
    if (broke && broke.dist < 1200) why.push(`It broke ${place}, next to ${name(broke.slot)}, about ${Math.round(first.to - m.t)} seconds after it was used.`);
    else if (first.to < m.t + 49) why.push(`It broke ${place} about ${Math.round(first.to - m.t)} seconds in, near an enemy tower.`);
    else why.push(`Nobody found them: the smoke ran its full time and ended ${place}.`);
    // what came of it: kills for and against in the half minute after it ended
    // only kills that happened where the smoked heroes were: a death on the other side of the map is not this smoke's doing
    const until = m.end + 30, here = (k: GameEvent) => { const v = heroAt(d, k.target, k.t - 1); return m.heroes.some((h) => { const st = heroAt(d, h.slot, k.t - 1); return Math.hypot(st.x - v.x, st.y - v.y) < 2600; }); };
    const near = kills.filter((k) => k.t >= m.t && k.t <= until && k.target >= 0 && here(k)), got = near.filter((k) => d.heroes[k.target].team !== m.team), lost = near.filter((k) => d.heroes[k.target].team === m.team);
    const rosh = d.events.find((e) => e.type === "roshan_kill" && e.team === m.team && e.t >= m.t && e.t <= m.end + 90);
    const result = got.length > lost.length ? `It worked: ${got.length} kill${got.length > 1 ? "s" : ""} (${list(got.map((k) => name(k.target)))})${lost.length ? ` for ${lost.length} lost` : ""}, the first at ${fmtClock(got[0].t)}.`
      : lost.length > got.length ? `It backfired: ${SIDE(m.team)} lost ${list(lost.map((k) => name(k.target)))}${got.length ? ` and only killed ${list(got.map((k) => name(k.target)))}` : " and killed nobody"}.`
        : got.length ? `An even trade: ${list(got.map((k) => name(k.target)))} for ${list(lost.map((k) => name(k.target)))}.`
          : rosh ? `No kill, but they took Roshan at ${fmtClock(rosh.t)} without being seen on the way.` : "No kill came of it: nobody died near them in the next half minute.";
    out.push({ t0: m.t, t1: m.end, kind: "smoke", team: m.team, title: `${SIDE(m.team)} smoke at ${fmtClock(m.t)}`, why, result,
      what: "Smoke of Deceit makes the user and allies within 1,200 range invisible for up to 50 seconds and 25% faster. Wards and true sight do not see through it; it only breaks within 1,025 range of an enemy hero or tower. So it is how a team crosses a warded map unseen." });
  });

  let roshN = 0, tormN = 0;
  for (const e of d.events) {
    if (e.type !== "roshan_kill" && e.type !== "tormentor_kill") continue;
    const team = e.team || (e.hero >= 0 ? d.heroes[e.hero].team : 0); if (!team) continue;
    const isRosh = e.type === "roshan_kill", n = isRosh ? ++roshN : ++tormN, why: string[] = [], dead = deadEnemies(team, e.t - 8);
    why.push(dead.length >= 2 ? `${dead.length} enemy heroes were dead (${list(dead)}), so the other side could not contest it.`
      : dead.length === 1 ? `${dead[0]} was dead, leaving the enemy one hero short for a fight over it.` : "All five enemies were alive, so this was taken without the enemy seeing it or being close enough to stop it.");
    const won = fights.filter((f) => f.t1 <= e.t && f.t1 >= e.t - 75).pop();
    if (won && (team === 2 ? won.kills[0] > won.kills[1] : won.kills[1] > won.kills[0])) why.push(`They had just won a fight ${won.where} (${team === 2 ? won.kills[0] : won.kills[1]} kills for ${team === 2 ? won.kills[1] : won.kills[0]}): the usual moment to turn kills into an objective.`);
    const smoked = smokes.find((m) => m.team === team && m.t <= e.t && m.t >= e.t - 100);
    if (smoked) why.push(`They used a smoke at ${fmtClock(smoked.t)} to get there unseen.`);
    why.push(state(team, e.t, isRosh ? "the Aegis makes a lead much harder to come back from." : "the extra item widens the gap.", isRosh ? "the Aegis gives one fight where their best hero can die once for free." : "a free item is the cheapest way to catch up.", isRosh ? "whoever holds the Aegis is favoured in the next fight." : "it is a free item while the enemy is elsewhere."));
    const usual = isRosh ? typical.first_roshan : typical.first_tormentor;
    if (n === 1 && usual) why.push(`It was the first ${isRosh ? "Roshan" : "Tormentor"} of the game, ${early(e.t, usual)}: high-level games see the first one around ${fmtClock(usual)}.`);
    const aegis = isRosh ? d.events.find((x) => (x.type === "aegis_pickup" || x.type === "aegis_stolen") && x.t >= e.t && x.t <= e.t + 30) : null;
    out.push({ t0: e.t - 12, t1: e.t + 10, kind: isRosh ? "roshan" : "tormentor", team, title: `${SIDE(team)} ${isRosh ? "kill Roshan" : "take the Tormentor"} at ${fmtClock(e.t)}`, why,
      what: isRosh ? "Roshan drops the Aegis of the Immortal: the hero who picks it up comes back to life once, within the next five minutes. A team with the Aegis can fight or push with far less risk."
        : "The Tormentor reflects the damage it takes back onto nearby heroes, so it needs several heroes or a lot of health. Killing it gives the team a free Aghanim's Shard.",
      result: aegis && aegis.hero >= 0 ? `${name(aegis.hero)} ${aegis.type === "aegis_stolen" ? "stole" : "picked up"} the Aegis.` : isRosh ? "The Aegis pickup is not recorded in this replay." : `${e.hero >= 0 ? name(e.hero) + " got the last hit." : "Taken."}` });
  }
  return out.sort((a, b) => a.t0 - b.t0);
}
