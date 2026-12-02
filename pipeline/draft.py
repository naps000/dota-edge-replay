#!/usr/bin/env python3
"""Draft data for the companion: hero strength, counters and synergies in top-bracket ranked All Pick.

Aggregated on OpenDota's side (explorer SQL over public_matches: Divine+ average rank, ranked All Pick, since
the 7.42a release), so it covers a few hundred thousand matches without downloading them. Writes companion/draft.json:
  matches   number of matches aggregated
  order     hero keys; the matrices below use this order
  heroes    {key: {games, pick, win}}                  pick = share of matches the hero appears in
  vs        vs[a][b] = how much better a does against b than the two heroes' overall win rates predict,
            in tenths of a percentage point (positive = a counters b)
  with      with[a][b] = how much better a does alongside b than their overall win rates predict, same unit
            (0 where the pair has fewer than MIN_PAIR games)

Usage: python3 pipeline/draft.py        (needs network)
"""
import json, os, urllib.parse, urllib.request

import patches, stats

OUT = os.path.join(stats.ROOT, "companion", "draft.json")
MIN_PAIR = 150
WHERE = "start_time > {since} and avg_rank_tier >= 70 and lobby_type = 7 and game_mode = 22"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "dota-edge-companion/0.4"})
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)


def sql(q):
    return get("https://api.opendota.com/api/explorer?" + urllib.parse.urlencode({"sql": q}))["rows"]


def main():
    since = int(patches.release_ts(patches.LETTER_PATCHES[-1][0]))
    where = WHERE.format(since=since)
    ids = {h["id"]: h["name"].replace("npc_dota_hero_", "") for h in get("https://api.opendota.com/api/constants/heroes").values()}
    order = sorted(ids.values())
    idx = {k: i for i, k in enumerate(order)}
    n = len(order)
    total = sql(f"select count(*) n from public_matches where {where}")[0]["n"]
    # a on Radiant against b on Dire: games and Radiant wins
    cross = sql(f"select r a, d b, count(*) games, sum(case when radiant_win then 1 else 0 end) wins "
                f"from public_matches, unnest(radiant_team) r, unnest(dire_team) d where {where} group by 1, 2")
    same = []
    for side, won in (("radiant_team", "radiant_win"), ("dire_team", "not radiant_win")):
        same += sql(f"select x a, y b, count(*) games, sum(case when {won} then 1 else 0 end) wins "
                    f"from public_matches, unnest({side}) x, unnest({side}) y where {where} and x < y group by 1, 2")

    vs_g = [[0] * n for _ in range(n)]; vs_w = [[0] * n for _ in range(n)]
    for r in cross:
        if r["a"] in ids and r["b"] in ids:
            a, b = idx[ids[r["a"]]], idx[ids[r["b"]]]
            vs_g[a][b] += r["games"]; vs_w[a][b] += r["wins"]
            vs_g[b][a] += r["games"]; vs_w[b][a] += r["games"] - r["wins"]
    wi_g = [[0] * n for _ in range(n)]; wi_w = [[0] * n for _ in range(n)]
    for r in same:
        if r["a"] in ids and r["b"] in ids:
            a, b = idx[ids[r["a"]]], idx[ids[r["b"]]]
            for x, y in ((a, b), (b, a)):
                wi_g[x][y] += r["games"]; wi_w[x][y] += r["wins"]
    games = [sum(vs_g[a]) // 5 for a in range(n)]            # each match pairs a hero with five opponents
    wr = [sum(vs_w[a]) / max(1, sum(vs_g[a])) for a in range(n)]

    # Advantage beyond what the two heroes' overall strength already predicts, so a hero that is simply strong
    # this patch does not show up as everyone's counter: strength is scored separately from heroes[].win.
    def matrix(g, w, sign):
        return [[round(1000 * (w[a][b] / g[a][b] - (wr[a] + sign * (wr[b] - 0.5)))) if g[a][b] >= MIN_PAIR else 0 for b in range(n)] for a in range(n)]

    out = {"matches": total, "source": "OpenDota explorer: public_matches, Divine+ ranked All Pick since 7.42a", "min_pair_games": MIN_PAIR,
           "order": order, "heroes": {k: {"games": games[i], "pick": round(games[i] / total, 4), "win": round(wr[i], 4)} for k, i in idx.items()},
           "vs": matrix(vs_g, vs_w, -1), "with": matrix(wi_g, wi_w, +1)}
    with open(OUT, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    pairs = sum(g >= MIN_PAIR for row in vs_g for g in row)
    print(f"wrote {OUT}: {total} matches, {n} heroes, {pairs} of {n * (n - 1)} matchups with at least {MIN_PAIR} games, {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    main()
