// Daily cron: re-warm the long-lived OpenDota caches (heroStats, constants/items, and per-hero itemPopularity and matchups for every hero)
// so visitors do not pay for the first call after a TTL expires. Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET".
//
// How: each cache entry is tagged "od:<path>" in lib/opendota/client.ts. For every step this route expires that tag and calls od() again,
// which fetches from OpenDota and stores the answer in the Next data cache with the page's normal TTL. Steps are spaced by 1.1 s (OpenDota's
// free tier allows about 60 calls a minute, 2,000 a day; a full refresh is about 256 calls). One invocation only has 60 s, so it does as many
// steps as fit in ~45 s, answers 200 with a summary, and then calls itself with ?from=<next step>&async=1 until every step is done.
// The last batch also marks the /stats/heroes/[id] pages stale so they rebuild from the warm cache on the next visit.
import "server-only";
import { timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { after } from "next/server";
import { od, OdError, TTL } from "@/lib/opendota/client";
import type { HeroStat } from "@/lib/opendota/constants";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BUDGET_MS = 40_000; // stop starting new steps after this
const HARD_MS = 52_000; // no retry sleep may end after this (the function limit is 60 s)
const GAP_MS = 1_100;
const ORIGIN = process.env.CRON_SELF_ORIGIN || "https://d2edge.com"; // a public domain: *.vercel.app deployment URLs sit behind Vercel login
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

interface Step { path: string; ttl: number }

// Step 0 and 1 are the global lists; then two steps per hero (item popularity, matchups), in hero id order.
function stepFor(i: number, heroIds: number[]): Step | null {
  if (i === 0) return { path: "/heroStats", ttl: TTL.heroStats };
  if (i === 1) return { path: "/constants/items", ttl: TTL.constants };
  const h = heroIds[Math.floor((i - 2) / 2)];
  if (h === undefined) return null;
  return { path: `/heroes/${h}/${(i - 2) % 2 === 0 ? "itemPopularity" : "matchups"}`, ttl: TTL.hero };
}

// deadline: epoch ms after which no retry sleep may start, so a batch never runs past the 60 s function limit.
async function refresh(step: Step, deadline: number): Promise<"ok" | "missing" | "failed"> {
  revalidateTag(`od:${step.path}`, { expire: 0 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await od(step.path, step.ttl, 0); return "ok"; } catch (e) {
      if (e instanceof OdError && e.status === 404) return "missing"; // some heroes have no matchup data; the page already copes
      const pause = e instanceof OdError && e.status === 429 ? 20_000 : 4_000;
      if (attempt === 0 && Date.now() + pause < deadline) await sleep(pause); else break;
    }
  }
  return "failed";
}

async function runBatch(from: number) {
  const t0 = Date.now();
  const out = { from, next: null as number | null, ok: 0, missing: 0, failed: [] as string[], total: 0, ms: 0 };
  // The hero list comes from heroStats: from the data cache when it is warm (it is, after step 0), or one fresh call.
  let heroStats: HeroStat[];
  if (from === 0) {
    const s = await refresh({ path: "/heroStats", ttl: TTL.heroStats }, t0 + HARD_MS);
    if (s === "failed") { out.failed.push("/heroStats"); out.ms = Date.now() - t0; return out; }
    out.ok++;
  }
  try { heroStats = await od<HeroStat[]>("/heroStats", TTL.heroStats); } catch { out.failed.push("/heroStats"); out.ms = Date.now() - t0; return out; }
  const heroIds = heroStats.map((h) => h.id).sort((a, b) => a - b);
  out.total = 2 + 2 * heroIds.length;
  let i = Math.max(from, from === 0 ? 1 : 0), last = Date.now();
  for (; i < out.total; i++) {
    if (Date.now() - t0 > BUDGET_MS) break;
    const step = stepFor(i, heroIds)!;
    const wait = GAP_MS - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const r = await refresh(step, t0 + HARD_MS);
    if (r === "ok") out.ok++; else if (r === "missing") out.missing++; else out.failed.push(step.path);
  }
  out.next = i < out.total ? i : null;
  if (out.next === null) {
    revalidatePath("/stats/heroes/[id]", "page"); // pages rebuild from the warm data cache on the next visit
    revalidatePath("/stats/heroes");
  }
  out.ms = Date.now() - t0;
  return out;
}

function chain(next: number) {
  return fetch(`${ORIGIN}/api/cron/refresh-opendota/?from=${next}&async=1`, {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

export async function GET(req: Request) {
  if (!authorized(req)) return new Response("Unauthorized", { status: 401 });
  const url = new URL(req.url);
  const from = Math.max(0, parseInt(url.searchParams.get("from") ?? "0", 10) || 0);
  if (url.searchParams.get("async") === "1") {
    // A chained call: answer right away, do the batch after the response, then chain on.
    after(async () => {
      const r = await runBatch(from);
      console.log("refresh-opendota batch", JSON.stringify(r));
      if (r.next !== null && r.next > from) await chain(r.next);
    });
    return Response.json({ accepted: true, from }, { status: 202 });
  }
  const r = await runBatch(from);
  console.log("refresh-opendota batch", JSON.stringify(r));
  if (r.next !== null && r.next > from && url.searchParams.get("chain") !== "0") after(async () => { await chain(r.next!); });
  return Response.json(r);
}
