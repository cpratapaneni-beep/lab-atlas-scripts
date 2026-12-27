"""Port human overrides, replacing the forbidden name join with email evidence.

Matching a publication title locates an audit work, not a person. The person is
then joined only through Organizer Email. Ambiguity stays unresolved. An explicit
record_id or email in a correction bypasses the historical-format migration.
"""
import csv
import re
from collections import defaultdict
from pathlib import Path

from matching import normalize
from runtime import read, write
from xlsx_read import load_workbook


def norm_link(value):
    value = (value or '').strip()
    match = re.search(r'pubmed\.ncbi\.nlm\.nih\.gov/(\d+)', value) or re.fullmatch(r'(\d{6,9})', value)
    if match:
        return match.group(1)
    match = re.search(r'(10\.\d{4,9}/\S+)', value)
    if match:
        return match.group(1).rstrip('/').lower()
    if value.startswith('https://dblp.org/'):
        return value
    return ''


def run(ctx):
    page = read(ctx.settings['paths']['page'])
    page_lists = {str(p['id']): p['pubs'] for p in page}
    by_email = defaultdict(set)
    for person in page:
        for email in [person.get('email') or '', *(person.get('email_aliases') or [])]:
            if email.strip():
                by_email[email.strip().lower()].add(str(person['id']))
    entries = []
    review = ctx.v117 / 'review'
    manual = review / 'manual_links.csv'
    if manual.exists():
        with manual.open(encoding='utf-8-sig', newline='') as handle:
            entries.extend(dict(r, title=r['our_title']) for r in csv.DictReader(handle))
    for path in sorted(review.glob('*link_review*.xlsx')):
        if path.name.startswith('~$'):
            continue
        rows = list(load_workbook(path)['Still unlinked'].iter_rows())
        if not rows:
            raise ValueError(f'Empty manual workbook: {path.name}')
        header = list(rows[0])
        for required in ('Person', 'Title', 'Paste correct link here'):
            if header.count(required) != 1:
                raise ValueError(f'{path.name}: expected one {required!r} column')
        for row in rows[1:]:
            record = dict(zip(header, row))
            if record['Paste correct link here']:
                entries.append({'person': record['Person'], 'title': record['Title'],
                                'link': record['Paste correct link here'],
                                'record_id': record.get('record_id') or record.get('Record ID') or '',
                                'email': record.get('email') or record.get('Email') or ''})
    needed = {normalize(e['title']) for e in entries if not e.get('record_id') and not e.get('email')}
    targets = defaultdict(set)
    if needed:
        csv.field_size_limit(10**9)
        with Path(ctx.settings['paths']['audit']).open(encoding='utf-8-sig', newline='') as handle:
            for number, row in enumerate(csv.DictReader(handle), 1):
                for title in {normalize(row.get('Title')), normalize(row.get('Work Title'))} & needed:
                    targets[title].update(by_email.get((row.get('Organizer Email') or '').strip().lower(), set()))
                if number % ctx.settings['http']['heartbeat'] == 0:
                    ctx.log(f'HEARTBEAT manual email migration {number} audit rows')
    receipts, unresolved = [], []
    for entry in entries:
        identifier = norm_link(str(entry['link'])) or ('remove' if str(entry['link']).strip().lower() == 'remove' else '')
        if entry.get('record_id'):
            candidates = {str(entry['record_id'])} & set(page_lists)
        elif entry.get('email'):
            candidates = by_email.get(entry['email'].strip().lower(), set())
        else:
            candidates = targets[normalize(entry['title'])]
        if len(candidates) != 1 or not identifier:
            unresolved.append({'title': entry['title'], 'reason': 'ambiguous/missing email-joined identity or invalid link',
                               'candidate_record_ids': sorted(candidates)})
            continue
        key, = candidates
        rows = ctx.data.setdefault(key, [dict(p) for p in page_lists[key]])
        hit = [p for p in rows if p['title'] == entry['title']]
        if len(hit) != 1:
            unresolved.append({'record_id': key, 'title': entry['title'], 'reason': f'expected one exact title, found {len(hit)}'})
            continue
        paper = hit[0]
        duplicate = any(p is not paper and str(p.get('pmid') or '').lower() == identifier.lower() for p in rows)
        if duplicate or identifier == 'remove':
            rows.remove(paper)
            reason = 'manual link proves duplicate identifier' if duplicate else 'explicit human remove instruction'
        else:
            paper['pmid'] = identifier
            reason = 'human link override'
            if identifier.isdigit():
                result = ctx.http.json_get('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=' + identifier)
                metadata = (result or {}).get('result', {}).get(identifier, {})
                if metadata.get('title', '').strip():
                    paper['title'] = metadata['title'].strip()
                    year = re.match(r'(\d{4})', metadata.get('pubdate', ''))
                    if year:
                        paper['tail'] = int(year.group(1))
        receipts.append({'record_id': key, 'title': entry['title'], 'identifier': identifier, 'reason': reason,
                         'identity_route': 'record_id' if entry.get('record_id') else 'email'})
    write(ctx.out / 'manual_receipts.json', receipts)
    write(ctx.out / 'manual_unresolved.json', unresolved)
    write(ctx.out / 'manual_status.json', {'applied': len(receipts), 'unresolved': len(unresolved)})
    ctx.log(f'Manual operations: {len(receipts)}; unresolved: {len(unresolved)}')

