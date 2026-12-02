import type { Metadata } from "next";
import Link from "next/link";
import { readDraft, readSite } from "@/lib/site";
import { fmtClock, heroIcon, itemIcon } from "@/lib/dota";
import MetaTable from "@/components/MetaTable";

export const metadata: Metadata = { title: "Dota 2 meta by role (patch 7.42a)", description: "The strongest Dota 2 heroes by role in patch 7.42a, the best hero pairs and the usual item timings, from about 380,000 Divine-and-above ranked All Pick matches." };

export default function Meta() {
  const site = readSite(), draft = readDraft();
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  // strongest counters and partnerships across all pairs with enough games
  const pairs = (m: number[][] | undefined, symmetric: boolean) => {
    const out: { a: string; b: string; v: number }[] = [];
    if (!draft || !m) return out;
    draft.order.forEach((a, i) => draft.order.forEach((b, j) => {
      if (i !== j && (!symmetric || i < j) && names[a] && names[b] && (draft.heroes[a]?.pick ?? 0) >= 0.02 && (draft.heroes[b]?.pick ?? 0) >= 0.02) out.push({ a, b, v: m[i][j] / 10 });
    }));
    return out.sort((x, y) => y.v - x.v).slice(0, 12);
  };
  const counters = pairs(draft?.vs, false), partners = pairs(draft?.with, true);
  const Pair = ({ p, word }: { p: { a: string; b: string; v: number }; word: string }) => (
    <li>
      <Link href={`/hero/${p.a}/`} className="muchip inline"><img src={heroIcon(p.a)} alt="" width={22} height={22} loading="lazy" />{names[p.a]}</Link>
      <span className="mut"> {word} </span>
      <Link href={`/hero/${p.b}/`} className="muchip inline"><img src={heroIcon(p.b)} alt="" width={22} height={22} loading="lazy" />{names[p.b]}</Link>
      <b className="rad"> +{p.v.toFixed(1)}</b>
    </li>
  );
  return (
    <div className="prose data guide">
      <h1>Meta</h1>
      <p>What is strong on the current patch, from {(draft?.matches ?? 0).toLocaleString("en")} Divine-and-above ranked All Pick matches.
        Click a column to sort; click a hero for its guide.</p>

      <h2>Heroes</h2>
      <MetaTable heroes={site.meta.heroes} />

      <div className="gcols" style={{ marginTop: 28 }}>
        <div>
          <h2>Strongest counters</h2>
          <ul className="pairs">{counters.map((p) => <Pair key={p.a + p.b} p={p} word="beats" />)}</ul>
        </div>
        <div>
          <h2>Best partners</h2>
          <ul className="pairs">{partners.map((p) => <Pair key={p.a + p.b} p={p} word="with" />)}</ul>
        </div>
      </div>
      <p className="mut small">Points of win rate beyond what both heroes&apos; overall strength predicts. Only heroes picked in at least 2% of games.</p>

      <h2>Most-bought items</h2>
      <p className="mut small">Share of hero-games in which the item is bought, and its usual time, across all heroes and positions (top-bracket benchmark sample). Starting items and basic boots are left out.</p>
      <div className="itemgrid">
        {site.meta.items.map((i) => (
          <div key={i.item} className="itemcell" title={i.name}>
            <img src={itemIcon(i.item)} alt="" loading="lazy" /><span><b>{i.name}</b><small>{Math.round(i.rate * 100)}% · {fmtClock(i.t)}</small></span>
          </div>
        ))}
      </div>
    </div>
  );
}
