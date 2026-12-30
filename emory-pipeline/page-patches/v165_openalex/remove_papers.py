"""Take papers that v165 added back off a page. Only rows in an added-papers CSV can be removed.

    python -B remove_papers.py IN.html OUT.html LIST.csv [--person ID] [--doi DOI] [--pmid PMID]
                               [--title TEXT] [--all]

LIST.csv is added_not_proven.csv, added_proven_outside_field.csv, added_all.csv.gz, or your own
cut-down copy of one. With --all every row in it is removed; otherwise the filters pick rows and a
row must match all of them (--title is a substring).
"""
import argparse
import csv
import gzip
from pathlib import Path

from build_v165 import fold, norm_doi, pmid_of, read_page, totals, write_page


def chosen(row, args):
    return ((args.person is None or int(row['person_id']) == args.person)
            and (args.doi is None or norm_doi(row['doi']) == norm_doi(args.doi))
            and (args.pmid is None or row['pmid'] == args.pmid)
            and (args.title is None or fold(args.title) in fold(row['title'])))


def remove(data, pubs, rows):
    """Remove each (person_id, title) row from that person's lists. Returns how many came off."""
    titles = pubs['t'].split('\n')
    abstracts = set(pubs['a'])
    by_person = {}
    for row in rows:
        by_person.setdefault(int(row['person_id']), set()).add(fold(row['title']))
    removed = 0
    for slot, keys in by_person.items():
        person = data['pis'][slot]
        flat = pubs['p'].get(str(slot), [])
        entries = [flat[k:k + 2] for k in range(0, len(flat), 2)]
        kept = [e for e in entries if fold(titles[e[0]]) not in keys]
        if len(kept) == len(entries):
            continue
        removed += len(entries) - len(kept)
        pubs['p'][str(slot)] = [v for e in kept for v in e]
        if person.get('p'):
            person['p'] = [r for r in person['p'] if fold(data['pnames'][r[0]]) not in keys]
        person['pr'] = totals(kept, pubs, abstracts)
    return removed


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('source')
    parser.add_argument('target')
    parser.add_argument('list')
    parser.add_argument('--person', type=int)
    parser.add_argument('--doi')
    parser.add_argument('--pmid')
    parser.add_argument('--title')
    parser.add_argument('--all', action='store_true')
    args = parser.parse_args()
    if Path(args.source).resolve() == Path(args.target).resolve():
        raise ValueError('refusing to overwrite the input page')
    if not args.all and all(v is None for v in (args.person, args.doi, args.pmid, args.title)):
        parser.error('give a filter, or --all')
    opener = gzip.open if args.list.endswith('.gz') else open
    with opener(args.list, 'rt', encoding='utf-8-sig', newline='') as handle:
        rows = [r for r in csv.DictReader(handle) if args.all or chosen(r, args)]
    page, data, pubs = read_page(args.source)
    print('rows chosen', len(rows), '| papers removed', remove(data, pubs, rows))
    write_page(args.target, page, data, pubs)


if __name__ == '__main__':
    main()
