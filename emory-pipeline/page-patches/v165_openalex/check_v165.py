"""Data checks for v165 against v164, plus a removal round trip.

usage: python -B check_v165.py <v164.html> <v165.html> <added_all.csv.gz>
"""
import csv
import gzip
import json
import re
import sys

from build_v165 import block, fold, read_page, totals
from remove_papers import remove

results = []


def ok(name, value):
    results.append(bool(value))
    print('PASS' if value else 'FAIL', name)


def entries(pubs, titles, slot):
    flat = pubs['p'].get(slot, [])
    return [(titles[flat[k]], pubs['m'][flat[k]], flat[k + 1]) for k in range(0, len(flat), 2)]


def main(old_path, new_path, list_path):
    old, a, x = read_page(old_path)
    new, z, y = read_page(new_path)
    with gzip.open(list_path, 'rt', encoding='utf-8-sig', newline='') as handle:
        rows = list(csv.DictReader(handle))
    ok('same keys and same number of people', list(a) == list(z) and len(a['pis']) == len(z['pis']))
    ok('everything but people and search titles identical',
       all(a[k] == z[k] for k in a if k not in ('pis', 'pnames', '$pack')))
    labels = a['$pack']['labels']
    ok('search titles and source labels only appended',
       z['pnames'][:len(a['pnames'])] == a['pnames'] and z['$pack']['labels'][:len(labels)] == labels)
    strip = lambda p: {k: v for k, v in p.items() if k not in ('pr', 'p')}
    ok('no person field changed except totals and search titles',
       all(strip(p) == strip(q) for p, q in zip(a['pis'], z['pis'])))
    ok('old search titles kept',
       all((q.get('p') or [])[:len(p.get('p') or [])] == (p.get('p') or []) for p, q in zip(a['pis'], z['pis'])))
    n = len(x['y'])
    tx, ty = x['t'].split('\n'), y['t'].split('\n')
    ok('old works unchanged and columns parallel',
       ty[:n] == tx and all(y[k][:n] == x[k] for k in 'ycms')
       and len({len(ty), len(y['d'].split('\n')), len(y['y']), len(y['c']), len(y['m']), len(y['s'])}) == 1
       and max(y['s']) < len(y['v']))
    lost = gained = 0
    bad_total = []
    abstracts = set(y['a'])
    for slot in y['p']:
        before, after = entries(x, tx, slot), entries(y, ty, slot)
        remaining = list(after)
        for item in before:
            if item in remaining:
                remaining.remove(item)
            else:
                lost += 1
        gained += len(remaining)
        flat = y['p'][slot]
        if flat != x['p'].get(slot, []):
            want = totals([flat[k:k + 2] for k in range(0, len(flat), 2)], y, abstracts)
            if z['pis'][int(slot)].get('pr') != want:
                bad_total.append(slot)
    ok('no listed paper removed', not lost and set(x['p']) <= set(y['p']))
    ok(f'added entries match the list ({gained} / {len(rows)})', gained == len(rows))
    ok('totals of gaining people match their lists', not bad_total)
    rest = lambda h: re.sub(r'(<script[^>]*\bid="(atlasdata|atlaspubs)"[^>]*>).*?(</script>)', r'\1\3', h, flags=re.S)
    ok('everything outside the two data blocks byte-identical', rest(old) == rest(new))
    removed = remove(z, y, rows)
    after = y['t'].split('\n')
    ok(f'removing every listed row takes off exactly those ({removed})', removed == len(rows) and
       all(sorted(entries(x, tx, s)) == sorted(entries(y, after, s)) for s in y['p']))
    print(f'{sum(results)}/{len(results)} passed')
    sys.exit(0 if all(results) else 1)


if __name__ == '__main__':
    main(*sys.argv[1:])
