"""v165 = v164 plus every proven or needs-review OpenAlex paper the profiles did not list.

Only the publication lists (#atlaspubs) and, for each gaining person, their totals (pis[].pr) and,
up to TOP titles, their search titles (pis[].p) change. No person is added, removed or renumbered,
no paper is taken off, and the page shows no label for unproven papers: the private CSVs record them.

usage: python -B build_v165.py --page V164 --pairs pairs.jsonl.gz --hold hold.json --trial DIR
                               --previous OLD_PAGE [...] --out V165 --lists DIR

Left out: pairs the audit rejected (which includes the earlier namesake removals), the owner's "no"
answers, records the v161 audit held, and titles an older page listed that a later one removed.
"""
import argparse
import base64
import csv
import gzip
import hashlib
import html as htmllib
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

# the same title key and abstract test the v148 and v161 lists were built with
ABSTRACT = re.compile(r"^(?:late.breaking )?(?:abstracts?\s+\S*\d|\(?[a-z]{0,6}[-. ]?\d{2,}(?:[-./]\d+)*[a-z]?\)?"
                      r"[:.\s|-]\s*\S|\(?[a-z]{1,5}-?\d+(?:[-.]\d+)*\)?[:.|])", re.I)
TOP = 10
FIELDS = ['person_id', 'name', 'title', 'doi', 'pmid', 'year', 'venue', 'status', 'reason']


def fold(title):
    text = ''.join(c for c in unicodedata.normalize('NFKD', title or '') if not unicodedata.combining(c))
    return re.sub(r'\W', '', text.lower())[:140]


def clean(title):
    text = re.sub(r'</?[A-Za-z][^<>]*>', '', htmllib.unescape(title or ''))
    return re.sub(r'(?<!\.)\.$', '', ' '.join(text.split()))


def norm_doi(doi):
    return re.sub(r'^https?://(?:dx\.)?doi\.org/', '', ''.join(str(doi or '').split()).lower())


def pmid_of(value):
    return int(value) if str(value).isdigit() else 0


def block_span(page, ident):
    found = list(re.finditer(r'<script[^>]*\bid="%s"[^>]*>(.*?)</script>' % ident, page, re.S))
    if len(found) != 1:
        raise ValueError(f'script block {ident}: found {len(found)}')
    return found[0].span(1)


def block(page, ident):
    start, end = block_span(page, ident)
    return page[start:end]


def put_block(page, ident, text):
    start, end = block_span(page, ident)
    return page[:start] + text + page[end:]


def unpack(text):
    return json.loads(gzip.decompress(base64.b64decode(text)))


def pack(value):
    raw = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    return base64.b64encode(gzip.compress(raw, 9, mtime=0)).decode('ascii')


def read_page(path):
    page = Path(path).read_bytes().decode('utf-8')
    return page, json.loads(block(page, 'atlasdata')), unpack(block(page, 'atlaspubs'))


def write_page(path, page, data, pubs):
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    text = re.sub(r'</(?=script)', r'<\\/', text, flags=re.I)
    page = put_block(page, 'atlasdata', text)
    Path(path).write_bytes(put_block(page, 'atlaspubs', pack(pubs)).encode('utf-8'))


def totals(entries, pubs, abstracts):
    years = [pubs['y'][i] for i, _ in entries if pubs['y'][i]]
    return [len(entries), max(years, default=0), sum(y > 2021 for y in years),
            sum(i in abstracts for i, _ in entries)]


def listed_keys(pubs, titles):
    """slot -> (folded titles, PMIDs) that a page lists."""
    return {int(slot): ({fold(titles[i]) for i in flat[::2]}, {pubs['m'][i] for i in flat[::2] if pubs['m'][i]})
            for slot, flat in pubs['p'].items()}


def removed_since(previous, pubs):
    """(slot, folded title) an older page listed that the current page no longer does."""
    now = listed_keys(pubs, pubs['t'].split('\n'))
    gone = set()
    for path in previous:
        _, _, old = read_page(path)
        titles = old['t'].split('\n')
        for slot, flat in old['p'].items():
            have_titles, have_pmids = now.get(int(slot), (set(), set()))
            for i in flat[::2]:
                if fold(titles[i]) not in have_titles and not (old['m'][i] and old['m'][i] in have_pmids):
                    gone.add((int(slot), fold(titles[i])))
    return gone


def said_no(trial):
    """(slot, folded title) The owner answered "no" to in chat."""
    def rows(name):
        with open(Path(trial, name), encoding='utf-8-sig', newline='') as handle:
            return list(csv.DictReader(handle))
    slot = {r['row']: int(r['record_id']) for r in rows('labelling_key.csv')}
    title = {r['row']: r['title'] for r in rows('labelling_sheet.csv')}
    return {(slot[r['row']], fold(clean(title[r['row']]))) for r in rows('chat_answers.csv')
            if r['is_theirs'] == 'no'}


def add(data, pubs, rows):
    """Put `rows` into the lists. Returns [(slot, title, row)] actually added."""
    titles, dois = pubs['t'].split('\n'), pubs['d'].split('\n')
    venues = {name: i for i, name in enumerate(pubs['v'])}
    venue_names = dict(enumerate(pubs['v']))
    abstracts = set(pubs['a'])
    by_title = {}
    for i, title in enumerate(titles):
        by_title.setdefault(fold(title), []).append(i)

    def work(row, title):
        pmid, doi = pmid_of(row['pmid']), norm_doi(row['doi'])
        for i in by_title.get(fold(title), []):  # the same paper already on someone else's list
            if (pmid and pubs['m'][i] == pmid) or (not pmid and doi and norm_doi(dois[i]) == doi):
                return i
        i = len(titles)
        titles.append(title)
        dois.append('' if pmid else ''.join(str(row['doi'] or '').split()))
        pubs['y'].append(int(row['year']))
        pubs['c'].append(int(row['cited'] or 0))
        pubs['m'].append(pmid)
        venue = ' '.join(str(row['venue'] or '').split())
        pubs['s'].append(venues.setdefault(venue, len(venues)))
        venue_names[venues[venue]] = venue
        by_title.setdefault(fold(title), []).append(i)
        if row['type'] == 'abstract' or ABSTRACT.match(title):
            abstracts.add(i)
        return i

    shared, labels = {}, {}
    for i, title in enumerate(data['pnames']):
        shared.setdefault(title, i)
    for i, label in enumerate(data['$pack']['labels']):
        labels.setdefault(label, i)

    def search_row(i):
        """The packed pis[].p form: [title index, source label index, year, pmid]."""
        title = titles[i]
        if title not in shared:
            shared[title] = len(data['pnames'])
            data['pnames'].append(title)
        label = venue_names[pubs['s'][i]] or 'OpenAlex'
        if label not in labels:
            labels[label] = len(data['$pack']['labels'])
            data['$pack']['labels'].append(label)
        return [shared[title], labels[label], pubs['y'][i] or None, pubs['m'][i] or '']

    by_person = {}
    for row in rows:
        by_person.setdefault(int(row['record_id']), []).append(row)
    added = []
    # proven before review, journal version before preprint, with a PMID before without
    order = lambda r: (r['status'] != 'proven', r['type'] == 'preprint', not r['pmid'], r['work'])
    for slot, mine in sorted(by_person.items()):
        person = data['pis'][slot]
        if person.get('mg') is not None:
            raise ValueError(f'slot {slot} is a merged-away record')
        flat = pubs['p'].get(str(slot), [])
        entries = [flat[k:k + 2] for k in range(0, len(flat), 2)]
        search = person.get('p') or []
        searchable = {fold(data['pnames'][r[0]]) for r in search}
        have_titles = {fold(titles[i]) for i, _ in entries} | searchable
        have_pmids = {pubs['m'][i] for i, _ in entries} | {pmid_of(r[3]) for r in search if len(r) > 3}
        have_dois = {norm_doi(dois[i]) for i, _ in entries}
        have_pmids.discard(0)
        have_dois.discard('')
        new = []
        for row in sorted(mine, key=order):
            title = clean(row['title'])
            key, pmid, doi = fold(title), pmid_of(row['pmid']), norm_doi(row['doi'])
            if not key or key in have_titles or pmid in have_pmids or doi in have_dois:
                continue
            have_titles.add(key)
            have_pmids |= {pmid} - {0}
            have_dois |= {doi} - {''}
            new.append([work(row, title), row['place']])
            added.append((slot, title, row))
        if not new:
            continue
        if len(search) < TOP:
            person['p'] = search
        for i, _ in sorted(new, key=lambda e: (-(pubs['y'][e[0]] or 0), e[0])):
            if len(search) >= TOP:
                break
            if fold(titles[i]) not in searchable:
                searchable.add(fold(titles[i]))
                search.append(search_row(i))
        entries = sorted(entries + new, key=lambda e: (-(pubs['y'][e[0]] or 0), e[0]))
        pubs['p'][str(slot)] = [v for e in entries for v in e]
        person['pr'] = totals(entries, pubs, abstracts)
    pubs['t'], pubs['d'] = '\n'.join(titles), '\n'.join(dois)
    pubs['v'] = list(venues)
    pubs['a'] = sorted(abstracts)
    return added


def write_list(path, data, added, reason):
    opener = gzip.open if path.suffix == '.gz' else open
    with opener(path, 'wt', encoding='utf-8-sig', newline='') as handle:
        out = csv.writer(handle)
        out.writerow(FIELDS)
        for slot, title, r in added:
            out.writerow([slot, data['pis'][slot].get('n', ''), title, r['doi'] or '', r['pmid'] or '',
                          r['year'], r['venue'] or '', r['status'], reason(r)])


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    for name in ('page', 'pairs', 'hold', 'trial', 'out', 'lists'):
        parser.add_argument('--' + name, required=True)
    parser.add_argument('--previous', nargs='*', default=[])
    args = parser.parse_args()
    if Path(args.out).resolve() == Path(args.page).resolve() or 'v164' in Path(args.out).name:
        raise ValueError('refusing to overwrite the input page')

    page, data, pubs = read_page(args.page)
    held = {int(x) for x in json.loads(Path(args.hold).read_text(encoding='utf-8'))}
    gone, no = removed_since(args.previous, pubs), said_no(args.trial)
    left, keep = Counter(), []
    with gzip.open(args.pairs, 'rt', encoding='utf-8') as handle:
        for line in handle:
            r = json.loads(line)
            if r['listed']:
                left['already listed (audit)'] += 1
                continue
            key = (int(r['record_id']), fold(clean(r['title'])))
            if r['status'] == 'rejected':
                left['rejected: ' + r['rule']] += 1
            elif key in no:
                left['Owner answered no'] += 1
            elif key in gone:
                left['removed from an earlier page'] += 1
            elif key[0] in held:
                left['record held by v161 audit (' + r['status'] + ')'] += 1
            elif not r['year'] or data['pis'][key[0]].get('mg') is not None:
                left['no year or merged record'] += 1
            else:
                keep.append(r)

    # proven pairs that v161's field check did not trust enough to add unread
    slot_has_list = {int(s) for s, flat in pubs['p'].items() if flat}

    def field_checked(r):
        has_list = int(r['record_id']) in slot_has_list
        if r['rule'] == 'own email' or (has_list and r['field_fits']):
            return True
        return not has_list and r['unique'] and r['rule'] == 'full name and own Emory department'

    weak = {(r['record_id'], r['work']) for r in keep if r['status'] == 'proven' and not field_checked(r)}
    offered = len(keep)
    added = add(data, pubs, keep)
    left['already on the page or a duplicate'] = offered - len(added)
    lists = Path(args.lists)
    lists.mkdir(parents=True, exist_ok=True)
    review = [a for a in added if a[2]['status'] == 'review']
    unsure = [a for a in added if a[2]['status'] == 'proven' and (a[2]['record_id'], a[2]['work']) in weak]
    write_list(lists / 'added_not_proven.csv', data, review, lambda r: r['why'])
    write_list(lists / 'added_proven_outside_field.csv', data, unsure,
               lambda r: f"proven by {r['rule']}, but outside the field of their listed papers")
    write_list(lists / 'added_all.csv.gz', data, added, lambda r: r['why'] or r['rule'])
    write_page(args.out, page, data, pubs)
    summary = {
        'added': len(added), 'added_by_status': Counter(a[2]['status'] for a in added),
        'added_proven_failing_v161_field_check': len(unsure),
        'people_gaining': len({a[0] for a in added}),
        'people_gaining_unproven': len({a[0] for a in review}),
        'people_with_no_list_before': len({a[0] for a in added} - slot_has_list),
        'held_records': len(held), 'left_out': left,
        'page_bytes': Path(args.out).stat().st_size,
        'sha256': hashlib.sha256(Path(args.out).read_bytes()).hexdigest()}
    (lists / 'summary.json').write_text(json.dumps(summary, indent=1), encoding='utf-8')
    print(json.dumps(summary, indent=1))


if __name__ == '__main__':
    main()
