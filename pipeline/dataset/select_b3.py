#!/usr/bin/env python3
"""Batch 3 selection: greedy cover of hero / hero+role (pos1 carry, pos2 mid) replay needs.
Stage A picks from details already on disk and parsed (no API cost). Writes derived/b3_sel_pool.json (match ids).
Targets: every hero >= ANY full replays; every hero+role (pos1, pos2) pair seen >= PAIR_MIN times in summaries >= ROLE replays."""
import json, gzip, collections, sys, os
try:
    from paths import ROOT
    os.chdir(ROOT)
except ImportError:
    pass
ANY, ROLE, PAIR_MIN, CAP = 15, 18, 8, int(sys.argv[1]) if len(sys.argv) > 1 else 300
H = json.load(open('raw/constants_heroes.json')); id2name = {int(k): v['localized_name'] for k, v in H.items()}
have = {f.split('.')[0] for f in os.listdir('derived/detl') if f.endswith('.core.detl')}
import glob
for f in glob.glob('derived/b3_ids_*.json'): have |= set(json.load(open(f)))  # queued earlier
S = [json.loads(l) for l in gzip.open('derived/summaries/matches.ndjson.gz', 'rt')]
tot = collections.Counter(); cur = collections.Counter(); curh = collections.Counter()
for s in S:
    for p in s['players']:
        if p['role'] in ('pos1', 'pos2'): tot[(p['hero_id'], p['role'])] += 1
        if str(s['match_id']) in have:
            curh[p['hero_id']] += 1
            if p['role'] in ('pos1', 'pos2'): cur[(p['hero_id'], p['role'])] += 1
need = {(h, 'any'): max(0, ANY - curh[h]) for h in id2name}
for (h, r), n in tot.items():
    if n >= PAIR_MIN: need[(h, r)] = max(0, ROLE - cur[(h, r)])
pool = [s for s in S if str(s['match_id']) not in have and s['parsed'] and s['bracket'] != 'pro']
print('open needs', sum(v > 0 for v in need.values()), 'sum', sum(need.values()), 'pool', len(pool))
rem = dict(need); sel = []
def gain(s):
    return sum((rem.get((p['hero_id'], 'any'), 0) > 0) + (rem.get((p['hero_id'], p['role']), 0) > 0) for p in s['players'])
while len(sel) < CAP:
    best = max(pool, key=gain)
    if gain(best) < 2: break
    sel.append(best); pool.remove(best)
    for p in best['players']:
        for k in ((p['hero_id'], 'any'), (p['hero_id'], p['role'])):
            if rem.get(k, 0) > 0: rem[k] -= 1
left = sorted(((id2name[k[0]], k[1], v) for k, v in rem.items() if v > 0), key=lambda x: -x[2])
print('stageA selected', len(sel), 'unmet', sum(v for *_, v in left), 'pairs', len(left)); print(left[:50])
print(collections.Counter(s['bracket'] for s in sel))
json.dump({'pool': [s['match_id'] for s in sel], 'unmet': [(k[0], k[1], v) for k, v in rem.items() if v > 0]}, open('derived/b3_selB.json', 'w'))

# ---- stage B: listing matches without detail yet, roles guessed from each hero's modal role ----
modal = {}
byh = collections.defaultdict(collections.Counter)
for s_ in S:
    for p in s_['players']:
        if p['role']: byh[p['hero_id']][p['role']] += 1
for h, c in byh.items(): modal[h] = c.most_common(1)[0][0]
done = set()
for br in ('immortal', 'divine'):
    done |= {f.split('.')[0] for f in os.listdir(f'raw/pubs/detail_{br}')}
sizeB = int(sys.argv[2]) if len(sys.argv) > 2 else 250
rows = {}
for br in ('immortal', 'divine'):
    for r in json.load(open(f'raw/pubs/publicMatches_{br}.json'))['rows']:
        if str(r['match_id']) not in done and r.get('duration', 0) >= 900 and r['match_id'] not in rows:
            r['bracket'] = br; rows[r['match_id']] = r
candB = list(rows.values()); selB = []
def gainB(r):
    g = 0
    for h in r['radiant_team'] + r['dire_team']:
        g += 2 * (rem.get((h, 'any'), 0) > 0) + (rem.get((h, 'pos1'), 0) > 0) + (rem.get((h, 'pos2'), 0) > 0)
    return g
import heapq
while len(selB) < sizeB:
    best = max(candB, key=gainB)
    if gainB(best) < 4: break
    selB.append(best); candB.remove(best)
    for h in best['radiant_team'] + best['dire_team']:
        for k in ((h, 'any'), (h, 'pos1'), (h, 'pos2')):
            if rem.get(k, 0) > 0: rem[k] -= 1 if k[1] == 'any' else 0.5
print('stageB selected', len(selB), 'unmet after', sum(v for v in rem.values() if v > 0))
print(collections.Counter(r['bracket'] for r in selB))
json.dump({'pool': [s_['match_id'] for s_ in sel], 'listing': [(r['match_id'], r['bracket']) for r in selB]}, open('derived/b3_selB.json', 'w'))
