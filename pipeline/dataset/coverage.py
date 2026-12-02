#!/usr/bin/env python3
"""Replay coverage report: per-hero replay counts overall and as pos1 / pos2 (from derived/summaries + derived/detl)."""
import json, gzip, os, collections
try:
    from paths import ROOT
    os.chdir(ROOT)
except ImportError:
    pass
H = json.load(open('raw/constants_heroes.json')); nm = {int(k): v['localized_name'] for k, v in H.items()}
have = {f.split('.')[0] for f in os.listdir('derived/detl') if f.endswith('.core.detl')}
S = [json.loads(l) for l in gzip.open('derived/summaries/matches.ndjson.gz', 'rt')]
tot = collections.Counter(); c = collections.Counter(); roles = collections.Counter(); br = collections.Counter(); brr = collections.defaultdict(collections.Counter)
n = 0
for s in S:
    if str(s['match_id']) not in have: continue
    n += 1; br[s['bracket']] += 1
    for p in s['players']:
        c[(p['hero_id'], 'any')] += 1; c[(p['hero_id'], p['role'])] += 1; roles[p['role']] += 1; brr[s['bracket']][p['role']] += 1
        tot[(p['hero_id'], p['role'])] += 0
print('replays with summary', n, 'of', len(have), dict(br))
print('role slots', dict(roles))
mn = sorted((c[(h, 'any')], nm[h]) for h in nm)
print('min per hero', mn[:5], 'heroes <10:', [x for x in mn if x[0] < 10])
for r in ('pos1', 'pos2'):
    v = sorted((c[(h, r)], nm[h]) for h in nm)
    print(r, 'heroes with >=5:', sum(x[0] >= 5 for x in v), '>=10:', sum(x[0] >= 10 for x in v), 'distinct', sum(x[0] > 0 for x in v), 'lowest 12 (non-zero):', [x for x in v if x[0] > 0][:12])
json.dump({'n': n, 'bracket': dict(br), 'role_slots': dict(roles), 'by_bracket_role': {b: dict(v) for b, v in brr.items()},
           'per_hero': {nm[h]: {'any': c[(h, 'any')], 'pos1': c[(h, 'pos1')], 'pos2': c[(h, 'pos2')]} for h in nm}}, open('derived/coverage.json', 'w'), indent=1)
