import fs from "node:fs";
import path from "node:path";

export interface GuideCharts {
  lh?: number[]; gold?: number[]; lh_base?: number[]; gold_base?: number[];
  items?: { item: string; name: string; t: number; rate: number }[];
  zones?: Record<string, Record<string, number>>; inv?: Record<string, [number, number]>;
}
export interface GuideRole { share: number; games: number; wide_games: number; against: string[]; with: string[]; playing: string[]; charts?: GuideCharts }
export interface Matchup { hero: string; name: string; points: number }
export interface HeroGuide {
  name: string; win: number | null; pick: number | null; main_role: number;
  roles: Record<string, GuideRole>;
  matchups: { good_vs?: Matchup[]; bad_vs?: Matchup[]; countered_by?: Matchup[]; partners?: Matchup[] };
}

export const ROLE: Record<string, string> = { 1: "Carry", 2: "Mid", 3: "Offlane", 4: "Soft support", 5: "Hard support" };

// Read at build time (static export). Written by pipeline/guides.py.
export function readGuides(): { matches: number; draft_matches: number; heroes: Record<string, HeroGuide> } {
  const p = path.join(process.cwd(), "public", "data", "guides.json");
  if (!fs.existsSync(p)) return { matches: 0, draft_matches: 0, heroes: {} };
  return JSON.parse(fs.readFileSync(p, "utf8"));
}
