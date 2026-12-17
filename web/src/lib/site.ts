import fs from "node:fs";
import path from "node:path";

export interface SiteData {
  typical?: Record<string, number>;   // usual times in high-level games, in seconds: first_smoke, first_roshan, first_tormentor, first_tower
  totals: { replays: number; analysed: number; draft: number; all: number; heroes: number; patch?: string; newest_match?: string; built?: string };
  roles: Record<string, string>;
  notes: Record<string, Record<string, [number, string, string][]>>;
  bench: Record<string, Record<string, number>>;
  meta: {
    heroes: { key: string; name: string; win: number | null; pick: number | null; games: number; role: number; roles: Record<string, number> }[];
    items: { item: string; name: string; rate: number; t: number }[];
  };
}

const read = (file: string) => {
  const p = path.join(process.cwd(), "public", "data", file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
};

// Read at build time (static export). Written by pipeline/site_data.py.
export function readSite(): SiteData {
  return read("site.json") ?? { totals: { replays: 0, analysed: 0, draft: 0, all: 0, heroes: 0 }, roles: {}, notes: {}, bench: {}, meta: { heroes: [], items: [] } };
}

export interface Draft { matches: number; order: string[]; heroes: Record<string, { games: number; pick: number; win: number }>; vs: number[][]; with: number[][] }
export function readDraft(): Draft | null {
  return read("draft.json");
}

// One replay, trimmed to what the finder needs (the full index is 800 KB).
export interface MatchLite {
  id: string; tier: string; bracket: string; patch: string; start: number; dur: number; rw: boolean; rs: number; ds: number;
  heroes: string[]; pos: string; focus: number; teams?: [string, string]; league?: string;
}

// The replay list trimmed for the browser, shared by the finder and the review page.
export function liteMatches(matches: any[], roles: Record<string, string>): MatchLite[] {
  return matches.map((m) => ({
    id: m.match_id, tier: m.tier || "personal", bracket: m.bracket || m.tier || "personal", patch: m.patch, start: m.start_time, dur: m.duration,
    rw: m.radiant_win, rs: m.radiant_score, ds: m.dire_score, heroes: m.heroes.map((h: any) => h.name.replace("npc_dota_hero_", "")),
    pos: roles[m.match_id] || "", focus: m.focus_slot, teams: m.teams, league: typeof m.league === "string" ? m.league.trim() : m.league,
  }));
}
