"""v166 = v164 plus the papers v165 added, minus the doubtful ones. Nothing is thrown away.

usage: python -B apply.py --v165-code DIR --page V164 --pairs pairs.jsonl.gz --added added_all.csv.gz
                          --doubtful doubtful_v166.csv --out V166 [--restore-doubtful]

Doubtful papers stay out of the publication lists but are stored, with score and reason, in the
page's unread #atlasdoubt block. --restore-doubtful puts all of them back in the lists (that is
v165's set). To bring back single papers, delete their rows from the doubtful CSV and rerun.
"""
import argparse
import collections
import csv
import gzip
import hashlib
import json
import sys
from pathlib import Path


def read_csv(path):
    opener = gzip.open if str(path).endswith('.gz') else open
    with opener(path, 'rt', encoding='utf-8-sig', newline='') as handle:
        return list(csv.DictReader(handle))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    for name in ('v165-code', 'page', 'pairs', 'added', 'doubtful', 'out'):
        parser.add_argument('--' + name, required=True)
    parser.add_argument('--restore-doubtful', action='store_true')
    args = parser.parse_args()
    sys.path.insert(0, args.v165_code)
    import build_v165 as b
    out = Path(args.out)
    if out.resolve() == Path(args.page).resolve() or 'v164' in out.name or 'v165' in out.name:
        raise ValueError('refusing to overwrite an earlier page')

    added = read_csv(args.added)
    doubtful = {(d['person_id'], b.fold(d['title'])): d for d in read_csv(args.doubtful)}
    wanted = {(a['person_id'], b.fold(a['title'])) for a in added}
    missing = set(doubtful) - wanted
    if missing:
        raise ValueError(f'{len(missing)} doubtful rows are not among the added papers')
    copies = collections.defaultdict(list)
    with gzip.open(args.pairs, 'rt', encoding='utf-8') as handle:
        for line in handle:
            r = json.loads(line)
            key = (r['record_id'], b.fold(b.clean(r['title'])))
            if not r['listed'] and r['status'] != 'rejected' and key in wanted:
                copies[key].append(r)

    rows, hidden = [], collections.defaultdict(list)
    for a in added:
        key = (a['person_id'], b.fold(a['title']))
        # the copy v165 printed: same identifiers and status, then its own preference order
        r = min(copies[key], key=lambda r: (
            r['status'] != a['status'], (r['pmid'] or '') != a['pmid'], (r['doi'] or '') != a['doi'],
            str(r['year']) != a['year'], (r['venue'] or '') != a['venue'],
            r['type'] == 'preprint', not r['pmid'], r['work']))
        d = doubtful.get(key)
        if d is None or args.restore_doubtful:
            rows.append(r)
        if d is not None:
            hidden[a['person_id']].append([a['title'], a['doi'], a['pmid'], a['year'], a['venue'],
                                           float(d['score']), d['reason']])

    page, data, pubs = b.read_page(args.page)
    done = b.add(data, pubs, rows)
    b.write_page(out, page, data, pubs)
    text = out.read_bytes().decode('utf-8')
    end = text.index('</script>', b.block_span(text, 'atlaspubs')[1]) + len('</script>')
    block = f'<script type="application/octet-stream" id="atlasdoubt">{b.pack(hidden)}</script>'
    out.write_bytes((text[:end] + block + text[end:]).encode('utf-8'))
    print(json.dumps({'added_listed': len(done), 'rows_offered': len(rows), 'doubtful_stored': sum(map(len, hidden.values())),
                      'restored': args.restore_doubtful, 'bytes': out.stat().st_size,
                      'sha256': hashlib.sha256(out.read_bytes()).hexdigest()}))


if __name__ == '__main__':
    main()
