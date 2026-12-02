import type { Metadata } from "next";
import Link from "next/link";
import { readGuides, ROLE } from "@/lib/guides";
import { heroIcon } from "@/lib/dota";

export const metadata: Metadata = { title: "Dota 2 hero guides from high-level games (patch 7.42a)", description: "A data-built guide for every Dota 2 hero: win rate, roles, last hits at 5, 10, 15 and 20 minutes, item build with timings, where the hero farms, counters and best partners." };

export default function Heroes() {
  const { heroes, matches, draft_matches } = readGuides();
  const list = Object.entries(heroes).sort((a, b) => a[1].name.localeCompare(b[1].name));
  return (
    <div className="index">
      <section className="hero-band">
        <h1>Hero <em>guides</em></h1>
        <p>How high-level players play each hero: against it, with it and as it. Every line is measured from{" "}
          {matches.toLocaleString("en")} parsed replays and {draft_matches.toLocaleString("en")} ranked matches, with its sample size.</p>
      </section>
      <div className="herogrid">
        {list.map(([key, h]) => (
          <Link key={key} href={`/hero/${key}/`} className="herocard">
            <img src={heroIcon(`npc_dota_hero_${key}`)} alt="" width={32} height={32} loading="lazy" />
            <span><b>{h.name}</b><small>{ROLE[h.main_role]}{h.win != null && ` · ${(h.win * 100).toFixed(1)}%`}</small></span>
          </Link>
        ))}
      </div>
    </div>
  );
}
