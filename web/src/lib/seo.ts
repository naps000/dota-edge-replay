// Shared pieces for search engines and answer engines: the site's address, structured data helpers, and the
// question-and-answer pairs a hero page shows (the same text goes into the page and into its FAQ markup).
import type { HeroGuide } from "./guides";
import { ROLE } from "./guides";

export const SITE = "https://d2edge.com";
export const SITE_NAME = "DOTA EDGE";
export const PATCH = "7.42a";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const sign = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");   // safe inside a <script> tag
}

export const breadcrumbs = (items: [string, string][]) => ({
  "@context": "https://schema.org", "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${path}` })),
});

// Short, self-contained answers about one hero, each built from the dataset. Empty answers are left out.
export function heroFaq(h: HeroGuide): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [], main = h.roles[String(h.main_role)] || Object.values(h.roles)[0];
  const role = (ROLE[String(h.main_role)] || "").toLowerCase(), c = main?.charts as any;
  if (h.win != null) {
    out.push({ q: `Is ${h.name} good in Dota 2 patch ${PATCH}?`,
      a: `${h.name} wins ${(h.win * 100).toFixed(1)}% of Divine and Immortal ranked games in patch ${PATCH} and is picked in ${Math.round((h.pick ?? 0) * 100)}% of them. It is played mostly as ${role}${main ? ` (${Math.round(main.share * 100)}% of its games)` : ""}.` });
  }
  if (c?.lh?.length === 4) {
    out.push({ q: `How many last hits should ${h.name} have at 10 minutes?`,
      a: `High-level ${h.name} players in the ${role} role have about ${c.lh[0]} last hits at 5:00, ${c.lh[1]} at 10:00, ${c.lh[2]} at 15:00 and ${c.lh[3]} at 20:00. These are medians from top-bracket games in patch ${PATCH}.` });
  }
  if (c?.items?.length) {
    out.push({ q: `What items do high-level players build on ${h.name}?`,
      a: `The usual ${role} build, with median completion times: ${c.items.slice(0, 5).map((i: any) => `${i.name} by ${mmss(i.t)} (${Math.round(i.rate * 100)}% of games)`).join(", ")}.` });
  }
  const bad = h.matchups.countered_by || h.matchups.bad_vs || [];
  if (bad.length) out.push({ q: `Who counters ${h.name}?`, a: `${h.name} does worst against ${bad.slice(0, 5).map((m) => `${m.name} (${sign(-Math.abs(m.points))} win-rate points)`).join(", ")}, measured across ranked All Pick matches after allowing for how strong each hero is overall.` });
  const good = h.matchups.good_vs || [];
  if (good.length) out.push({ q: `Who is ${h.name} good against?`, a: `${h.name} does best against ${good.slice(0, 5).map((m) => `${m.name} (${sign(Math.abs(m.points))})`).join(", ")}.` });
  const mates = h.matchups.partners || [];
  if (mates.length) out.push({ q: `Which heroes work well with ${h.name}?`, a: `${h.name}'s best partners are ${mates.slice(0, 5).map((m) => `${m.name} (${sign(Math.abs(m.points))})`).join(", ")}.` });
  return out;
}

export const faqLd = (qa: { q: string; a: string }[]) => ({
  "@context": "https://schema.org", "@type": "FAQPage",
  mainEntity: qa.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
});
