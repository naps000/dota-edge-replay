// Schema of the per-match JSON produced by parser/cmd/extract (schema 2).
export type Team = 2 | 3; // 2 = Radiant, 3 = Dire

export interface HeroInfo {
  slot: number;
  name: string; // npc_dota_hero_*
  team: Team;
  player_id: number;
}

export type SeriesKey =
  | "x" | "y" | "hp" | "max_hp" | "mana" | "max_mana" | "level" | "alive"
  | "net_worth" | "gold" | "xp" | "lh" | "dn";

export interface StaticEnt {
  kind: string; // tower | barracks | ancient | fountain | shop | outpost | watcher | lotus_pool | wisdom_shrine | twin_gate | tormentor_spawner | roshan_spawner | neutral_camp | neutral_stash | marker | effigy | filler
  name: string;
  team: number;
  x: number;
  y: number;
  death_t?: number;
}

export interface Ward {
  type: "obs" | "sentry";
  team: number;
  x: number;
  y: number;
  t0: number;
  t1: number | null;
  killed: boolean;
  owner: number;
}

export interface GameEvent {
  t: number;
  type: string; // kill | first_blood | building_kill | roshan_kill | roshan_spawn | aegis_* | tormentor_* | purchase | ability | item_use | deward
  hero: number;
  target: number;
  name?: string;
  team?: number;
  x?: number;
  y?: number;
  extra?: string;
}

export interface InvChange {
  t: number;
  items: string[]; // 0-5 main, 6-8 backpack, 9 TP, 10 neutral, 11 enchantment
}

export interface MatchMeta {
  match_id: string;
  patch: string;
  game_build: number;
  parser: string;
  tick_rate: number;
  game_end_t: number;
  focus_slot: number;
  bounds: Record<string, [number, number]>;
  start_time?: number;
  duration?: number;
  radiant_win?: boolean;
  radiant_score?: number;
  dire_score?: number;
  source?: Record<string, string>;
}

export interface MatchData {
  schema: number;
  meta: MatchMeta;
  heroes: HeroInfo[];
  frames: { t: number[]; heroes: Record<SeriesKey, number[]>[] };
  creeps: { t: number[]; rows: number[][]; unit_types: string[] };
  static: StaticEnt[];
  wards: Ward[];
  events: GameEvent[];
  inventory: InvChange[][];
}

export interface MatchSummary {
  match_id: string;
  patch: string;
  start_time: number;
  duration: number;
  radiant_win: boolean;
  radiant_score: number;
  dire_score: number;
  heroes: { name: string; team: Team }[];
  focus_slot: number;
  file: string;
  bytes: number;
}
