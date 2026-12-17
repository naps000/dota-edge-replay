import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readGuides, ROLE } from "@/lib/guides";
import { readIndex } from "@/lib/index-data";
import { readDraft, readSite } from "@/lib/site";
import { fmtClock, heroIcon, itemIcon } from "@/lib/dota";
import { PATCH, breadcrumbs, faqLd, heroFaq, jsonLd } from "@/lib/seo";
import MatchupTable, { type MatchupRow } from "@/components/MatchupTable";
import { EXT, liquipedia, opendota, valve } from "@/lib/sources";

export const dynamicParams = false;
type Props = { params: Promise<{ key: string }> };

export function generateStaticParams() {
  return Object.keys(readGuides().heroes).map((key) => ({ key }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key } = await params;
  const h = readGuides().heroes[key];
  if (!h) return { title: `${key} guide` };
  const role = (ROLE[String(h.main_role)] || "").toLowerCase(), c = h.roles[String(h.main_role)]?.charts as any;
  const description = `${h.name} in Dota 2 patch ${PATCH}: ${h.win != null ? `${(h.win * 100).toFixed(1)}% win rate in Divine and Immortal games, ` : ""}played as ${role}.`
    + `${c?.lh?.length === 4 ? ` Last hits ${c.lh[1]} at 10:00.` : ""}${c?.items?.length ? ` Build: ${c.items.slice(0, 3).map((i: any) => i.name).join(", ")}.` : ""} Counters, partners and replays.`;
  return { title: `${h.name} guide: build, timings and counters (${PATCH})`, description, openGraph: { title: `${h.name} guide · DOTA EDGE`, description, type: "article", url: "./", siteName: "DOTA EDGE", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] } };
}

// "Lane: wins it in ..." -> bold label before the colon
function Line({ text }: { text: string }) {
  const cut = text.indexOf(": ");
  return cut > 0 && cut < 28 ? <li><b>{text.slice(0, cut + 1)}</b>{text.slice(cut + 1)}</li> : <li>{text}</li>;
}

const MARKS = [5, 10, 15, 20];

// Last hits at 5/10/15/20 for this hero against a typical hero in the same position.
function FarmChart({ hero, base, name }: { hero: number[]; base?: number[]; name: string }) {
  const W = 320, H = 150, L = 34, B = 22, T = 10, max = Math.max(...hero, ...(base || [0])) * 1.1 || 1;
  const X = (i: number) => L + (i * (W - L - 24)) / 3, Y = (v: number) => T + (H - T - B) * (1 - v / max);
  const line = (a: number[]) => a.map((v, i) => `${i ? "L" : "M"}${X(i)},${Y(v)}`).join(" ");
  return (
    <figure className="chart">
      <figcaption>Last hits <span className="mut">· {name} <i className="key gold" /> against a typical hero in this position <i className="key grey" /></span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Last hits at 5, 10, 15 and 20 minutes: ${hero.join(", ")}`}>
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - 24} y1={Y(max * f)} y2={Y(max * f)} className="grid" /><text x={L - 5} y={Y(max * f) + 3} textAnchor="end">{Math.round(max * f)}</text></g>)}
        {MARKS.map((m, i) => <text key={m} x={X(i)} y={H - 6} textAnchor="middle">{m}:00</text>)}
        {base && <path d={line(base)} className="base" />}
        <path d={line(hero)} className="hero" />
        {hero.map((v, i) => <g key={i}><circle cx={X(i)} cy={Y(v)} r={3.5} className="dot" /><text x={X(i)} y={Y(v) - 8} textAnchor="middle" className="val">{v}</text></g>)}
      </svg>
    </figure>
  );
}

// Usual item timings on one time axis.
function ItemBar({ items }: { items: { item: string; name: string; t: number; rate: number }[] }) {
  const end = Math.max(1800, ...items.map((i) => i.t)) + 180;
  // four rows; an item takes the first row whose last icon is far enough behind it, so icons bought close together do not overlap
  const last = [-1e9, -1e9, -1e9, -1e9], gap = end * 0.13;
  const lanes = items.map((it) => { let row = last.findIndex((t) => it.t - t >= gap); if (row < 0) row = last.indexOf(Math.min(...last)); last[row] = it.t; return row; });
  return (
    <figure className="chart">
      <figcaption>Item timings <span className="mut">· median time, share of games</span></figcaption>
      <div className="itembar">
        {[0, 10, 20, 30, 40].filter((m) => m * 60 < end).map((m) => <span key={m} className="tick" style={{ left: `${(m * 60 * 100) / end}%` }}>{m}m</span>)}
        {items.map((i, k) => (
          <span key={i.item} className="pin" style={{ left: `${(i.t * 100) / end}%`, top: lanes[k] * 40 }} title={`${i.name}: ${fmtClock(i.t)}, bought in ${Math.round(i.rate * 100)}% of games`}>
            <img src={itemIcon(i.item)} alt={i.name} loading="lazy" /><b>{fmtClock(i.t)}</b>
          </span>
        ))}
      </div>
    </figure>
  );
}

const ZONES: [string, string, string][] = [["S", "Safe lane", "#35d07f"], ["M", "Mid lane", "#58a6ff"], ["O", "Off lane", "#ff5a47"], ["J", "Own jungle", "#e3b34f"],
  ["E", "Enemy side", "#b691ff"], ["R", "River", "#39c5cf"], ["B", "Base", "#6e7681"], ["X", "Enemy base", "#f778ba"]];

// Where the hero spends each phase, and how much it fights compared with others in its position.
function Phases({ zones, inv }: { zones: Record<string, Record<string, number>>; inv: Record<string, [number, number]> }) {
  const phases = Object.keys(zones);
  if (!phases.length) return null;
  return (
    <figure className="chart wide">
      <figcaption>Where they are, phase by phase <span className="mut">· share of time alive; right: kills joined per minute against the position&apos;s norm</span></figcaption>
      {phases.map((p) => {
        const [mine, norm] = inv[p] || [0, 0];
        return (
          <div key={p} className="phase">
            <span className="plabel">{p} min</span>
            <span className="stack">{ZONES.map(([z, label, col]) => (zones[p][z] || 0) >= 0.02 && (
              <i key={z} style={{ width: `${zones[p][z] * 100}%`, background: col }} title={`${label}: ${Math.round(zones[p][z] * 100)}%`}>{zones[p][z] >= 0.12 ? `${Math.round(zones[p][z] * 100)}%` : ""}</i>
            ))}</span>
            <span className={`fight ${mine >= norm * 1.3 ? "rad" : mine <= norm * 0.7 ? "dire" : ""}`} title={`Position norm: ${norm.toFixed(2)} per minute`}>{mine.toFixed(2)} <small>/ {norm.toFixed(2)}</small></span>
          </div>
        );
      })}
      <div className="legend2">{ZONES.map(([z, label, col]) => <span key={z}><i style={{ background: col }} />{label}</span>)}</div>
    </figure>
  );
}

export default async function HeroPage({ params }: Props) {
  const { key } = await params;
  const h = readGuides().heroes[key];
  if (!h) notFound();
  const roles = Object.entries(h.roles).sort((a, b) => b[1].share - a[1].share);
  const faq = heroFaq(h);
  const site = readSite(), draft = readDraft();
  // OpenDota's numeric id for this hero, for the link out (site.json holds id -> key)
  const odId = Object.entries(((site as any).hero_ids || {}) as Record<string, string>).find(([, k]) => k === key)?.[0];
  // every other hero against / with this one
  let rows: MatchupRow[] = [];
  if (draft) {
    const i = draft.order.indexOf(key), names = Object.fromEntries(site.meta.heroes.map((x) => [x.key, x.name]));
    if (i >= 0) rows = draft.order.map((k, j) => ({ key: k, name: names[k] || k, vs: draft.vs[i][j] / 10, with: draft.with[i][j] / 10, win: draft.heroes[k]?.win ?? 0 })).filter((r) => r.key !== key && names[r.key]);
  }
  // replays featuring this hero, newest first
  const games = readIndex().matches.map((m: any) => {
    const slot = m.heroes.findIndex((x: any) => x.name === `npc_dota_hero_${key}`);
    return slot < 0 ? null : { id: m.match_id, slot, pos: Number((site.roles[m.match_id] || "")[slot]) || 0, bracket: m.bracket || m.tier, dur: m.duration, won: (slot < 5) === m.radiant_win };
  }).filter(Boolean) as { id: string; slot: number; pos: number; bracket: string; dur: number; won: boolean }[];

  return (
    <div className="prose guide">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbs([["DOTA EDGE", "/"], ["Hero guides", "/heroes/"], [h.name, `/hero/${key}/`]])) }} />
      {faq.length > 0 && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(faqLd(faq)) }} />}
      <p><Link href="/heroes/">← All heroes</Link></p>
      <h1><img src={heroIcon(key)} alt="" width={36} height={36} /> {h.name}</h1>
      <p className="mut">
        {h.win != null && <>Wins {(h.win * 100).toFixed(1)}% of top-bracket ranked games, picked in {Math.round((h.pick ?? 0) * 100)}%. </>}
        Played as {roles.filter(([, v]) => v.share >= 0.03).map(([r, v]) => `${ROLE[r].toLowerCase()} (${Math.round(v.share * 100)}%)`).join(", ")}.
      </p>
      <p className="elsewhere"><span>{h.name} elsewhere</span>
        <a href={liquipedia.hero(h.name)} {...EXT} title="Abilities, talents, lore and version history">Liquipedia</a>
        {odId && <a href={opendota.hero(odId)} {...EXT} title="Public match stats by rank">OpenDota</a>}
        {odId && <Link href={`/stats/heroes/${odId}/`} title="Win and pick rate from Herald to pro">Stats by rank</Link>}
        <a href={valve.hero(h.name)} {...EXT} title="Valve's official hero page">dota2.com</a>
      </p>

      {games.length > 0 && (
        <section>
          <h2>Watch {h.name} <span className="mut">· {games.length} replays</span></h2>
          <div className="watchrow">
            {games.slice(0, 8).map((g) => (
              <Link key={g.id} href={`/match/${g.id}/`} className="watchchip">
                <b>{g.pos ? ROLE[g.pos] : "Replay"}</b><span>{g.bracket} · {fmtClock(g.dur)} · {g.won ? "won" : "lost"}</span>
              </Link>
            ))}
          </div>
          <p><Link href={`/replays/?hero=${key}`}>All {games.length} replays with {h.name} →</Link></p>
        </section>
      )}

      {roles.map(([r, v]) => (
        <section key={r}>
          <h2>As {ROLE[r].toLowerCase()} <span className="mut">· {v.wide_games} benchmark games, {v.games} parsed replays</span>
            {games.some((g) => g.pos === Number(r)) && <Link className="hlink" href={`/replays/?hero=${key}&role=${r}`}>watch →</Link>}</h2>
          <div className="charts">
            {v.charts?.lh && <FarmChart hero={v.charts.lh} base={v.charts.lh_base} name={h.name} />}
            {v.charts?.items?.length ? <ItemBar items={v.charts.items} /> : null}
            {v.charts?.zones && <Phases zones={v.charts.zones} inv={v.charts.inv || {}} />}
          </div>
          <div className="gcols">
            <div><h3 className="dire">Playing against {h.name}</h3><ul>{v.against.map((t, i) => <Line key={i} text={t} />)}</ul></div>
            <div><h3 className="rad">Playing with {h.name}</h3><ul>{v.with.map((t, i) => <Line key={i} text={t} />)}</ul>
              <h3 style={{ color: "var(--gold)" }}>Playing {h.name}</h3><ul>{v.playing.map((t, i) => <Line key={i} text={t} />)}</ul></div>
          </div>
        </section>
      ))}

      {faq.length > 0 && (
        <section className="faq">
          <h2>Quick answers</h2>
          <dl>{faq.map(({ q, a }) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
        </section>
      )}

      {rows.length > 0 && (
        <section>
          <h2>Matchups <span className="mut">· {(draft?.matches ?? 0).toLocaleString("en")} ranked matches</span></h2>
          <MatchupTable rows={rows} hero={h.name} />
        </section>
      )}
    </div>
  );
}
