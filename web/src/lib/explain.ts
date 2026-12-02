// "Why did they do that?" The strategic read of the moments a viewer is most likely to ask about: what the team was
// going for, the opening they saw on the map at that moment (worked out from this replay), and what came of it.
// How the item or objective works is kept as a short footnote; the card is about the decision, not the rulebook.
import type { GameEvent, MatchData } from "./types";
import { heroAt, idxAt } from "./timeline";
import { areaName, heroTimeline, isNight, type Fight, type Smoke } from "./study";
import { fmtClock, heroShort } from "./dota";

// items that change what a hero can do in a fight: finishing one is a reason to go looking for that fight
const SPIKE = new Set(["blink", "black_king_bar", "invis_sword", "silver_edge", "ultimate_scepter", "aghanims_shard", "orchid", "bloodthorn", "desolator", "bfury", "radiance", "manta",
  "sheepstick", "refresher", "armlet", "echo_sabre", "harpoon", "diffusal_blade", "disperser", "maelstrom", "mjollnir", "force_staff", "cyclone", "glimmer_cape", "rod_of_atos", "gungir",
  "meteor_hammer", "abyssal_blade", "basher", "heavens_halberd", "pipe", "crimson_guard", "guardian_greaves", "mekansm", "spirit_vessel", "hand_of_midas", "dagon", "ethereal_blade", "witch_blade", "mage_slayer"]);
const label = (item: string) => item.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace("Blink", "Blink Dagger").replace("Invis Sword", "Shadow Blade").replace("Ultimate Scepter", "Aghanim's Scepter").replace("Sheepstick", "Scythe of Vyse").replace("Bfury", "Battle Fury").replace("Cyclone", "Eul's").replace("Aghanims Shard", "Aghanim's Shard");

export interface Explain {
  t0: number; t1: number;
  kind: "smoke" | "roshan" | "tormentor";
  team: number;
  title: string;
  plan: string;      // what they were going for
  why: string[];     // the opening: what on the map made this the moment
  what: string;      // footnote: how the item or objective works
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

  const spikes = d.heroes.map((h) => heroTimeline(d, h.slot).items.filter((x) => SPIKE.has(x.item)));
  const roshUp = (t: number) => { let up = false; for (const e of d.events) { if (e.t > t) break; if (e.type === "roshan_spawn") up = true; else if (e.type === "roshan_kill") up = false; } return up; };
  // enemy observer wards whose vision the straight line from a to b passes through
  const watched = (team: number, t: number, ax: number, ay: number, bx: number, by: number) => d.wards.filter((w) => {
    if (w.type !== "obs" || w.team === team || t < w.t0 || (w.t1 != null && t >= w.t1)) return false;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1, u = Math.max(0, Math.min(1, ((w.x - ax) * dx + (w.y - ay) * dy) / len2));
    return Math.hypot(ax + u * dx - w.x, ay + u * dy - w.y) < 1600;
  }).length;

  smokes.forEach((m, n) => {
    const why: string[] = [], size = m.heroes.length, names = m.heroes.map((h) => name(h.slot));
    const first = [...m.heroes].sort((a, b) => a.to - b.to)[0], endAt = heroAt(d, first.slot, first.to), place = areaName(d, endAt.x, endAt.y);
    const enemies = d.heroes.filter((h) => h.team !== m.team).map((h) => ({ slot: h.slot, now: heroAt(d, h.slot, m.t), then: heroAt(d, h.slot, first.to) }));
    const until = m.end + 30, here = (k: GameEvent) => { const v = heroAt(d, k.target, k.t - 1); return m.heroes.some((h) => { const st = heroAt(d, h.slot, k.t - 1); return Math.hypot(st.x - v.x, st.y - v.y) < 2600; }); };
    const near = kills.filter((k) => k.t >= m.t && k.t <= until && k.target >= 0 && here(k)), got = near.filter((k) => d.heroes[k.target].team !== m.team), lost = near.filter((k) => d.heroes[k.target].team === m.team);
    const rosh = d.events.find((e) => e.type === "roshan_kill" && e.team === m.team && e.t >= m.t && e.t <= m.end + 90);
    const torm = d.events.find((e) => e.type === "tormentor_kill" && e.team === m.team && e.t >= m.t && e.t <= m.end + 90);

    // 1. who they were after: the enemy nearest to where the smoke ended, and how alone that hero was when it was used
    const alive = enemies.filter((e) => e.now.alive), target = [...alive].sort((a, b) => Math.hypot(a.then.x - endAt.x, a.then.y - endAt.y) - Math.hypot(b.then.x - endAt.x, b.then.y - endAt.y))[0];
    const targetNear = target && Math.hypot(target.then.x - endAt.x, target.then.y - endAt.y) < 1600;
    if (targetNear && size >= 2 && !rosh && !torm) {
      const help = alive.filter((e) => e.slot !== target.slot && Math.hypot(e.now.x - target.now.x, e.now.y - target.now.y) < 2200).map((e) => name(e.slot));
      const far = Math.round(Math.min(...alive.filter((e) => e.slot !== target.slot).map((e) => Math.hypot(e.now.x - target.now.x, e.now.y - target.now.y)), 99999) / 100) * 100;
      why.push(help.length === 0 ? `${name(target.slot)} was alone ${areaName(d, target.now.x, target.now.y)}: the nearest teammate was ${far.toLocaleString("en")} units away, too far to help in time.`
        : `${name(target.slot)} was ${areaName(d, target.now.x, target.now.y)} with only ${list(help)} close by, so ${size} heroes arriving at once outnumbered them.`);
    }
    // 2. the numbers: who could not join the fight
    const dead = enemies.filter((e) => !e.now.alive).map((e) => name(e.slot));
    if (dead.length) why.push(`${list(dead)} ${dead.length > 1 ? "were" : "was"} dead, so the enemy had ${5 - dead.length} heroes on the map against ${size} coming.`);
    const away = alive.filter((e) => Math.hypot(e.now.x - endAt.x, e.now.y - endAt.y) > 6500).map((e) => name(e.slot));
    if (away.length >= 2 && size >= 2) why.push(`${list(away)} were on the far side of the map and could not get there in time.`);
    // 3. an objective that was up
    if (rosh || (roshUp(m.t) && /Roshan/.test(place))) why.push("Roshan was alive, and going to the pit smoked hides the attempt from the enemy's wards.");
    if (torm) why.push("The Tormentor was up and the enemy was not near it.");
    // 4. a fresh item: the moment a hero is strongest relative to the enemy
    for (const h of m.heroes) { const it = spikes[h.slot].filter((x) => x.t <= m.t && x.t >= m.t - 120).pop(); if (it) why.push(`${name(h.slot)} had just finished ${label(it.item)} (${fmtClock(it.t)}): the best time to fight is right after a big item, before the enemy answers it.`); }
    // 5. vision: would they have been seen without it?
    const obs = watched(m.team, m.t, m.x, m.y, endAt.x, endAt.y);
    if (obs) why.push(`The way there crossed the vision of ${obs} enemy observer ward${obs > 1 ? "s" : ""}. Walking it without smoke would have warned the enemy.`);
    if (isNight(m.t)) why.push("It was night: heroes see 800 range instead of 1,800, so the group could get close before anyone reacted.");
    // 6. the state of the game
    why.push(state(m.team, m.t, "the stronger team wants fights, and smoke lets it pick where they start.", "a surprise attack is the cheapest way back, because a fight the enemy sees coming would likely be lost.", "one kill here decides who takes the next objective."));
    if (n === 0 && typical.first_smoke) why.push(`First smoke of the game, ${early(m.t, typical.first_smoke)}: high-level teams use theirs around ${fmtClock(typical.first_smoke)}.`);

    const plan = rosh ? `Take Roshan unseen with ${size >= 4 ? "the whole team" : list(names)}.` : torm ? `Take the Tormentor unseen with ${list(names)}.`
      : size >= 4 ? `Start a team fight on their own terms: ${size} heroes moving together${targetNear ? `, opening on ${name(target.slot)}` : ""}.`
        : size >= 2 ? `A pickoff: ${list(names)} hunting ${targetNear ? name(target.slot) : "a lone enemy"} ${place}.`
          : `${names[0]} moving alone ${place}, most likely for deep wards or to get past enemy vision.`;
    const broke = first.to < m.t + 49;
    const found = broke ? `They were revealed ${place} after ${Math.round(first.to - m.t)} seconds. ` : `Nobody saw them for the full 50 seconds. `;
    const result = found + (got.length > lost.length ? `It worked: ${got.length} kill${got.length > 1 ? "s" : ""} (${list(got.map((k) => name(k.target)))})${lost.length ? ` for ${lost.length} lost` : ""}, the first at ${fmtClock(got[0].t)}.`
      : lost.length > got.length ? `It backfired: ${SIDE(m.team)} lost ${list(lost.map((k) => name(k.target)))}${got.length ? ` and only killed ${list(got.map((k) => name(k.target)))}` : " and killed nobody"}.`
        : got.length ? `An even trade: ${list(got.map((k) => name(k.target)))} for ${list(lost.map((k) => name(k.target)))}.`
          : rosh ? `They took Roshan at ${fmtClock(rosh.t)}.` : torm ? `They took the Tormentor at ${fmtClock(torm.t)}.` : "No kill came of it: nobody died near them in the next half minute.");
    out.push({ t0: m.t, t1: m.end, kind: "smoke", team: m.team, title: `${SIDE(m.team)} smoke at ${fmtClock(m.t)}`, plan, why, result,
      what: "Smoke of Deceit: the user and allies within 1,200 turn invisible for up to 50 seconds and move 25% faster. Wards and true sight do not reveal them; it breaks within 1,025 of an enemy hero or tower." });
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
    const spot = e.hero >= 0 ? heroAt(d, e.hero, e.t) : null;
    const far = spot ? d.heroes.filter((h) => h.team !== team).map((h) => ({ slot: h.slot, st: heroAt(d, h.slot, e.t - 15) })).filter((o) => o.st.alive && Math.hypot(o.st.x - spot.x, o.st.y - spot.y) > 6000).map((o) => name(o.slot)) : [];
    if (far.length >= 2) why.push(`${list(far)} were far away when it started, too far to contest.`);
    const smoked = smokes.find((m) => m.team === team && m.t <= e.t && m.t >= e.t - 100);
    if (smoked) why.push(`They used a smoke at ${fmtClock(smoked.t)} to get there unseen.`);
    why.push(state(team, e.t, isRosh ? "the Aegis makes a lead much harder to come back from." : "the extra item widens the gap.", isRosh ? "the Aegis gives one fight where their best hero can die once for free." : "a free item is the cheapest way to catch up.", isRosh ? "whoever holds the Aegis is favoured in the next fight." : "it is a free item while the enemy is elsewhere."));
    const usual = isRosh ? typical.first_roshan : typical.first_tormentor;
    if (n === 1 && usual) why.push(`It was the first ${isRosh ? "Roshan" : "Tormentor"} of the game, ${early(e.t, usual)}: high-level games see the first one around ${fmtClock(usual)}.`);
    const aegis = isRosh ? d.events.find((x) => (x.type === "aegis_pickup" || x.type === "aegis_stolen") && x.t >= e.t && x.t <= e.t + 30) : null;
    const plan = isRosh ? (lead(team, e.t) < -3000 ? "Get the Aegis to survive the next fight and stop the bleeding." : "Get the Aegis, then force a fight or a push while it lasts.") : "Pick up a free Aghanim's Shard while the enemy cannot punish it.";
    out.push({ t0: e.t - 12, t1: e.t + 10, kind: isRosh ? "roshan" : "tormentor", team, title: `${SIDE(team)} ${isRosh ? "kill Roshan" : "take the Tormentor"} at ${fmtClock(e.t)}`, plan, why,
      what: isRosh ? "Roshan drops the Aegis of the Immortal: the hero who picks it up comes back to life once, within the next five minutes. A team with the Aegis can fight or push with far less risk."
        : "The Tormentor reflects the damage it takes back onto nearby heroes, so it needs several heroes or a lot of health. Killing it gives the team a free Aghanim's Shard.",
      result: aegis && aegis.hero >= 0 ? `${name(aegis.hero)} ${aegis.type === "aegis_stolen" ? "stole" : "picked up"} the Aegis.` : isRosh ? "The Aegis pickup is not recorded in this replay." : `${e.hero >= 0 ? name(e.hero) + " got the last hit." : "Taken."}` });
  }
  return out.sort((a, b) => a.t0 - b.t0);
}
