import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import PlayerSearch from "@/components/PlayerSearch";
import { od, OdError, TTL } from "@/lib/opendota/client";
import { parseAccountId } from "@/lib/opendota/format";

export const metadata: Metadata = { title: "Players", description: "Search Dota 2 players by name or Steam ID: rank, recent matches, heroes and peers, from OpenDota." };
export const dynamic = "force-dynamic";

interface Hit { account_id: number; avatarfull: string | null; personaname: string | null; last_match_time: string | null }

export default async function Players({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 80) ?? "";
  // A Steam ID64 / account id / pasted profile link goes straight to the profile; the 64-bit id is converted to the 32-bit one.
  const direct = q ? parseAccountId(q) : null;
  if (direct) redirect(`/players/${direct}/`);

  let hits: Hit[] = [], failed: string | null = null;
  if (q.length >= 2) {
    try { hits = await od<Hit[]>(`/search?q=${encodeURIComponent(q)}`, TTL.search); }
    catch (e) { failed = e instanceof OdError ? e.message : "Search failed."; }
  }

  return (
    <div className="od-page">
      <section className="hero-band">
        <h1><em>Players</em></h1>
        <p>Look up any Dota 2 player with public match data: rank, recent games, best heroes and who they play with.</p>
        <PlayerSearch q={q} big />
        <p className="mut small">Search by in-game name, or paste a Steam ID (32 or 64-bit) or a Steam, OpenDota or Dotabuff profile link. Players need &quot;Expose Public Match Data&quot; turned on in Dota 2.</p>
      </section>
      {q.length === 1 && <p className="mut">Type at least two characters.</p>}
      {failed && <div className="panel od-empty"><p>{failed}</p></div>}
      {q.length >= 2 && !failed && (
        hits.length === 0 ? <div className="panel od-empty"><p>No players named &quot;{q}&quot; found. Try the exact name, or a Steam ID.</p></div> : (
          <ul className="od-results">
            {hits.map((p) => (
              <li key={p.account_id}>
                <Link href={`/players/${p.account_id}/`}>
                  {p.avatarfull ? <img src={p.avatarfull} alt="" width={40} height={40} loading="lazy" /> : <span className="od-noavatar" />}
                  <span><b>{p.personaname || "Anonymous"}</b><small className="mut">ID {p.account_id}{p.last_match_time ? ` · last match ${p.last_match_time.slice(0, 10)}` : ""}</small></span>
                </Link>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
