import type { Metadata } from "next";
import Link from "next/link";
import HeroStatsTable, { type BracketOpt, type HeroRow } from "@/components/HeroStatsTable";
import { BRACKETS, getHeroStats, num } from "@/lib/opendota/constants";

export const metadata: Metadata = { title: "Hero stats by rank", description: "Pick rate and win rate for every Dota 2 hero by rank bracket, from OpenDota." };
// Rendered per request; the OpenDota response itself is data-cached for 24 h, so this is one upstream call per day.
export const dynamic = "force-dynamic";

export default async function HeroStats() {
  const stats = await getHeroStats();
  const rows: HeroRow[] = stats.map((h) => {
    const b: HeroRow["b"] = { pro: { pick: h.pro_pick, win: h.pro_win, ban: h.pro_ban }, all: { pick: h.pub_pick, win: h.pub_win } };
    for (let i = 1; i <= 8; i++) b[String(i)] = { pick: num(h[`${i}_pick`]), win: num(h[`${i}_win`]) };
    return { id: h.id, key: h.name.replace("npc_dota_hero_", ""), name: h.name, label: h.localized_name, attr: h.primary_attr, b };
  });
  const brackets: BracketOpt[] = BRACKETS.map((x) => ({
    key: x.key, label: x.label, total: rows.reduce((n, r) => n + (r.b[x.key]?.pick ?? 0), 0),
    note: x.key === "8" ? "OpenDota currently reports no separate Immortal bracket" : undefined,
  }));
  return (
    <div className="index">
      <section className="hero-band">
        <h1>Hero <em>stats</em> by rank</h1>
        <p>Pick rate and win rate for every hero, from Herald to Divine and pro games, as sampled by OpenDota. Sort any column, then open a hero for items, matchups and our replays.</p>
        <p className="mut small">Looking for how high-level players <i>play</i> a hero? See the <Link href="/heroes/">hero guides</Link> and the <Link href="/meta/">draft meta</Link>, built from our own replays.</p>
      </section>
      <HeroStatsTable rows={rows} brackets={brackets} />
    </div>
  );
}
