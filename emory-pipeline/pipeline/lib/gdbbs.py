"""GDBBS PhD program memberships (which programs; full/affiliate/adjunct/emeritus).

The faculty JSON feed behind the program directories carries them in
``programInfo``, so no HTML directory is scraped. The feed parsing follows
A teammate's ``pipeline/sources/mentoring.py`` (GDBBS part): the membership labels
and the rule that an entry with ``dateEnd`` has ended are his.

Joins use an email address that names exactly one Atlas record. A name never
joins: it only proposes candidates for review. Memberships already on the page
are never removed; ones the feed no longer lists are kept and reported.
"""
from __future__ import annotations

import json

from lib.etd import PublicCache
from lib.identity import emails, name_key

USER_AGENT = 'EmoryLabAtlas-refresh/1.0'  # deliberately carries no contact address
MEMBERSHIP = {'Full Member': 'full', 'Affiliate Member': 'affiliate',
              'Adjunct Member': 'adjunct', 'Emeritus Member': 'emeritus'}
# Used only when one person holds two feed entries naming the same program.
RANK = ('full', 'affiliate', 'adjunct', 'emeritus')


def parse_faculty(faculty):
    """Feed records -> [{source_id, name, emails, programs: {code: membership}}]."""
    if not isinstance(faculty, list) or not faculty:
        raise ValueError('GDBBS faculty feed is not a non-empty list')
    entries = []
    seen = set()
    for member in faculty:
        source_id = str(member['id'])
        if source_id.casefold() in seen:
            raise ValueError(f'Duplicate GDBBS faculty ID: {source_id}')
        seen.add(source_id.casefold())
        programs = {}
        for item in member.get('programInfo') or []:
            code = str(item.get('programInitials') or '').strip()
            if not code or item.get('dateEnd'):
                continue
            label = str(item.get('membership') or '').strip()
            programs[code] = MEMBERSHIP.get(label, label)  # an unknown label stays visible as written
        addresses = emails([contact.get('value') for contact in member.get('contactInfo') or []
                            if contact.get('method') == 'Email'])
        entries.append({'source_id': source_id, 'name': member.get('nameFull') or '',
                        'emails': addresses, 'programs': programs})
    return entries


def fetch_faculty(url, cache_dir, interval=1.0, offline=False):
    """One polite, cached request for the faculty feed (PublicCache enforces >= 1 s)."""
    client = PublicCache(cache_dir, USER_AGENT, interval, offline)
    return parse_faculty(json.loads(client.get(url)))


def address_index(roster):
    """address -> record_ids from the roster's own addresses."""
    index = {}
    for person in roster:
        for address in emails([person.get(field) for field in ('e', 'email', 'emails', 'ea', 'email_aliases')]):
            index.setdefault(address, set()).add(str(person['record_id']))
    return index


def combine(into, programs):
    """Add one entry's programs; the stronger membership wins a clash."""
    for code, membership in programs.items():
        held = into.get(code)
        if held is None or (membership in RANK and (held not in RANK or RANK.index(membership) < RANK.index(held))):
            into[code] = membership


def join(entries, address_ids, roster=()):
    """(joined {record_id: {code: membership}}, review rows).

    address_ids maps address -> record_ids; pass verified addresses in it too.
    roster is read only to suggest name candidates on review rows.
    """
    names = {}
    for person in roster:
        for display in (person.get('n'), person.get('name'), *person.get('name_aliases', [])):
            key = name_key(display)
            if key:
                names.setdefault(key, set()).add(str(person['record_id']))
    joined = {}
    review = []
    for entry in entries:
        if not entry['programs']:
            continue
        hits = set().union(*(address_ids.get(address, set()) for address in entry['emails']))
        if len(hits) == 1:
            combine(joined.setdefault(next(iter(hits)), {}), entry['programs'])
            continue
        candidates = hits or names.get(name_key(entry['name']), set())
        if hits:
            reason = 'email names more than one Atlas record'
        elif candidates:
            reason = 'name-only candidate; not joined'
        else:
            reason = 'no Atlas record with this email or name'
        review.append({'source_id': entry['source_id'], 'name': entry['name'],
                       'email': ';'.join(sorted(entry['emails'])), 'programs': entry['programs'],
                       'candidates': sorted(candidates), 'reason': reason})
    return joined, review


def page_memberships(block, address_ids):
    """{record_id: {code: membership}} already on the page (atlasdata.gdbbs), joined by email only.

    The block is keyed by name; an entry without an address naming exactly one
    record is left out here and stays untouched on the page.
    """
    result = {}
    for person in ((block or {}).get('people') or {}).values():
        hits = set().union(*(address_ids.get(address, set()) for address in emails(person.get('em'))))
        if len(hits) != 1:
            continue
        held = person.get('m') or {}
        combine(result.setdefault(next(iter(hits)), {}), {code: held.get(code, '') for code in person.get('p') or []})
    return result


def merge(existing, fresh):
    """(memberships, codes only on the page). Nothing in existing is ever dropped."""
    merged = dict(existing)
    for code, membership in fresh.items():
        merged[code] = membership or merged.get(code, '')
    return dict(sorted(merged.items())), sorted(set(existing) - set(fresh))


def apply(rows, faculty, address_ids, block=None, roster=()):
    """Set row['gdbbs_programs'] on directory rows from raw feed records; return review rows."""
    entries = parse_faculty(faculty)
    joined, review = join(entries, address_ids, roster)
    existing = page_memberships(block, address_ids)
    proposed = {entry['source_id']: entry['programs'] for entry in entries}
    for row in rows:
        record_id = str(row.get('record_id') or '')
        if record_id:
            merged, unlisted = merge(existing.get(record_id, {}), joined.get(record_id, {}))
            if merged:
                row['gdbbs_programs'] = merged
            if unlisted:
                review.append({'record_id': record_id, 'programs': unlisted,
                               'reason': 'on page but not in the feed; kept, not removed'})
        elif row.get('new_person') and proposed.get(row.get('source_id')):
            row['gdbbs_programs'] = dict(sorted(proposed[row['source_id']].items()))
    return review
