import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readGuides, ROLE, type Matchup } from "@/lib/guides";
import { heroIcon } from "@/lib/dota";

export const dynamicParams = false;
type Props = { params: Promise<{ key: string }> };

export function generateStaticParams() {
  return Object.keys(readGuides().heroes).map((key) => ({ key }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key } = await params;
  return { title: `${readGuides().heroes[key]?.name ?? key} guide` };
}

// "Lane: wins it in ..." -> bold label before the colon
function Line({ text }: { text: string }) {
  const cut = text.indexOf(": ");
  return cut > 0 && cut < 28 ? <li><b>{text.slice(0, cut + 1)}</b>{text.slice(cut + 1)}</li> : <li>{text}</li>;
}

function Chips({ title, list }: { title: string; list?: Matchup[] }) {
  if (!list?.length) return null;
  return (
    <div className="mu">
      <h3>{title}</h3>
      {list.map((m) => (
        <Link key={m.hero} href={`/hero/${m.hero}/`} className="muchip">
          <img src={heroIcon(`npc_dota_hero_${m.hero}`)} alt="" width={22} height={22} loading="lazy" />{m.name}
          <b>{m.points > 0 ? "+" : ""}{m.points}</b>
        </Link>
      ))}
    </div>
  );
}

export default async function HeroPage({ params }: Props) {
  const { key } = await params;
  const h = readGuides().heroes[key];
  if (!h) notFound();
  const roles = Object.entries(h.roles).sort((a, b) => b[1].share - a[1].share);
  return (
    <div className="prose guide">
      <p><Link href="/heroes/">← All heroes</Link></p>
      <h1><img src={heroIcon(`npc_dota_hero_${key}`)} alt="" width={36} height={36} /> {h.name}</h1>
      <p className="mut">
        {h.win != null && <>Wins {(h.win * 100).toFixed(1)}% of top-bracket ranked games, picked in {Math.round((h.pick ?? 0) * 100)}%. </>}
        Played as {roles.map(([r, v]) => `${ROLE[r].toLowerCase()} (${Math.round(v.share * 100)}%)`).join(", ")}.
      </p>
      <div className="mugrid">
        <Chips title="Countered by" list={h.matchups.countered_by} />
        <Chips title="Good against" list={h.matchups.good_vs} />
        <Chips title="Best partners" list={h.matchups.partners} />
      </div>
      <p className="mut small">Matchup numbers are points of win rate beyond what both heroes&apos; overall strength predicts.</p>
      {roles.map(([r, v]) => (
        <section key={r}>
          <h2>As {ROLE[r].toLowerCase()} <span className="mut">· {v.wide_games} benchmark games, {v.games} parsed replays</span></h2>
          <div className="gcols">
            <div><h3 className="dire">Playing against {h.name}</h3><ul>{v.against.map((t, i) => <Line key={i} text={t} />)}</ul></div>
            <div><h3 className="rad">Playing with {h.name}</h3><ul>{v.with.map((t, i) => <Line key={i} text={t} />)}</ul>
              <h3 style={{ color: "var(--gold)" }}>Playing {h.name}</h3><ul>{v.playing.map((t, i) => <Line key={i} text={t} />)}</ul></div>
          </div>
        </section>
      ))}
    </div>
  );
}
