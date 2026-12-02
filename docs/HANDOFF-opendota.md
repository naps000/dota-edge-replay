# Handoff: OpenDota public stats (branch `feat/opendota-public-stats`)

Written for whichever agent or person extends this. Branch base was `origin/main` at `78ec5df`.

## Production status (as of 11:30 PM Asia/Manila, 2 Dec 2026)

The other agent already merged this branch into `main` at `836108d` ("Merge OpenDota public stats…", 11:27 PM Asia/Manila). Vercel then auto-deployed that commit to production.

- **Live production deploy:** `dpl_FuoAoBChVdxyHAXr6hUAazKGcbE1` (commit `836108d`, branch `main`). Aliases include `d2edge.com` and `www.d2edge.com` (www redirects). Ready at 11:30:11 PM Asia/Manila.
- **What is live:** the OpenDota pages (`/players`, `/players/[accountId]`, `/stats/heroes`, `/stats/heroes/[id]`, `/matches/[id]`) plus everything that was already on main (rebrand, Prepare/Review/Study, hero guides, meta, Why? cards, replay viewer).
- **A later push to `main` will keep these pages**, because they are already on `main`. That is the opposite of the earlier warning on this branch, which assumed the merge had not happened yet.
- **Rollback:** the previous production deploy is `dpl_HcukCHrpt8iFDtJL94uUX8k6MiRk` (commit `e7c8b55`, "Why? cards checked against all 678 replays", promoted at 11:20:35 PM Asia/Manila). Rolling back to it restores the site from just before the OpenDota merge, so the new stats pages will disappear until you deploy `836108d` (or a later main commit) again.
- This feature branch was fast-forwarded to `836108d` after that merge. It was not force-pushed, and `claude/modest-brahmagupta-6i9mqo` was not touched (that branch is one commit ahead of main, `f23812e`, moving Overlay into the top menu).

## What the branch adds

Dotabuff-style public stats, proxied from the free OpenDota API and cached on the server.

| Route | What it shows | Source calls |
| --- | --- | --- |
| `/players/` | Search by name (OpenDota `/search`), Steam ID64, 32-bit account id, or a pasted Steam / OpenDota / Dotabuff profile link. IDs go straight to the profile; a 64-bit id is converted to 32-bit. | `/search?q=` |
| `/players/[accountId]/` | Avatar, name, rank medal, overall W/L, recent matches (hero, result, mode, KDA, GPM/XPM, links to `/matches/[id]/`), per-hero games and win rate, lane/role split, peers. Private profiles and unknown ids get their own message. | `/players/{id}`, `/recentMatches`, `/heroes`, `/peers`, `/counts` |
| `/stats/heroes/` | Pick and win rate for every hero by bracket (Herald to Divine, Immortal, Pro), sortable, with name and attribute filters. | `/heroStats` |
| `/stats/heroes/[id]/` | Win rate by rank, popular items per phase, matchups with a minimum-games filter, our own replays with that hero (from `public/data/index.json`), links to `/hero/[key]/` (our guide), OpenDota and Dotabuff. | `/heroStats`, `/heroes/{id}/itemPopularity`, `/heroes/{id}/matchups`, `/constants/items` |
| `/matches/[id]/` | Scoreboard for any match OpenDota knows: players, K/D/A, LH/DN, GPM/XPM, net worth, damage, healing, items. Links to the replay viewer `/match/[id]/` when the id is in our index, else to OpenDota and Dotabuff. | `/matches/{id}`, `/heroStats`, `/constants/items` |

Every page carries "Data from OpenDota" (link) and the Valve disclaimer (`(opendota)/layout.tsx`).

### Files

- `web/src/lib/opendota/client.ts` the only place that talks to OpenDota (server only, with `import "server-only"`).
- `web/src/lib/opendota/constants.ts` hero stats, hero and item lookups, bracket list.
- `web/src/lib/opendota/format.ts` rank medal, Steam ID conversion, formatting. No server import, safe in client code.
- `web/src/app/(opendota)/` the route group: `layout.tsx` (credit line, disclaimer), `error.tsx`, `od.css`, and `players/`, `matches/`, `stats/heroes/`.
- `web/src/components/` `HeroStatsTable.tsx`, `MatchupsTable.tsx`, `PlayerSearch.tsx`, `OdBits.tsx`.
- `web/next.config.ts` **static export removed** (see below). `web/package.json` `start` is now `next start`.
- `web/src/app/layout.tsx` two nav links added: Players, Hero stats.

## Proxy and cache design

- Browsers never call OpenDota. Everything goes through `od()` in `client.ts`, using Next's fetch data cache (`next: { revalidate }`). Next only caches HTTP 200 answers, so a 429 or 500 is not stored.
- A browser-like `User-Agent` plus `DotaEdge/1.0 (+https://d2edge.com)` is sent. Without any UA, OpenDota once returned 403.
- No API key is needed or set. If `OPENDOTA_API_KEY` ever exists it is appended as `api_key`. **No env vars are required.**
- 12 s timeout per call. 404 becomes a friendly "not found" page. 429 and 5xx throw, which lands in `(opendota)/error.tsx` ("OpenDota did not answer", Try again). Errors are never cached as pages.

| Data | `TTL` key | Revalidate |
| --- | --- | --- |
| `/heroStats`, `/constants/items` | `heroStats`, `constants` | 24 h |
| Hero item popularity and matchups | `hero` | 24 h |
| All `/players/{id}/...` calls | `player` | 1 h |
| `/search` | `search` | 1 h |
| `/matches/{id}` | `match` | 7 days |

Page level: `/players/[accountId]` is on-demand ISR (`revalidate = 3600`), `/stats/heroes/[id]` and `/matches/[id]` ISR at 1 day. All use `generateStaticParams() => []`, so **nothing calls OpenDota at build time** and a flaky API cannot fail a deploy. `/players/` and `/stats/heroes/` are `force-dynamic` (they need `?q=` or avoid a build-time call) but still hit the data cache.

Call budget (free tier is about 60/min and 2,000/day without a key):
- hero meta: 1 call per day for the list; 2 per hero per day when someone opens it (max about 254 a day for all 127 heroes);
- a new player profile: 5 calls (player, recentMatches, heroes, peers, counts), then none for an hour. About 400 distinct players a day fits in the free budget;
- a match: 1 call, then 7 days. A search: 1 call per distinct query per hour.
If traffic grows, set `OPENDOTA_API_KEY` or lengthen `TTL.player`.

## Left out on purpose (the other branch already has it)

`origin/claude/modest-brahmagupta-6i9mqo` (and `main`) already own these routes, so this branch does not touch them:
`/prepare`, `/review`, `/replays`, `/match/[id]` (replay viewer), `/heroes` (hero guides from our replays), `/hero/[key]` (hero guide), `/meta` (draft meta from our data), `/data`, `/overlay`, `/about`.
That is why public hero stats live under `/stats/heroes/` and not `/heroes/`. Nothing there provides players, `/matches/[id]` or server-side OpenDota data. The other branch calls OpenDota only from the browser, in `Review.tsx` and `MatchStats.tsx`, for one match. That code is unchanged. No rebrand, no new data files, no change to `data/`, `pipeline/`, `companion/` or `public/data/`.

## Likely merge conflicts

| File | Why | Resolution |
| --- | --- | --- |
| `web/src/app/layout.tsx` (nav line) | This branch adds two links to the inline `<nav>`. The other branch moved the nav into `components/Nav.tsx` and rebranded the layout. | Take the other branch's `layout.tsx`. Drop this branch's edit. Add to `LINKS` in `Nav.tsx`: `["/players/", "Players", ["/players", "/matches"]]` and `["/stats/heroes/", "Hero stats", ["/stats"]]`. |
| `web/next.config.ts` | This branch deletes `output: "export"`. The other branch leaves it. | Keep this branch's version. Without it, `/players`, `/matches/[id]` and `/stats/*` cannot be served (a static export has no server to proxy and cache). |
| `web/package.json` | `start` script changed. | Keep `next start`. |
| `web/src/app/globals.css` | Not edited here. OpenDota styles are in `(opendota)/od.css`, with classes starting `od-`, using `var(--acc, var(--gold))`, so both themes work. | No conflict expected. If the rebrand renames variables, update `od.css`. |
| `data/stats/7.42a.jsonl`, `web/public/data/index.json` | Not touched here. The other agent's pipeline keeps rewriting them. | Nothing to do. Do not "fix" them while merging this branch. |

## Merge safely

This merge already landed on `main` at `836108d`. The steps below are kept as a record of how it was done, in case a later branch has to repeat it.


1. `git fetch origin`, then branch from the current `origin/main` (not from this branch).
2. `git merge --no-ff origin/feat/opendota-public-stats`. Resolve the three files above as described. Do not force-push.
3. `cd web && npm ci && npm run typecheck && npm run build`. The route list must show `ƒ /players`, `● /players/[accountId]`, `● /matches/[id]`, `ƒ /stats/heroes`, `● /stats/heroes/[id]` and still prerender `/hero/*` and `/match/*`.
4. Vercel: a push to a non-main branch makes a preview deployment. Check `/stats/heroes/`, `/stats/heroes/1/`, `/players/130867198/` and one `/matches/{id}/`. Only then merge to `main`.
5. Vercel project settings: the framework preset must be Next.js, and the output directory must be left on default (not `out`).
6. The CI `web` job runs `npm run typecheck && npm run build`, which needs no network for these pages.

## Known gaps

- OpenDota sometimes answers 500 or is slow (10 s or more) for player endpoints. The player page then shows the error page with a retry button.
- OpenDota's `heroStats` has no Immortal bracket data at the moment (its `8_pick` is 0 for every hero). The Immortal tab is shown disabled with a tooltip. If OpenDota fills it in, the tab works with no code change.
- Rank medals are hotlinked from `www.opendota.com/assets` (Valve art). If that moves, `rankInfo()` falls back to the text label only when `rank_tier` is missing; update the base URL.
- A missing match shows a "not found" page with a 200 status, and the ISR cache keeps it for up to a day.
- `/constants/items` is about 350 KB (under Next's 2 MB cache limit). It is fetched once a day for item icons and display names.
- No automated tests for these pages. CI covers typecheck and build only.
