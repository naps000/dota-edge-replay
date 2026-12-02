// "Parse my match": a visitor asks for the full map replay of a match that is not on the site yet.
//
// There is no parsing server. The request starts the repository's "Parse match" job on GitHub Actions, which downloads
// the replay, runs the parser, publishes the timeline and commits the index; the site then rebuilds with the match in it.
// The whole state lives in GitHub (the list of runs), so nothing is stored here.
//
// Guards: the match must exist on OpenDota, be finished long enough for Valve to have the replay and recent enough
// for Valve to still have it; one job per match; a daily limit on jobs; and one request a day per visitor address.
// The visitor limit is kept in the job's title as an anonymous tag (a keyed hash of the address), so it holds across
// server instances without a database and the address itself is never stored or shown.
// Switched on by setting GITHUB_DISPATCH_TOKEN (a token allowed to run Actions on the repository). Without it the
// route answers "off" and the page says so.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { readIndex } from "@/lib/index-data";

export const dynamic = "force-dynamic";

const REPO = process.env.PARSE_REPO || "naps000/dota-edge-replay", WORKFLOW = "parse-match.yml";
const DAILY_LIMIT = Number(process.env.PARSE_DAILY_LIMIT) || 40;   // jobs a day, across all visitors
const PER_VISITOR = 1;                                              // jobs a day from one address
const ATTEMPTS = 6, WINDOW_MS = 3600_000;                            // tries an hour from one address, so the checks cannot be used to hammer OpenDota
const tagOf = (who: string) => createHash("sha256").update(`${who}|${process.env.GITHUB_DISPATCH_TOKEN}`).digest("hex").slice(0, 10);
const MIN_AGE_S = 45 * 60, MAX_AGE_S = 9 * 86400;                    // replay not yet on Valve's servers / no longer there
const seen = new Map<string, number[]>();

type Status = "ready" | "queued" | "running" | "failed" | "none" | "off" | "too_new" | "too_old" | "not_found" | "busy" | "slow_down" | "error";
const say = (status: Status, message: string, code = 200, extra: Record<string, unknown> = {}) => NextResponse.json({ status, message, ...extra }, { status: code });

async function gh(path: string, init: RequestInit = {}) {
  return fetch(`${process.env.PARSE_GITHUB_API || "https://api.github.com"}/repos/${REPO}${path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(12000),
    headers: { Authorization: `Bearer ${process.env.GITHUB_DISPATCH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "d2edge-parse", ...(init.headers || {}) } });
}

// The jobs of the last day, newest first: [{title, status, conclusion}]
async function runs(): Promise<{ title: string; status: string; conclusion: string | null; created: string }[] | null> {
  const since = new Date(Date.now() - 86400_000).toISOString().slice(0, 19) + "Z";
  const res = await gh(`/actions/workflows/${WORKFLOW}/runs?per_page=100&created=${encodeURIComponent(">=" + since)}`).catch(() => null);
  if (!res || !res.ok) return null;
  const j = await res.json();
  return (j.workflow_runs || []).map((r: any) => ({ title: String(r.display_title || r.name || ""), status: r.status, conclusion: r.conclusion, created: r.created_at }));
}

const inIndex = (id: string) => readIndex().matches.some((m) => m.match_id === id);
const forMatch = <T extends { title: string }>(list: T[], id: string): T[] => list.filter((r) => new RegExp(`(^|\\D)${id}(\\D|$)`).test(r.title.replace(/ by [0-9a-f]+$/, "")));

function stateOf(list: { title: string; status: string; conclusion: string | null }[], id: string): Status {
  const mine = forMatch(list, id)[0];
  if (!mine) return "none";
  if (mine.status === "queued" || mine.status === "waiting" || mine.status === "pending" || mine.status === "requested") return "queued";
  if (mine.status !== "completed") return "running";
  return mine.conclusion === "success" ? "running" : "failed";   // finished job, site not rebuilt yet: still on its way
}

const TEXT: Record<string, string> = {
  ready: "This match is on the site.", queued: "In the queue. Parsing takes a few minutes once it starts.", running: "Being parsed now. It appears here a few minutes after it finishes.",
  failed: "Parsing failed. The replay may no longer be available from Valve.", none: "Not requested yet.",
};

export async function GET(req: Request) {
  const id = (new URL(req.url).searchParams.get("match") || "").trim();
  if (!/^\d{6,12}$/.test(id)) return say("error", "That is not a match ID.", 400);
  if (inIndex(id)) return say("ready", TEXT.ready, 200, { url: `/match/${id}/` });
  if (!process.env.GITHUB_DISPATCH_TOKEN) return say("off", "Parsing on request is not switched on yet.");
  const list = await runs();
  if (!list) return say("error", "Could not check the queue. Try again in a minute.", 502);
  const st = stateOf(list, id);
  return say(st, TEXT[st]);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})), id = String(body.match_id || "").trim();
  if (!/^\d{6,12}$/.test(id)) return say("error", "That is not a match ID.", 400);
  if (inIndex(id)) return say("ready", TEXT.ready, 200, { url: `/match/${id}/` });
  if (!process.env.GITHUB_DISPATCH_TOKEN) return say("off", "Parsing on request is not switched on yet.", 503);

  const who = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown", now = Date.now();
  const mine = (seen.get(who) || []).filter((t) => now - t < WINDOW_MS);
  if (mine.length >= ATTEMPTS) return say("slow_down", "Too many tries. Try again in an hour.", 429);
  seen.set(who, [...mine, now]);

  // the match itself: it has to exist, be over for a while, and be recent enough that Valve still has the replay
  const od = await fetch(`https://api.opendota.com/api/matches/${id}`, { cache: "no-store", signal: AbortSignal.timeout(12000), headers: { "User-Agent": "Mozilla/5.0 DotaEdge/1.0 (+https://d2edge.com)" } }).catch(() => null);
  if (!od) return say("error", "OpenDota did not answer. Try again in a minute.", 502);
  if (od.status === 404) return say("not_found", "OpenDota does not know this match.", 404);
  if (!od.ok) return say("error", "OpenDota did not answer. Try again in a minute.", 502);
  const m = await od.json(), ended = (m.start_time || 0) + (m.duration || 0), age = now / 1000 - ended;
  if (!m.start_time || !m.duration) return say("not_found", "OpenDota has no details for this match yet.", 404);
  if (age < MIN_AGE_S) return say("too_new", `This game ended ${Math.max(1, Math.round(age / 60))} minutes ago. Valve needs about 45 minutes before the replay can be downloaded.`, 425);
  if (age > MAX_AGE_S) return say("too_old", "This game is more than nine days old, and Valve no longer keeps its replay.", 410);

  const list = await runs();
  if (!list) return say("error", "Could not check the queue. Try again in a minute.", 502);
  const st = stateOf(list, id);
  if (st === "queued" || st === "running") return say(st, TEXT[st]);
  if (forMatch(list, id).length >= 2) return say("failed", "This match was tried twice today and could not be parsed.", 409);
  const tag = tagOf(who), theirs = list.filter((r) => r.title.endsWith(` by ${tag}`) && !(r.status === "completed" && r.conclusion !== "success"));
  if (theirs.length >= PER_VISITOR) return say("slow_down", "One match a day per person for now. Yours is already in or on its way; try another tomorrow.", 429);
  if (list.length >= DAILY_LIMIT) return say("busy", "The daily limit for new matches is reached. Try again tomorrow.", 429);

  const res = await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main", inputs: { match_ids: id, requester: tag } }) }).catch(() => null);
  if (!res || res.status !== 204) return say("error", "Could not start the parse. Try again in a minute.", 502);
  return say("queued", TEXT.queued, 202);
}
