"""Apply historical J5 decisions using their frozen row references.

The verdict's row index belongs to the supplied historical list. It must never
index a newly rebuilt list, whose order/count can change with cache coverage.
"""
import csv
from pathlib import Path

from runtime import read, write


def apply_j5(ctx):
    original = read(ctx.settings['paths']['unindexed'])
    review = Path(ctx.settings['paths']['review116'])
    with (review / 'abstracts_review.csv').open(encoding='utf-8-sig', newline='') as handle:
        references = {r['row_id']: r for r in csv.DictReader(handle)}
    unresolved = []
    promoted = 0
    with (review / 'J5_VERDICTS.csv').open(encoding='utf-8-sig', newline='') as handle:
        for verdict in csv.DictReader(handle):
            if verdict['verdict'] != 'paper':
                continue
            key, index = verdict['row_id'].split(':')
            row = original[key][int(index)]
            if row['title'] != references[verdict['row_id']]['title'] or row['flag'] not in ('a', 'u'):
                raise ValueError(f'J5 frozen title/flag mismatch: {verdict["row_id"]}')
            matches = [p for p in ctx.data.get(key, []) if p['title'] == row['title'] and p.get('pmid') == row.get('pmid')]
            if len(matches) != 1:
                unresolved.append({'row_id': verdict['row_id'], 'title': row['title'],
                                   'reason': f'expected one rebuilt work, found {len(matches)}'})
                continue
            if matches[0]['flag'] not in ('a', 'u', 'r'):
                raise ValueError(f'J5 unsupported rebuilt flag: {verdict["row_id"]}')
            matches[0]['flag'] = 'r'
            promoted += 1
    for key, rows in ctx.data.items():
        ctx.data[key] = [p for p in rows if p['flag'] != 'u']
    write(ctx.out / 'j5_unresolved.json', unresolved)
    ctx.log(f'J5 promoted: {promoted}; unresolved historical decisions: {len(unresolved)}')

