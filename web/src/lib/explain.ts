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
  kind: "fight" | "smoke" | "roshan" | "tormentor" | "cover";
  labels?: [string, string, string];   // headings for plan / why / result when the default three do not fit
  team: number;
  title: string;
  plan: string;      // what they were going for
  why: string[];     // the opening: what on the map made this the moment
  what: string;      // footnote: how the item or objective works
  result: string;    // what happened next
}

const SIDE = (team: number) => (team === 2 ? "Radiant" : "Dire");
const gold = (v: number) => `${(Math.round(Math.abs(v) / 100) / 10).toFixed(1)}k`;
// "A, B and C"; a hero who died twice (buyback, Aegis) is named once
const list = (all: string[]) => { const xs = [...new Set(all)]; return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`; };
const MAX_REASONS = 6;   // a card is read while the replay plays: the strongest few reasons, in order of weight
const early = (t: number, usual?: number) => (!usual ? "" : t < usual - 120 ? "earlier than usual" : t > usual + 120 ? "later than usual" : "about the usual time");

const ROLE = ["", "carry", "mid", "offlane", "soft support", "hard support"];

export function explainMoments(d: MatchData, smokes: Smoke[], fights: Fight[], kills: GameEvent[], nwAdv: number[], typical: Record<string, number> = {}, roles = ""): Explain[] {
  const out: Explain[] = [], name = (slot: number) => heroShort(d.heroes[slot].name).replace(/\.$/, "");   // "Void Sp." would end a sentence twice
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

    why.splice(MAX_REASONS);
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
  const pos = (slot: number) => Number(roles[slot]) || 0, role = (slot: number) => (pos(slot) ? ` (${ROLE[pos(slot)]})` : "");
  const val = (slot: number, key: "net_worth" | "level" | "lh", t: number) => d.frames.heroes[slot][key][idxAt(d.frames.t, t)] || 0;
  const towerNear = (x: number, y: number, t: number, r: number) => d.static.find((b) => b.kind === "tower" && (b.death_t == null || t < b.death_t) && Math.hypot(b.x - x, b.y - y) < r);

  // ---- team fights: why one side won ----
  for (const f of fights) {
    const rk = f.kills[0], dk = f.kills[1], win = rk > dk ? 2 : dk > rk ? 3 : f.swing > 0 ? 2 : 3, lose = win === 2 ? 3 : 2, why: string[] = [];
    const at = (t: number) => d.heroes.map((h) => ({ h, st: heroAt(d, h.slot, t) }));
    const there = (t: number, team: number) => at(t).filter((o) => o.h.team === team && o.st.alive && Math.hypot(o.st.x - f.x, o.st.y - f.y) < 2800).map((o) => o.h.slot);
    const w0 = there(f.t0 - 2, win), l0 = there(f.t0 - 2, lose);
    // 1. numbers when it started, and why the missing heroes were missing
    if (w0.length !== l0.length) {
      const more = w0.length > l0.length ? win : lose, short = more === win ? lose : win, missing = at(f.t0 - 2).filter((o) => o.h.team === short && !(short === win ? w0 : l0).includes(o.h.slot));
      const deadNow = missing.filter((o) => !o.st.alive).map((o) => name(o.h.slot)), awayNow = missing.filter((o) => o.st.alive).map((o) => name(o.h.slot));
      const gone = [deadNow.length ? `${list(deadNow)} ${deadNow.length > 1 ? "were" : "was"} dead` : "", awayNow.length ? `${list(awayNow)} ${awayNow.length > 1 ? "were" : "was"} elsewhere on the map` : ""].filter(Boolean).join(" and ");
      why.push(more === win ? `${SIDE(win)} had the numbers when it started, ${w0.length} against ${l0.length}: ${gone}.`
        : `${SIDE(win)} were outnumbered at the start, ${w0.length} against ${l0.length} (${gone}), and won anyway. The reasons below are why.`);
    } else why.push(`It started even, ${w0.length} against ${l0.length}.`);
    // 3. the first death and what it left
    const during = kills.filter((k) => k.t >= f.t0 - 1 && k.t <= f.t1 + 1 && k.target >= 0), firstK = during[0];
    if (firstK) {
      const vt = d.heroes[firstK.target].team, sec = Math.max(0, Math.round(firstK.t - f.t0));
      why.push(`${name(firstK.target)}${role(firstK.target)} died first${sec ? `, ${sec} seconds in` : ""}: ${SIDE(vt)} fought the rest a hero down${pos(firstK.target) && pos(firstK.target) <= 2 ? ", and it was one of their main damage dealers" : ""}.`);
    }
    const late: string[] = [], soft: string[] = [];
    const all = (team: number) => [...new Set([...(team === win ? w0 : l0), ...during.filter((k) => d.heroes[k.target].team === team).map((k) => k.target), ...during.filter((k) => k.hero >= 0 && d.heroes[k.hero].team === team).map((k) => k.hero)])];
    const wa = all(win), la = all(lose), sum = (xs: number[], key: "net_worth" | "level") => xs.reduce((a, sl) => a + val(sl, key, f.t0), 0);
    // 4. what shaped it: a smoke that started it, the Aegis, a tower, spell immunity used
    const bkb = (team: number) => d.events.filter((e) => e.type === "item_use" && e.name === "black_king_bar" && e.t >= f.t0 - 3 && e.t <= f.t1 && e.hero >= 0 && d.heroes[e.hero].team === team).length;
    const wb = bkb(win), lb = bkb(lose);
    if (wb !== lb) why.push(`Black King Bar was used ${wb} time${wb === 1 ? "" : "s"} by ${SIDE(win)} and ${lb} by ${SIDE(lose)}.`);
    const opener = smokes.find((m) => m.end >= f.t0 - 20 && m.t <= f.t0 && m.heroes.length >= 2);
    if (opener) why.push(`${SIDE(opener.team)} came out of a smoke (${fmtClock(opener.t)}), so they chose where it started${opener.team === win ? "" : ", but it was not enough"}.`);
    const tw = towerNear(f.x, f.y, f.t0, 1300);
    if (tw) why.push(`It was fought next to a ${SIDE(tw.team)} tower, which hits the ${SIDE(tw.team === 2 ? 3 : 2)} heroes for free.`);
    const aegis = [...d.events].reverse().find((e) => (e.type === "aegis_pickup" || e.type === "aegis_stolen") && e.t <= f.t0 && e.t >= f.t0 - 300 && e.hero >= 0);
    if (aegis && [...wa, ...la].includes(aegis.hero)) why.push(`${name(aegis.hero)} was carrying the Aegis, a second life for ${SIDE(d.heroes[aegis.hero].team)}.`);
    // 5. then who arrived late, and the gold and levels of the heroes who were there
    // 2. who arrived during the fight
    for (const team of [win, lose]) {
      const lateSlots = there(f.t1, team).filter((sl) => !(team === win ? w0 : l0).includes(sl) && kills.every((k) => !(k.target === sl && k.t >= f.t0 && k.t <= f.t1 && k.t < f.t0 + 2)));
      const joined = d.heroes.filter((h) => h.team === team && !(team === win ? w0 : l0).includes(h.slot) && (lateSlots.includes(h.slot) || kills.some((k) => k.t >= f.t0 && k.t <= f.t1 && (k.hero === h.slot || k.target === h.slot)))).map((h) => name(h.slot));
      if (joined.length) late.push(`${list(joined)} joined for ${SIDE(team)} after it began${team === win ? ", which tipped it" : ", but too late to turn it"}.`);
    }
    // 4. gold and levels of the heroes who were actually there
    if (wa.length && la.length) {
      const wg = sum(wa, "net_worth"), lg = sum(la, "net_worth"), wl = sum(wa, "level") / wa.length, ll = sum(la, "level") / la.length;
      const wAvg = wg / wa.length, lAvg = lg / la.length;   // per hero, so a side that simply brought more heroes does not look richer
      if (Math.abs(wAvg - lAvg) > 1500) soft.push(wAvg > lAvg ? `${SIDE(win)}'s heroes there were richer: ${gold(wAvg)} each on average against ${gold(lAvg)}.`
        : `${SIDE(lose)}'s heroes there were richer (${gold(lAvg)} each against ${gold(wAvg)}), so items did not decide this one.`);
      if (Math.abs(wl - ll) >= 1) soft.push(`${SIDE(wl > ll ? win : lose)} were ${Math.abs(wl - ll).toFixed(1)} levels ahead on average.`);
    }
    why.push(...late, ...soft);
    if (isNight(f.t0)) why.push("It was night, when the side that sees the other first usually gets the opening.");
    why.splice(MAX_REASONS);
    // result: the trade, the gold swing and what the winners took with it
    const after = d.events.find((e) => (e.type === "roshan_kill" || e.type === "building_kill" || e.type === "tormentor_kill") && e.t > f.t1 && e.t <= f.t1 + 90 && (e.type === "building_kill" ? (/goodguys|good_/.test(e.name || "") ? 3 : 2) : e.team) === win);
    const took = !after ? "" : after.type === "roshan_kill" ? ` They turned it into Roshan at ${fmtClock(after.t)}.` : after.type === "tormentor_kill" ? ` They turned it into the Tormentor at ${fmtClock(after.t)}.` : ` They turned it into a building at ${fmtClock(after.t)}.`;
    const even = rk === dk, swingTo = f.swing > 0 ? 2 : 3;
    out.push({ t0: f.t0, t1: f.t1, kind: "fight", team: win, title: `Fight ${f.where} at ${fmtClock(f.t0)}: ${even ? "an even trade" : `${SIDE(win)} win it`}`, labels: ["What happened", "Why it went that way", "Result"],
      plan: even ? `Both sides got ${rk} kill${rk === 1 ? "" : "s"} in ${Math.round(f.t1 - f.t0)} seconds; ${SIDE(win)} came out ahead on gold.` : `${SIDE(win)} got ${win === 2 ? rk : dk} kill${(win === 2 ? rk : dk) === 1 ? "" : "s"} for ${win === 2 ? dk : rk} in ${Math.round(f.t1 - f.t0)} seconds.`, why,
      result: (Math.abs(f.swing) < 300 ? "The gold barely moved." : swingTo === win ? `A swing of ${gold(f.swing)} gold towards ${SIDE(win)}.` : `${SIDE(win)} won the kills, but the gold went ${gold(f.swing)} towards ${SIDE(swingTo)}: the heroes they lost were worth more.`) + took,
      what: "A fight here is a run of at least three kills close together in time and place. The reasons are read from where every hero stood, what they were worth and what was used; they do not see spell timing or mistakes in execution." });
  }

  // ---- a support standing guard while a core farms somewhere risky ----
  if (roles.length >= 10) {
    const covers: { core: number; sup: number; t0: number; t1: number }[] = [], STEP = 5, end = d.frames.t[d.frames.t.length - 1];
    for (const sup of d.heroes.filter((h) => pos(h.slot) >= 4)) for (const core of d.heroes.filter((h) => h.team === sup.team && pos(h.slot) >= 1 && pos(h.slot) <= 2)) {
      let run: { t0: number; t1: number } | null = null;
      for (let t = 600; t <= end; t += STEP) {   // after the laning stage, where standing together is simply the lane
        const a = heroAt(d, sup.slot, t), b = heroAt(d, core.slot, t), risky = core.team === 2 ? b.x + b.y > -6500 : b.x + b.y < 6500;   // anywhere outside their own base
        const farming = val(core.slot, "lh", t + 15) - val(core.slot, "lh", t - 15) >= 3;
        const quiet = !fights.some((f) => t >= f.t0 - 10 && t <= f.t1 + 10) && !d.heroes.some((h) => h.team !== core.team && (() => { const e = heroAt(d, h.slot, t); return e.alive && Math.hypot(e.x - b.x, e.y - b.y) < 1300; })());
        const ok = a.alive && b.alive && risky && farming && quiet && Math.hypot(a.x - b.x, a.y - b.y) < 1400 && !d.static.some((bd) => bd.kind === "tower" && bd.team === core.team && (bd.death_t == null || t < bd.death_t) && Math.hypot(bd.x - b.x, bd.y - b.y) < 2200);
        if (ok) run = run ? { t0: run.t0, t1: t } : { t0: t, t1: t };
        else if (run && t - run.t1 > 15) { if (run.t1 - run.t0 >= 40) covers.push({ core: core.slot, sup: sup.slot, ...run }); run = null; }
      }
    }
    covers.sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0));
    const kept: typeof covers = [];
    for (const c of covers) if (kept.length < 8 && !kept.some((k) => k.core === c.core && c.t0 < k.t1 + 60 && c.t1 > k.t0 - 60)) kept.push(c);
    for (const c of kept) {
      const team = d.heroes[c.core].team, b = heroAt(d, c.core, c.t0), why: string[] = [];
      const mates = d.heroes.filter((h) => h.team === team).sort((x, y) => val(y.slot, "net_worth", c.t0) - val(x.slot, "net_worth", c.t0));
      const deep = team === 2 ? b.x + b.y > 0 : b.x + b.y < 0;
      why.push(`${name(c.core)}${role(c.core)} was farming ${areaName(d, b.x, b.y)}, ${deep ? "on the enemy side of the map and " : ""}out of reach of ${SIDE(team)}'s towers: where a core farming alone gets picked off.`);
      if (mates[0].slot === c.core) why.push(`${name(c.core)} was ${SIDE(team)}'s richest hero (${gold(val(c.core, "net_worth", c.t0))}), so losing them costs the most.`);
      let closest = { slot: -1, dist: 1e9 };
      for (let t = c.t0; t <= c.t1; t += 5) for (const h of d.heroes) { if (h.team === team) continue; const e = heroAt(d, h.slot, t); if (!e.alive) continue; const cb = heroAt(d, c.core, t), dist = Math.hypot(e.x - cb.x, e.y - cb.y); if (dist < closest.dist) closest = { slot: h.slot, dist }; }
      if (closest.slot >= 0 && closest.dist >= 1300 && closest.dist < 4000) why.push(`${name(closest.slot)} came within ${(Math.round(closest.dist / 100) * 100).toLocaleString("en")} units during that time: with a second hero there, a lone ganker has to think twice.`);
      why.push(`${name(c.sup)}${role(c.sup)} gives up their own farm to do it: a support's gold matters less than keeping the core alive and farming.`);
      if (isNight(c.t0)) why.push("It was night, when a hero farming alone sees a gank coming much later.");
      const lh = val(c.core, "lh", c.t1) - val(c.core, "lh", c.t0), died = kills.find((k) => k.target === c.core && k.t >= c.t0 && k.t <= c.t1 + 25);
      out.push({ t0: c.t0, t1: c.t1, kind: "cover", team, title: `${name(c.sup)} covers ${name(c.core)} at ${fmtClock(c.t0)}`, labels: ["What is happening", "Why", "Result"],
        plan: `${name(c.sup)} stays next to ${name(c.core)} for about ${Math.round((c.t1 - c.t0) / 5) * 5} seconds while they farm.`, why,
        result: died ? `${name(c.core)} still died at ${fmtClock(died.t)}.` : `${name(c.core)} took ${lh} last hits in that time and was not attacked.`,
        what: "Found from positions: a support within 1,400 units of a farming carry or mid for at least 40 seconds, outside the base and out of reach of a friendly tower, with no enemy on them. It cannot see intent, so a support who happened to be passing can be counted." });
    }
  }
  return out.sort((a, b) => a.t0 - b.t0);
}
