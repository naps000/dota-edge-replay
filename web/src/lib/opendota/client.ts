// Server-side OpenDota proxy. Every call goes through Next's data cache, so visitors never hit OpenDota directly
// and each distinct URL is fetched at most once per revalidate window. Only HTTP 200 answers are cached by Next.
// Every entry is tagged ("opendota" and "od:<path>") so the daily cron (api/cron/refresh-opendota) can expire and re-warm it.
// Free tier is roughly 60 calls/min and 2,000 calls/day without a key; see docs/HANDOFF-opendota.md for the budget.
import "server-only";

const BASE = "https://api.opendota.com/api";
// A bare client got a 403 once from OpenDota, so look like a browser and say who we are.
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 DotaEdge/1.0 (+https://d2edge.com)";

// How long each kind of data may be served from cache, in seconds.
export const TTL = { constants: 86400, heroStats: 86400, hero: 86400, player: 3600, search: 3600, match: 604800 } as const;

export class OdError extends Error {
  constructor(public status: number, message: string) { super(message); }
  get transient() { return this.status === 429 || this.status >= 500 || this.status === 0; }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One quiet second try for a failure that usually clears by itself (a timeout or a 5xx), so a visitor sees the page instead of the
// error screen. A rate limit (429) is not retried: asking again only spends more of the budget. The daily cron passes retries = 0:
// it paces and retries its own calls.
export async function od<T>(path: string, revalidate: number, retries = 1): Promise<T> {
  try { return await odOnce<T>(path, revalidate); } catch (e) {
    if (retries > 0 && e instanceof OdError && e.transient && e.status !== 429) { await wait(600); return od<T>(path, revalidate, retries - 1); }
    throw e;
  }
}

async function odOnce<T>(path: string, revalidate: number): Promise<T> {
  // OPENDOTA_API_KEY is optional; none is set today. It is sent as a query parameter only when present.
  const key = process.env.OPENDOTA_API_KEY;
  const url = `${BASE}${path}${key ? `${path.includes("?") ? "&" : "?"}api_key=${key}` : ""}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, next: { revalidate, tags: ["opendota", `od:${path}`] }, signal: AbortSignal.timeout(12000) });
  } catch {
    throw new OdError(0, "Could not reach OpenDota.");
  }
  if (res.status === 404) throw new OdError(404, "Not found on OpenDota.");
  if (res.status === 429) throw new OdError(429, "OpenDota is rate limiting us right now. Try again in a minute.");
  if (!res.ok) throw new OdError(res.status, `OpenDota answered ${res.status}.`);
  return (await res.json()) as T;
}

// Like od() but turns a failure into null, for the optional sections of a page.
export async function odOpt<T>(path: string, revalidate: number): Promise<T | null> {
  try { return await od<T>(path, revalidate); } catch { return null; }
}
