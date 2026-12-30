"""python -m physician_profiles --page atlas.html --out DIR [--offline] [--cms-file DAC.csv] (run from pipeline/)

Writes DIR/profiles.csv (accepted fields with identity evidence), DIR/ambiguous.csv (candidates not merged,
with the reason) and DIR/summary.json. The page is only read.

The CMS file is https://data.cms.gov/provider-data/dataset/mj5m-pzi6, downloaded in a browser: the host
refuses automated requests with this program's User-Agent.
"""
from __future__ import annotations

import argparse
import csv
import json
from collections import Counter
from pathlib import Path

from . import sources
from .core import Fetcher, name_parts, people, targets
from .extra_sources import allowed

HERE = Path(__file__).resolve().parent
NPPES_CACHE = HERE.parent.parent / 'campus/data/cache/npi'
VALUES = ['degree', 'specialty', 'medical_school', 'grad_year', 'residency', 'fellowship']
FIELDS = ['id', 'name', 'netid', 'kind', 'departments', *VALUES, 'npi', 'profile_url', 'sources', 'evidence', 'alternatives']


def merge(row, found, source):
    """First source wins the column; every offer is kept, in order, so that a shared copy can drop a source."""
    added = False
    for key in [*VALUES, 'npi', 'profile_url']:
        if found.get(key):
            mark = found.get('marks', {}).get(key, {})
            row['alternatives'].setdefault(key, []).append(dict(mark, v=found[key], s=source))
            added = True
            if not row.get(key):
                row[key] = found[key]
    if added:
        row['sources'].append(source)
        row['evidence'].append(found['evidence'])


def write(path, fields, rows):
    with open(path, 'w', newline='', encoding='utf-8') as handle:
        writer = csv.DictWriter(handle, fields, extrasaction='ignore')
        writer.writeheader()
        writer.writerows(rows)


def run(page, out, offline=False, cms_file=None, cache=None, nppes_cache=NPPES_CACHE):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    everyone = people(Path(page).read_text(encoding='utf-8'))
    todo = targets(everyone)
    fetch = Fetcher(Path(cache) if cache else HERE / 'cache', offline)
    rules = {}
    index = {name: [u for u in urls if allowed(u, fetch, rules)] for name, urls in sources.provider_index(fetch).items()}
    pool = sources.nppes_pool(fetch)
    print('registry pool', sum(map(len, pool.values())), flush=True)
    names = Counter(name_parts(p['name'])[:2] for p in everyone)
    netids = Counter(p['netid'] for p in everyone if p['netid'])
    rows, unsure = [], []
    for n, person in enumerate(todo, 1):
        row = dict(person, departments='; '.join(person['depts']), sources=[], evidence=[], alternatives={})
        namesake = names[name_parts(person['name'])[:2]] > 1
        asked = []
        if netids[person['netid']] > 1:
            unsure.append(dict(row, source='directory', reason=f'NetID {person["netid"]} is on two records'))
        else:
            asked.append(('directory', sources.directory(person, fetch)))
        if namesake:
            unsure.append(dict(row, source='name sources', reason='another Atlas record has this first and last name'))
        else:
            asked.append(('emory_healthcare', sources.provider_page(person, fetch, index)))
            asked.append(('nppes', sources.nppes(person, pool, nppes_cache)))
        for source, (found, problem) in asked:
            if found:
                merge(row, found, source)
            elif problem.startswith(('NetID', 'NPI', 'provider page http')) or 'carry this name (' in problem \
                    or ('Georgia physicians' in problem and not problem.startswith('0 ')):
                unsure.append(dict(row, source=source, reason=problem))
        rows.append(row)
        if n % 100 == 0:
            print(n, 'of', len(todo), '| requests', fetch.requests, '| refused', fetch.blocked, flush=True)
    if cms_file:
        table = sources.cms_table(cms_file, {r['npi'] for r in rows if r.get('npi')})
        for row in rows:
            if row.get('npi') in table:
                merge(row, dict(table[row['npi']], evidence=f'CMS row for NPI {row["npi"]}'), 'cms')
    # a clinical department alone does not make a physician: those need a medical degree or registry entry
    rows = [r for r in rows if r['kind'] == 'physician' or r.get('degree') or r.get('npi') or r.get('medical_school')]
    matched = [r for r in rows if r['sources'] and any(r.get(k) for k in [*VALUES, 'npi'])]
    filled = [r for r in matched if any(r.get(k) for k in VALUES if k != 'degree')]
    for r in matched:
        r['sources'], r['evidence'] = '+'.join(r['sources']), ' | '.join(r['evidence'])
        r['alternatives'] = json.dumps(r['alternatives'], ensure_ascii=False)
    write(out / 'profiles.csv', FIELDS, matched)
    write(out / 'ambiguous.csv', ['id', 'name', 'netid', 'departments', 'source', 'reason'], unsure)
    summary = dict(
        records=len(everyone), screened_without_profile=len(todo),
        physicians_without_profile=sum(t['kind'] == 'physician' for t in todo),
        degree_unknown_screened=sum(t['kind'] == 'possible' for t in todo),
        matched=len(matched), filled=len(filled),
        filled_by_field={k: sum(bool(r.get(k)) for r in filled) for k in VALUES},
        matched_by_source=Counter(s for r in matched for s in r['sources'].split('+')),
        ambiguous_people=len({r['id'] for r in unsure}), cms_file=bool(cms_file),
        requests=fetch.requests, refused_hosts=fetch.blocked)
    (out / 'summary.json').write_text(json.dumps(summary, indent=1), encoding='utf-8')
    print(json.dumps(summary, indent=1), flush=True)
    return summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--cms-file')
    parser.add_argument('--cache')
    parser.add_argument('--nppes-cache', type=Path, default=NPPES_CACHE)
    args = parser.parse_args(argv)
    run(args.page, args.out, args.offline, args.cms_file, args.cache, args.nppes_cache)


if __name__ == '__main__':
    main()
