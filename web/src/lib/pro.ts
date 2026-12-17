import { readIndex } from "./index-data";

// Professional matches in the replay library, grouped by tournament. Read at build time from the replay index.
export interface ProMatch { id: string; league: string; teams: [string, string]; rw: boolean; rs: number; ds: number; dur: number; start: number; patch: string; heroes: string[] }
export interface ProTeam { name: string; games: number; wins: number }
export interface ProLeague { name: string; matches: ProMatch[]; teams: ProTeam[]; first: number; last: number }

export function proMatches(): ProMatch[] {
  return (readIndex().matches as any[])
    .filter((m) => m.tier === "pro" && m.league && Array.isArray(m.teams) && m.teams[0] && m.teams[1])
    .map((m) => ({
      id: m.match_id, league: String(m.league).trim(), teams: [m.teams[0], m.teams[1]] as [string, string], rw: m.radiant_win, rs: m.radiant_score, ds: m.dire_score,
      dur: m.duration, start: m.start_time, patch: m.patch, heroes: m.heroes.map((h: any) => h.name.replace("npc_dota_hero_", "")),
    }))
    .sort((a, b) => b.start - a.start);
}

// Tournaments with enough replays and named teams to be worth a section. Small show matches and unnamed lobbies stay in the replay finder only.
export function proLeagues(minGames = 5, minTeams = 4): ProLeague[] {
  const by = new Map<string, ProMatch[]>();
  for (const m of proMatches()) by.set(m.league, [...(by.get(m.league) || []), m]);
  return [...by.entries()].map(([name, matches]) => {
    const t = new Map<string, ProTeam>();
    for (const m of matches) m.teams.forEach((team, side) => {
      const row = t.get(team) || { name: team, games: 0, wins: 0 };
      row.games++; if ((side === 0) === m.rw) row.wins++;
      t.set(team, row);
    });
    const teams = [...t.values()].sort((a, b) => b.wins - a.wins || b.games - a.games || a.name.localeCompare(b.name));
    return { name, matches, teams, first: Math.min(...matches.map((m) => m.start)), last: Math.max(...matches.map((m) => m.start)) };
  }).filter((l) => l.matches.length >= minGames && l.teams.length >= minTeams).sort((a, b) => b.matches.length - a.matches.length || b.last - a.last);
}
