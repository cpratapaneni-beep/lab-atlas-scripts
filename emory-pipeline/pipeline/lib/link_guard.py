"""Personal URL ownership checks and evidence-dependent rollback."""
from __future__ import annotations

import re
from collections import defaultdict
from copy import deepcopy
from urllib.parse import parse_qs, urlsplit

PERSONAL_FIELDS = {'links': ('faculty_url', 'physician_url'), 'directories': ('url',)}
# Restore every field potentially derived from a rejected lookup, conservatively.
DEPENDENCIES = {
    'bio': ('description', 'email_equivalence', 'evidence', 'title', 'department', 'emeritus', 'directory_state'),
    'description': ('bio', 'email_equivalence', 'evidence', 'title', 'department', 'emeritus', 'directory_state'),
    'profiles': ('bio', 'description', 'email_equivalence', 'evidence'),
    'faculty_url': ('bio', 'description', 'email_equivalence', 'evidence', 'title', 'department'),
    'physician_url': ('bio', 'description', 'email_equivalence', 'evidence', 'title', 'department'),
    'lab_url': ('bio', 'description', 'email_equivalence', 'evidence'),
    'url': ('bio', 'description', 'email_equivalence', 'evidence', 'title', 'department',
            'emeritus', 'directory_state'),
}


def som_netids(url):
    try:
        parsed = urlsplit(str(url or ''))
        if (parsed.hostname or '').casefold() != 'med.emory.edu' or parsed.path.casefold() != '/directory/profile/':
            return set()
        return {value.casefold() for key, values in parse_qs(parsed.query).items()
                if key.casefold() == 'u' for value in values if re.fullmatch(r'[A-Za-z0-9]+', value)}
    except ValueError:
        return set()


def netid_owners(identity, url):
    return {owner for netid in som_netids(url) for owner in identity.email_ids.get(netid + '@emory.edu', ())}


def url_owner_conflict(identity, record_id, url):
    owners = netid_owners(identity, url)
    return owners if len(owners) > 1 or owners and owners != {str(record_id)} else set()


def baseline_misattribution(identity, rows, field):
    checked, bad = 0, []
    for row in rows:
        url = row.get(field)
        if som_netids(url):
            checked += 1
            others = url_owner_conflict(identity, row['record_id'], url)
            if others:
                bad.append({'record_id': row['record_id'], 'url': url, 'owner': sorted(others)})
    return (len(bad) / checked if checked else 0.0), bad


def _normal(url):
    return str(url or '').strip().rstrip('/').replace('http://', 'https://').casefold()


def hold_back(ctx, row, source, field, reason, reason_code=''):
    old = next((item for item in ctx.baseline[source] if item['record_id'] == row['record_id']), {})
    affected = (field, *DEPENDENCIES[field])
    ctx.quarantine.setdefault(source, []).append({
        'source': source, 'record_id': row['record_id'], 'field': field,
        'proposed': row.get(field, ''), 'kept': old.get(field, ''), 'reason': reason, 'reason_code': reason_code,
        'rejected_fields': {key: deepcopy(row[key]) for key in affected if key in row},
    })
    row[field] = old.get(field, '')
    for key in DEPENDENCIES[field]:
        if key in old:
            row[key] = deepcopy(old[key])
        else:
            row.pop(key, None)


def guard_links(ctx, rows, source='links'):
    fields = PERSONAL_FIELDS[source]
    baseline = {row['record_id']: row for row in ctx.baseline[source]}
    counts = defaultdict(int)
    # Snapshot ownership before rollback. Include baseline holders absent from proposals.
    holders = defaultdict(set)
    for kind, personal in PERSONAL_FIELDS.items():
        for row in ctx.baseline.get(kind, []):
            for field in personal:
                if row.get(field):
                    holders[_normal(row[field])].add(str(row['record_id']))
    for row in rows:
        for field in fields:
            if row.get(field):
                holders[_normal(row[field])].add(str(row['record_id']))
    for row in rows:
        for field in fields:
            url = row.get(field)
            owners = netid_owners(ctx.identity, url)
            reason = ''
            if len(owners) > 1:
                reason = 'ambiguous NetID ownership'
            elif owners and owners != {str(row['record_id'])}:
                reason = f'wrong-person link: NetID belongs to Atlas {",".join(sorted(owners))}'
            elif url and _normal(url) != _normal(baseline.get(row['record_id'], {}).get(field)):
                if holders[_normal(url)] - {str(row['record_id'])}:
                    reason = 'duplicate link: URL owned by another person across personal fields'
            if reason:
                hold_back(ctx, row, source, field, reason)
                counts[reason.split(':')[0]] += 1
    return rows, ('link guard: ' + ', '.join(f'{key} {value}' for key, value in sorted(counts.items()))
                  if counts else 'link guard: no wrong-person or duplicate links')
