"""Build per-person past-institution records from a built Atlas page.

    python -X utf8 pipeline/tools/past_institutions_run.py PAGE [--sample N] [--seed S] [--offline]

Profile text comes from the page. SOM API lookups happen for --sample SOM people only
(0 = none); responses are cached and requests are spaced 1.5 s apart. Outputs contain
names, so they go to pipeline/out/past_inst/ (gitignored: no .py or .md is written there).
"""
from __future__ import annotations

import argparse
import collections
import csv
import json
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lib.atlas_page import people, read_page, slot_records  # noqa: E402
from lib.etd import PublicCache  # noqa: E402
from lib.past_institutions import from_activities, from_api, from_text, merge, strip_internal  # noqa: E402
from lib.source_jobs import SOM_API  # noqa: E402

PROFILE = re.compile(r'https://med\.emory\.edu/directory/profile/\?u=([A-Za-z0-9._-]+)$')
FIELDS = ('record_id', 'name', 'email', 'institution', 'kind', 'start_year', 'end_year', 'detail', 'local',
          'source', 'sources', 'sentence', 'internal', 'internal_fields', 'private', 'private_fields')


def text_records(person, links):
    """fd is the profile text kept with the links; b is the biography on the record."""
    found = []
    for field, text in (('fd', (links or {}).get('fd')), ('b', person.get('b'))):
        found += from_text(text, f'profile_text.{field}')
    return found


def api_records(netid, cache):
    """Own record only: the returned userName must echo the NetID asked for."""
    reply = json.loads(cache.get(SOM_API + netid))
    own = [r for r in reply if str(r.get('userName') or '').casefold() == netid.casefold()]
    if len(own) != 1:
        return [], 0
    found = from_api(own[0].get('userRecord'))
    overview = own[0].get('overview')  # the person's own directory bio
    if overview and overview != 'None':
        found += from_text(overview, 'profile_text.som_overview')
    found += from_activities(json.loads(cache.get(f'{SOM_API}{netid}/professional-activities')))
    publications = json.loads(cache.get(f'{SOM_API}{netid}/publications'))
    return found, sum(bool(p.get('pubMedId')) for p in publications)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('page')
    parser.add_argument('--sample', type=int, default=0)
    parser.add_argument('--seed', type=int, default=26)
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--out', default=str(Path(__file__).resolve().parents[1] / 'out' / 'past_inst'))
    args = parser.parse_args(argv)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    blocks = read_page(args.page)
    roster = people(blocks)
    links = slot_records(blocks, 'atlaslinks') or [None] * len(blocks['atlasdata']['pis'])
    som = []
    for person in roster:
        match = PROFILE.match((links[person['slot']] or {}).get('fu') or '')
        if match:
            som.append((person['record_id'], match.group(1).upper()))
    sample = dict(random.Random(args.seed).sample(som, min(args.sample, len(som))))
    cache = PublicCache(out / 'cache', 'EmoryLabAtlas-refresh/1.0', 1.5, offline=args.offline)

    rows, results, stats = [], {}, collections.Counter()
    failures = 0  # in a row
    for person in roster:
        rid = person['record_id']
        found = text_records(person, links[person['slot']])
        from_profile = merge(found)
        stats['people'] += 1
        stats['has_text'] += bool((links[person['slot']] or {}).get('fd') or person.get('b'))
        stats['text_found'] += bool(from_profile)
        # After 30 failures in a row the service is down or refusing us: stop asking, still write what we have.
        if rid in sample and failures < 30:
            try:
                structured, pmids = api_records(sample[rid], cache)
                failures = 0
            except Exception as error:  # one failed lookup must not lose the run
                stats[f'api_error_{type(error).__name__}'] += 1
                structured, pmids = [], 0
                failures += 1
            stats['sampled'] += 1
            stats['sample_api_found'] += bool(structured)
            stats['sample_text_found'] += bool(from_profile)
            stats['sample_any_found'] += bool(structured or from_profile)
            stats['sample_any_nonlocal'] += any(not r['local'] for r in structured + found)
            stats['sample_has_pmid_list'] += bool(pmids)
            found += structured
            if stats['sampled'] % 100 == 0:
                print(f"{stats['sampled']}/{len(sample)} looked up", file=sys.stderr, flush=True)
        merged = merge(found)
        if merged:
            results[rid] = merged
            for item in merged:
                rows.append(dict(item, record_id=rid, name=person['n'], email=person.get('email', ''),
                                 sources=';'.join(item['sources']),
                                 internal_fields=';'.join(item['internal_fields']),
                                 private_fields=';'.join(item['private_fields'])))
    stats['som_people'] = len(som)
    (out / 'past_institutions.json').write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding='utf-8')
    with (out / 'past_institutions.csv').open('w', encoding='utf-8-sig', newline='') as handle:
        writer = csv.DictWriter(handle, FIELDS)
        writer.writeheader()
        writer.writerows({k: row.get(k) for k in FIELDS} for row in rows)
    stats['records'] = len(rows)
    stats['records_internal_only'] = sum(row['internal'] for row in rows)
    stats['records_private_only'] = sum(row['private'] for row in rows)
    stats['people_with_records'] = len(results)
    stats['people_with_public_records'] = sum(bool(strip_internal(r)) for r in results.values())
    (out / 'stats.json').write_text(json.dumps(stats, indent=1), encoding='utf-8')
    print(json.dumps(stats, indent=1))


if __name__ == '__main__':
    main()
