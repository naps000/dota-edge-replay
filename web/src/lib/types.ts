// In-memory shape of a match after lib/load.ts has decoded the schema-3 JSON written by parser/cmd/extract.
export type Team = 2 | 3; // 2 = Radiant, 3 = Dire
export type Tier = "pro" | "high_mmr" | "personal";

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
  type: string; // kill | building_kill | roshan_kill | roshan_spawn | aegis_* | tormentor_* | purchase | ability | item_use | deward | invis | tree_cut | tree_grow
  hero: number;
  target: number;
  name?: string;
  team?: number;
  x?: number;   // kills: where the victim died. Casts (newer replays): the point or hero it was aimed at
  y?: number;
  extra?: string;
  t1?: number;  // interval events (invis): when it ended
}

export interface InvChange {
  t: number;
  items: string[]; // 0-5 main, 6-8 backpack, 9 TP, 10 neutral, 11 enchantment
}

export interface MatchMeta {
  match_id: string;
  patch: string;
  game_end_t: number;
  focus_slot: number;
  bounds: Record<string, [number, number]>;
  radiant_win?: boolean;
  tier?: Tier;
  league?: string;
  teams?: [string, string];
}

export const enum CreepKind { Radiant, Dire, Neutral, Roshan, Tormentor, Courier }

// Every creep is a track of contiguous 2 s samples. Track i owns samples [off[i], off[i] + len[i]) of x/y/hp
// and is alive from sample index start[i].
export interface Creeps {
  t: number[];
  kind: Uint8Array;  // CreepKind per track
  big: Uint8Array;   // 1 = siege creep
  ranged: Uint8Array; // 1 = ranged lane creep
  team: Uint8Array;  // 2 Radiant, 3 Dire, anything else neutral
  utype: Uint16Array; // index into names
  names: string[];   // unit names (npc_dota_neutral_kobold, ...)
  start: Int32Array;
  len: Int32Array;
  off: Int32Array;
  x: Int16Array;
  y: Int16Array;
  hp: Uint8Array;
  bySample: Int32Array[]; // track ids alive at each sample
}

export interface MatchData {
  meta: MatchMeta;
  heroes: HeroInfo[];
  frames: { t: number[]; heroes: Record<SeriesKey, Int32Array>[] };
  creeps: Creeps;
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
  file?: string;      // legacy schema-3 JSON under /data (gzip)
  bytes?: number;
  core?: string;      // DETL core file URL (Vercel Blob): heroes, events, wards, inventory
  creeps?: string;    // DETL creeps file URL, loaded lazily
  core_bytes?: number;
  creeps_bytes?: number;
  bracket?: string;   // pro | immortal | divine | personal
  tier?: Tier;
  league?: string;
  teams?: [string, string];
}
