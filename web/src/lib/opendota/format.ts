// Pure helpers (no server-only import) shared by server and client components.
export const TIER_NAMES = ["Unranked", "Herald", "Guardian", "Crusader", "Archon", "Legend", "Ancient", "Divine", "Immortal"];

export function rankInfo(tier: number | null | undefined, leaderboard?: number | null) {
  if (!tier) return { tier: 0, star: 0, label: "Unranked", icon: null as string | null, starIcon: null as string | null };
  const t = Math.floor(tier / 10), s = tier % 10;
  const label = t === 8 ? (leaderboard ? `Immortal #${leaderboard}` : "Immortal") : `${TIER_NAMES[t] ?? "Rank"} ${s}`;
  // Medal art is hotlinked from OpenDota's site (Valve's artwork).
  const base = "https://www.opendota.com/assets/images/dota2/rank_icons";
  return { tier: t, star: s, label, icon: `${base}/rank_icon_${t}.png`, starIcon: t < 8 && s > 0 ? `${base}/rank_star_${s}.png` : null };
}

export const pct = (w: number, g: number, d = 1) => (g > 0 ? `${((100 * w) / g).toFixed(d)}%` : "–");
export const dur = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const dayFmt = new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
export const day = (unixSeconds: number) => dayFmt.format(new Date(unixSeconds * 1000));

const MODES: Record<number, string> = {
  1: "All Pick", 2: "Captains Mode", 3: "Random Draft", 4: "Single Draft", 5: "All Random", 8: "Reverse CM", 12: "Least Played",
  16: "Captains Draft", 17: "Balanced Draft", 18: "Ability Draft", 21: "1v1 Mid", 22: "All Pick", 23: "Turbo", 24: "Mutation",
};
export const modeName = (mode: number, lobby?: number) => `${lobby === 7 ? "Ranked " : ""}${MODES[mode] ?? `Mode ${mode}`}`;
export const LANE_ROLES: Record<string, string> = { "1": "Safe lane", "2": "Mid", "3": "Off lane", "4": "Jungle" };

const STEAM64_BASE = BigInt("76561197960265728");
// Accepts a 32-bit account id, a Steam ID64, or a pasted profile / OpenDota / Dotabuff / STRATZ link. Returns the 32-bit id or null.
export function parseAccountId(input: string): number | null {
  const s = input.trim();
  const m = s.match(/(?:profiles|players|player)\/(\d{3,20})/i) ?? s.match(/^(\d{3,20})$/);
  if (!m) return null;
  let n = BigInt(m[1]);
  if (n >= STEAM64_BASE) n -= STEAM64_BASE;
  return n > BigInt(0) && n < BigInt(4294967296) ? Number(n) : null;
}
