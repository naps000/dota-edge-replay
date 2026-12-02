import "server-only";
import { heroKey } from "@/lib/dota";
import { od, TTL } from "./client";

export interface HeroStat {
  id: number; name: string; localized_name: string; primary_attr: string; attack_type: string; roles: string[];
  pro_pick: number; pro_win: number; pro_ban: number; pub_pick: number; pub_win: number;
  [k: string]: unknown; // 1_pick .. 8_pick, 1_win .. 8_win
}

// Herald..Immortal are OpenDota's rank brackets 1..8. Bracket 8 (Immortal) is empty in OpenDota's feed at the time of writing.
export const BRACKETS = [
  { key: "all", label: "All ranks" }, { key: "1", label: "Herald" }, { key: "2", label: "Guardian" }, { key: "3", label: "Crusader" },
  { key: "4", label: "Archon" }, { key: "5", label: "Legend" }, { key: "6", label: "Ancient" }, { key: "7", label: "Divine" },
  { key: "8", label: "Immortal" }, { key: "pro", label: "Pro" },
] as const;
export type BracketKey = (typeof BRACKETS)[number]["key"];

export const getHeroStats = () => od<HeroStat[]>("/heroStats", TTL.heroStats);

export interface Hero { id: number; name: string; key: string; label: string; attr: string; roles: string[] }

export async function getHeroes(): Promise<Record<number, Hero>> {
  const out: Record<number, Hero> = {};
  for (const h of await getHeroStats()) out[h.id] = { id: h.id, name: h.name, key: heroKey(h.name), label: h.localized_name, attr: h.primary_attr, roles: h.roles };
  return out;
}

// Item id -> { internal name ("blink"), display name ("Blink Dagger") }. One call a day; the response is about 350 KB, under Next's 2 MB cache limit.
export interface ItemInfo { name: string; label: string }
export async function getItems(): Promise<Record<string, ItemInfo>> {
  const raw = await od<Record<string, { id: number; dname?: string }>>("/constants/items", TTL.constants);
  const out: Record<string, ItemInfo> = {};
  for (const [name, it] of Object.entries(raw)) out[String(it.id)] = { name, label: it.dname || name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) };
  return out;
}

export const num = (v: unknown) => (typeof v === "number" ? v : 0);
