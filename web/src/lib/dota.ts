// Valve CDN asset URLs (hotlinked, not redistributed). © Valve Corporation.
const CDN = "https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react";
export const heroKey = (n: string) => n.replace("npc_dota_hero_", "");
export const heroIcon = (n: string) => `${CDN}/heroes/icons/${heroKey(n)}.png`;
export const heroPortrait = (n: string) => `${CDN}/heroes/${heroKey(n)}.png`;
export const abilityIcon = (n: string) => `${CDN}/abilities/${n}.png`;
export const itemIcon = (n: string) => `${CDN}/items/${n.replace(/^item_/, "")}.png`;

const SHORT: Record<string, string> = {
  necrolyte: "Necro", antimage: "AM", dragon_knight: "DK", chaos_knight: "CK", skywrath_mage: "Sky", dawnbreaker: "Dawn",
  batrider: "Bat", queenofpain: "QoP", nevermore: "SF", obsidian_destroyer: "OD", windrunner: "WR", zuus: "Zeus",
  furion: "Prophet", shredder: "Timber", life_stealer: "LS", magnataur: "Magnus", witch_doctor: "WD", nyx_assassin: "Nyx",
  faceless_void: "Void", phantom_assassin: "PA", phantom_lancer: "PL", templar_assassin: "TA", keeper_of_the_light: "KotL",
  ancient_apparition: "AA", vengefulspirit: "Venge", rattletrap: "Clock", wisp: "Io", doom_bringer: "Doom", abyssal_underlord: "Underlord",
  skeleton_king: "WK", treant: "Treant", centaur: "Centaur", crystal_maiden: "CM", shadow_shaman: "Shaman", storm_spirit: "Storm",
  ember_spirit: "Ember", earth_spirit: "Earth", void_spirit: "Void Sp.", monkey_king: "MK", sand_king: "SK", night_stalker: "NS",
  spirit_breaker: "Bara", winter_wyvern: "Wyvern", primal_beast: "PB", marci: "Marci", muerta: "Muerta", ringmaster: "Ringmaster",
};
export function heroShort(n: string): string {
  const k = heroKey(n);
  if (SHORT[k]) return SHORT[k];
  return k.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}
export const unitShort = (n: string) => n.replace(/^npc_dota_(neutral_|creep_)?/, "").replace(/_/g, " ");

export const TEAM_COLOR: Record<number, string> = { 2: "#3ec46d", 3: "#e0503c" };
export const TEAM_NAME: Record<number, string> = { 2: "Radiant", 3: "Dire" };

export function fmtClock(t: number): string {
  const s = Math.round(Math.abs(t));
  return (t < 0 ? "-" : "") + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
