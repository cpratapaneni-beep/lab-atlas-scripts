"""Put physician details on an atlas page where the profile has none.

usage: python -B apply_physicians.py --page IN --out OUT [--profiles profiles.csv]
                                     [--drop-healthcare] [--drop-internal]

Only the atlaslinks block changes: an empty description ("fd", shown on the profile sheet) and an empty
faculty link ("fu") are filled for the record with that number and name. Each filled record also carries a
hidden "phys" mark naming the source of every value, with vis "internal" for values resting on directory
entries marked Internal. --drop-healthcare leaves out everything taken from Emory Healthcare pages and
--drop-internal everything marked internal; use them for copies that will be shared. Text written by an
earlier run is rebuilt, so the flags also work on an already filled page. Nothing is renumbered, atlasdata is
not touched, and running it again changes nothing. Standard library only.
"""
import argparse
import csv
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / 'data' / 'profiles.csv'
TAG = 'physician_profiles'
NAMES = {'directory': 'Emory School of Medicine directory', 'emory_healthcare': 'Emory Healthcare',
         'nppes': 'NPPES registry', 'cms': 'CMS Doctors and Clinicians'}


def block_span(html, name):
    opening = f'<script id="{name}" type="application/json">'
    assert html.count(opening) == 1, f'{name} block must occur exactly once'
    start = html.index(opening) + len(opening)
    return start, html.index('</script>', start)


def choose(row, drop_healthcare=False, drop_internal=False):
    """(values, marks): for each field the first offer the flags allow."""
    values, marks = {}, {}
    for field, offers in json.loads(row['alternatives'] or '{}').items():
        for offer in offers:
            if drop_healthcare and offer['s'] == 'emory_healthcare':
                continue
            value, internal = offer['v'], offer.get('vis') == 'internal'
            if internal and drop_internal:
                value, internal = offer.get('public', ''), False
            if value:
                values[field] = value
                marks[field] = dict(s=offer['s'], **({'vis': 'internal'} if internal else {}))
                break
    return values, marks


def describe(values, marks):
    """One plain sentence per known fact; empty when there is nothing beyond an identifier."""
    if not any(values.get(k) for k in ('specialty', 'medical_school', 'residency', 'fellowship')):
        return ''
    lines = []
    if values.get('specialty'):
        lines.append(f'Specialty: {values["specialty"]}.')
    if values.get('medical_school'):
        detail = ', '.join(x for x in (values.get('degree'), values.get('grad_year')) if x)
        lines.append(f'Medical school: {values["medical_school"]}' + (f' ({detail}).' if detail else '.'))
    for key, label in (('residency', 'Residency'), ('fellowship', 'Fellowship')):
        if values.get(key):
            lines.append(f'{label}: {values[key]}.')
    if values.get('npi'):
        lines.append(f'NPI {values["npi"]}.')
    used = dict.fromkeys(marks[k]['s'] for k in ('specialty', 'medical_school', 'residency', 'fellowship', 'npi')
                         if k in marks)
    return ' '.join(lines + ['Source: ' + ', '.join(NAMES[s] for s in used) + '.'])


def apply(html, rows, drop_healthcare=False, drop_internal=False):
    pis_at, pis_end = block_span(html, 'atlasdata')
    pis = json.loads(html[pis_at:pis_end])['pis']
    start, end = block_span(html, 'atlaslinks')
    links = json.loads(html[start:end])
    stats = dict(descriptions=0, links=0, records_changed=0)
    for row in rows:
        i = int(row['id'])
        assert pis[i]['n'] == row['name'], f'record {i} is not {row["name"]}'
        entry = links['people'][i]
        before = dict(entry)
        # undo our own earlier fill so the flags decide afresh
        if entry.get('fds') == TAG:
            entry['fd'], entry['fds'] = None, None
        if entry.get('fsrc') == TAG:
            entry['fu'], entry['fsrc'] = None, None
        entry.pop('phys', None)
        values, marks = choose(row, drop_healthcare, drop_internal)
        used = {}
        text = describe(values, marks)
        if text and not entry.get('fd') and not pis[i].get('b'):
            entry['fd'], entry['fds'] = text, TAG
            used.update({k: v for k, v in marks.items() if k != 'profile_url'})
        url = values.get('profile_url')
        if url and not entry.get('fu') and not pis[i].get('u'):
            assert re.match(r'https://[^\s<>"\']+$', url), url
            entry['fu'], entry['fsrc'] = url, TAG
            used['profile_url'] = marks['profile_url']
        if used:
            entry['phys'] = used
        stats['descriptions'] += entry.get('fds') == TAG
        stats['links'] += entry.get('fsrc') == TAG
        stats['records_changed'] += entry != before
    if not stats['records_changed']:
        return html, stats
    text = json.dumps(links, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    return html[:start] + text + html[end:], stats


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--profiles', default=str(DATA))
    parser.add_argument('--drop-healthcare', action='store_true')
    parser.add_argument('--drop-internal', action='store_true')
    args = parser.parse_args(argv)
    assert Path(args.page).resolve() != Path(args.out).resolve(), 'write to a new file'
    with open(args.profiles, encoding='utf-8-sig', newline='') as handle:
        rows = list(csv.DictReader(handle))
    out, stats = apply(Path(args.page).read_bytes().decode('utf-8'), rows, args.drop_healthcare, args.drop_internal)
    Path(args.out).write_bytes(out.encode('utf-8'))
    print(json.dumps(stats))


if __name__ == '__main__':
    main()
