"""Baseline projection and review-only change accounting."""
from __future__ import annotations

import re
from collections import Counter

from lib.atlas_page import slot_records
from lib.master_io import digest

PROVIDER = re.compile(r'emoryhealthcare\.org|choa\.org', re.I)


def publication_rows(person, atlas):
    labels = atlas.get('$pack', {}).get('labels', [])
    rows = []
    for paper in person.get('p', []):
        if isinstance(paper, dict):
            row = dict(paper)
        elif atlas.get('$pack', {}).get('v') == 1:
            row = {'title': atlas['pnames'][paper[0]], 'label': labels[paper[1]],
                   'tail': paper[2], 'pmid': paper[3],
                   'flag': paper[4] if len(paper) > 4 else atlas['$pack']['flag']}
        elif len(paper) == 4 and isinstance(paper[1], str):
            # Unpacked pages up to v103: [title, "journal, year", pmid, flag].
            label, _, year = paper[1].rpartition(', ')
            row = {'title': paper[0], 'label': label or paper[1], 'tail': int(year) if year.isdigit() else None,
                   'pmid': paper[2], 'flag': paper[3]}
        else:
            raise ValueError('Unpacked publication array schema requires an explicit decoder')
        rows.append(row)
    return rows


def baseline_sources(blocks, roster):
    from lib import gdbbs
    atlas = blocks['atlasdata']
    page_programs = gdbbs.page_memberships(atlas.get('gdbbs'), gdbbs.address_index(roster))
    result = {name: [] for name in ('directories', 'grants', 'publications', 'mentors', 'links')}
    links = slot_records(blocks, 'atlaslinks') or []
    physicians = slot_records(blocks, 'atlasphys') or []
    history = blocks.get('surehist', {}).get('pis', {})
    for index, person in enumerate(roster):
        common = {'record_id': person['record_id'], 'email': person['email'], 'reason': 'current-page baseline'}
        departments = [atlas['depts'][number]['n'] for number in person.get('d', [])] if 'depts' in atlas else person.get('department', [])
        # Side blocks are indexed by page slot (merged-away slots are skipped in
        # the roster but keep their slot), never by roster position.
        slot = person['slot']
        link = (links[slot] if links else None) or {}
        physician = (physicians[slot] if physicians else None) or {}
        result['directories'].append({**common, 'name': person.get('n', ''),
            'bio': person.get('b', link.get('fd') or ''), 'url': person.get('u', link.get('fu') or ''),
            'title': person.get('designation', ''), 'department': departments,
            'emeritus': person.get('status') == 'emeritus', 'degrees': person.get('g', '')})
        if person['record_id'] in page_programs:
            result['directories'][-1]['gdbbs_programs'] = gdbbs.merge({}, page_programs[person['record_id']])[0]
        nih_ids = {row[0]: row[1] for row in person.get('nih', [])}
        repeats = Counter()
        for title in person.get('gn', []):
            receipt = blocks.get('atlasgrantfix', {}).get(person['record_id'], {}).get(title)
            appl_id = nih_ids.get(title) or (receipt[0] if receipt else '')
            item_id = str(appl_id) if appl_id else title
            # The page can list one title twice (seen live); each listing needs its own diff key.
            repeats[item_id] += 1
            if repeats[item_id] > 1:
                item_id += f'#{repeats[item_id]}'
            result['grants'].append({**common, 'item_id': item_id,
                'title': title, 'active': True, 'url': f'https://reporter.nih.gov/project-details/{appl_id}' if appl_id else ''})
        for paper in publication_rows(person, atlas):
            result['publications'].append({**common, **paper})
        for record in history.get(person['record_id'], {}).get('records', []):
            result['mentors'].append({**common, 'year': record.get('y'), 'term': record.get('term', ''),
                'program': record.get('program', ''), 'title': record.get('title', ''),
                'url': record.get('url', ''), 'source_file': record.get('source', '')})
        # Mirrors the page: a non-provider legacy 'u' is the displayed profile,
        # provider pages (EHC/CHOA) are the clinician link; lab links are not shipped.
        legacy = person.get('u') or ''
        provider = bool(PROVIDER.search(legacy))
        # Every profile page the person has (school, SOM, clinician), in page order;
        # same set as build_v118.profile_links / merge_profiles.
        if person.get('merge_profiles'):
            profiles = [item['url'] for item in person['merge_profiles'] if item.get('url')]
        else:
            profiles = [legacy, link.get('fu') or '', physician.get('pu') if physician.get('c') == 'P' else '']
        result['links'].append({**common, 'faculty_url': legacy if legacy and not provider else link.get('fu') or '',
            'physician_url': physician.get('pu') or (legacy if provider else ''), 'lab_url': link.get('lu') or '',
            'profiles': unique_urls(profiles)})
    for name, rows in result.items():
        assign_item_ids(name, rows)
    return result


def unique_urls(urls):
    """Drop blanks and repeats (http/https, trailing slash, case), keeping first spelling and order."""
    seen, result = set(), []
    for url in urls:
        key = str(url or '').strip().rstrip('/').replace('http://', 'https://').casefold()
        if key and key not in seen:
            seen.add(key)
            result.append(str(url).strip())
    return result


def item_identity(source, row):
    """The part of an item_id that names the item, before its '#<n>' occurrence number."""
    if source == 'publications':
        return str(row.get('title', '')).casefold().strip()
    if source == 'mentors':
        # Program + year + normalised title identify a mentoring record; URLs/source files/terms
        # differ between the page's history and a fresh collection, so they are not part of the key.
        return digest({'program': str(row.get('program') or '').casefold(), 'year': str(row.get('year') or ''),
                       'title': ''.join(ch for ch in str(row.get('title') or '').casefold() if ch.isalnum())})
    return row.get('title', '')


def assign_item_ids(source, rows):
    """Fill missing item_ids with '<identity>#<n>', n counting repeats of one item for one person.

    The counter is per person, so a row without a record_id is left unnumbered;
    lib.identity.normalize_rows numbers it once the identity join has found its
    person. A generated id skips any id the same person's rows already carry.
    """
    if source in ('directories', 'links'):
        for row in rows:
            row.setdefault('item_id', '')
        return
    taken = {(str(row['record_id']), str(row['item_id'])) for row in rows if row.get('record_id') and row.get('item_id')}
    occurrences = Counter()
    for row in rows:
        if row.get('item_id') or not row.get('record_id'):
            continue
        person = str(row['record_id'])
        identity = item_identity(source, row)
        while True:
            occurrences[person, identity] += 1
            item_id = f'{identity}#{occurrences[person, identity]}'
            if (person, item_id) not in taken:
                break
        row['item_id'] = item_id
        taken.add((person, item_id))


def sanity(old_count, new_count, warn=.02, fail=.10):
    fraction = max(0, old_count - new_count) / old_count if old_count else 0
    return {'status': 'FAIL' if fraction > fail else 'WARN' if fraction > warn else 'PASS',
            'drop_fraction': fraction, 'before_people': old_count, 'after_people': new_count}


# Collector bookkeeping the page never shows. It stays in the snapshot rows, but
# counting it as a change would mark every refreshed person "changed" and trip
# the mass-change gate on a correct run.
PROVENANCE = {
    'directories': {'email_equivalence', 'gdbbs_advisor_relationships', 'som_department'},
    'mentors': {'name', 'source_page'},
    'grants': {'nih_project', 'nih_appl_ids'},
}


def comparable(source, field, value):
    if source == 'directories' and field == 'directory_state':
        # The page has no staff state; only a possible departure is a change to review.
        return value if value == 'not_current_staff_review' else None
    if source == 'mentors' and field == 'year':
        return str(value if value is not None else '')  # page stores int, collectors text
    return value


def diff_source(source, old, new, warn=.02, fail=.10):
    def keyed(rows):
        result = {}
        for row in rows:
            key = (str(row['record_id']), str(row.get('item_id', '')))
            if key in result:
                raise ValueError(f'{source}: duplicate diff key {key}')
            result[key] = row
        return result
    before, after = keyed(old), keyed(new)
    changes = []
    ignored = {'source', 'reason', 'join_method', 'retrieved_at', 'source_url', 'review_required', 'evidence', 'source_identity'}
    ignored |= PROVENANCE.get(source, set())
    for key in sorted(before.keys() | after.keys()):
        a, b = before.get(key), after.get(key)
        if a is None:
            kind, fields = 'added', []
        elif b is None:
            kind, fields = 'removed', []
        else:
            fields = sorted(field for field in a.keys() | b.keys()
                            if field not in ignored and comparable(source, field, a.get(field)) != comparable(source, field, b.get(field)))
            if not fields:
                continue
            kind = 'linked' if source == 'publications' and not a.get('pmid') and b.get('pmid') else 'changed'
            if source == 'directories' and not a.get('emeritus') and b.get('emeritus'):
                kind = 'now_emeritus'
            if source == 'grants' and a.get('active') and not b.get('active'):
                kind = 'ended'
            if source == 'links' and fields == ['profiles'] and set(a.get('profiles') or []) < set(b.get('profiles') or []):
                kind = 'profile_added'
        changes.append({'record_id': key[0], 'item_id': key[1], 'change': kind, 'fields': fields,
                        'before': a, 'after': b, 'reason': (b or {}).get('reason', 'absent from refreshed source; review required, no automatic removal')})
    before_people = {row['record_id'] for row in old}
    after_people = {row['record_id'] for row in new}
    # New arrivals never mask missing existing identities in the loss gate.
    check = sanity(len(before_people), len(before_people & after_people), warn, fail)
    check['after_people'] = len(after_people)
    # Change pattern for the safety hooks (lib/safety.py decides PASS/WARN/FAIL):
    # a misaligned join looks like "everyone changed", not like anyone leaving.
    touched = {row['record_id'] for row in changes if row['change'] != 'added'} & before_people
    check['changed_people'] = len(touched)
    check['changed_fraction'] = len(touched) / len(before_people) if before_people else 0
    return {'counts': dict(Counter(row['change'] for row in changes)), 'sanity': check, 'changes': changes}
