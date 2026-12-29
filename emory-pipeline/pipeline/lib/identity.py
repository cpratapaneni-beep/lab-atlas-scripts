"""Email/immutable-ID joins; names only generate review candidates."""
from __future__ import annotations

import re
import unicodedata
from collections import defaultdict

EMAIL = re.compile(r'[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}', re.I)


def emails(value):
    if isinstance(value, list):
        return set().union(*(emails(item) for item in value)) if value else set()
    return {item.lower() for item in EMAIL.findall(str(value or ''))}


SUFFIXES = {'jr', 'sr', 'ii', 'iii', 'iv', 'md', 'phd', 'mph', 'ms', 'msc', 'mba', 'rn', 'dr', 'prof', 'professor'}
# User rule 2026-10-15: name matching is allowed for these sources only (their records carry no emails).
NAME_MATCH_SOURCES = {'mentors'}


def strip_glued_degrees(value):
    return re.sub(r'(?<=[a-z])(?:btech|mtech|ph\.?d\.?|m\.?d\.?)(?=\s*(?:,|$))',
                  '', str(value or ''), flags=re.I)


def name_key(name):
    """First + last name, casefolded, accents/punctuation/initials/suffixes removed ('Jane A. Smith, PhD' -> ('jane','smith'))."""
    text = unicodedata.normalize('NFKD', strip_glued_degrees(name)).encode('ascii', 'ignore').decode().casefold()
    if ',' in text:
        head, tail = text.split(',', 1)
        # "Jane Smith, PhD" -> drop the tail; "Smith, Jane" -> "Jane Smith"
        text = head if len(head.split()) >= 2 else f'{tail} {head}'
    tokens = [t for t in re.split(r"[^a-z]+", text.replace("'", '')) if len(t) > 1 and t not in SUFFIXES]  # allow-pattern: raw-replace name punctuation normalization, not a page patch
    return (tokens[0], tokens[-1]) if len(tokens) >= 2 else None


class IdentityIndex:
    def __init__(self, roster, id_map=(), aliases=None):
        from lib.aliases import AliasTable
        self.aliases = aliases if aliases is not None else AliasTable.from_roster(roster)
        self.people = {person['record_id']: person for person in roster}
        self.email_ids = defaultdict(set)
        self.external_ids = {}
        self.name_ids = defaultdict(set)
        self.key_ids = defaultdict(set)
        self.namesake_ids = set()
        for person in roster:
            for display in [person.get('n'), person.get('name'), *person.get('name_aliases', [])]:
                key = name_key(display)
                if key:
                    self.name_ids[key].add(person['record_id'])
        for person in roster:
            for address in emails([person.get('e'), person.get('email'), person.get('emails'), person.get('ea'), person.get('email_aliases')]):
                self.email_ids[address].add(person['record_id'])
                self.key_ids[self.aliases.key(address)].add(person['record_id'])
        for alias, key in self.aliases.mapping.items():
            self.email_ids[alias].update(self.key_ids.get(key, ()))
        for row in id_map:
            if not row.get('source_id') or str(row.get('record_id')) not in self.people:
                raise ValueError('Identity crosswalk needs source_id and a current Atlas record_id')
            key = (row['source'], str(row['source_id']))
            if key in self.external_ids and self.external_ids[key] != str(row['record_id']):
                raise ValueError(f'Conflicting immutable ID crosswalk: {key}')
            self.external_ids[key] = str(row['record_id'])
        self.add_alias_evidence([])

    def key(self, record_id):
        from lib.aliases import netid
        person = self.people[str(record_id)]
        addresses = emails([person.get('e'), person.get('email')])
        netids = {netid(address) for address in addresses if netid(address)}
        keys = netids or {self.aliases.key(address) for address in addresses}
        if len(keys) > 1:
            raise ValueError(f'Multiple identity keys on record {record_id}: {sorted(keys)}')
        return next(iter(keys)) if keys else 'record:' + str(record_id)

    def add_alias_evidence(self, rows):
        from lib.aliases import AliasTable, netid
        self.aliases = AliasTable([*self.aliases.evidence, *rows])
        self.key_ids.clear()
        self.email_ids.clear()
        conflicted = {row['alias'] for row in self.aliases.conflicts}
        for rid, person in self.people.items():
            has_netid = any(netid(address) for address in emails([person.get('e'), person.get('email')]))
            for address in emails([person.get('e'), person.get('email'), person.get('emails'), person.get('ea'), person.get('email_aliases')]):
                if address in conflicted and has_netid:
                    continue  # contrary evidence also revokes roster alias membership
                self.email_ids[address].add(rid)
                self.key_ids[self.aliases.key(address)].add(rid)
        # If an alias-keyed roster row and its NetID owner coexist, incoming
        # alias evidence resolves to the NetID record; no page records are merged.
        for key, ids in self.key_ids.items():
            primary = {rid for rid in ids if any(netid(address) == key for address in emails(self.people[rid].get('email')))}
            if primary:
                self.key_ids[key] = primary
        for alias, key in self.aliases.mapping.items():
            self.email_ids[alias] = set(self.key_ids.get(key, ()))

    def join(self, row, source):
        # A JSON null is "no claim", not the record id 'None'.
        record_id = str(row.get('record_id') or '')
        address_ids = set()
        for address in emails([row.get('email'), row.get('emails')]):
            address_ids.update(self.key_ids.get(self.aliases.key(address), ()))
        mapped = self.external_ids.get((source, str(row.get('source_id') or '')))
        claims = set(address_ids)
        if record_id:
            claims.add(record_id)
        if mapped:
            claims.add(mapped)
        if len(claims) > 1 and (record_id or mapped):
            return None, 'identity claims disagree'
        id_hit = record_id if record_id in self.people else mapped
        if id_hit:
            return self.people[id_hit], 'immutable_id'
        if len(address_ids) == 1:
            return self.people[next(iter(address_ids))], 'email'
        if address_ids:
            return None, 'ambiguous email'
        if source in NAME_MATCH_SOURCES and row.get('name') and not emails([row.get('email'), row.get('emails')]):
            hits = self.name_ids.get(name_key(row['name']), set())
            if hits & self.namesake_ids:
                return None, 'ambiguous namesake; email/NetID evidence required'
            if len(hits) == 1:
                return self.people[next(iter(hits))], 'unique_full_name'
            return None, 'ambiguous name; review' if hits else 'no Atlas person with this name; review'
        # A genuinely new directory identity can enter a proposed roster through
        # an email, but can never replace an existing person through its name.
        return None, 'unknown identity; name-only candidate' if row.get('name') else 'missing or unknown identity'


def normalize_rows(ctx, source, rows):
    from lib.aliases import record_evidence
    from lib.master_diff import assign_item_ids
    from lib import namesakes
    alias_rows = []
    for raw in rows:
        evidence = raw.get('evidence', {})
        if isinstance(evidence, dict) and isinstance(evidence.get('som_api'), dict):
            alias_rows.extend(record_evidence(evidence['som_api'], 'som_api'))
    if alias_rows:
        ctx.identity.add_alias_evidence(alias_rows)
        if hasattr(ctx, 'namesakes'):
            cached = ctx.namesake_evidence
            del ctx.namesakes
            namesakes.setup(ctx, cached)
            ctx.__dict__.pop('namesake_audit_rows', None)
    normalized = []
    quarantine = []
    for raw in rows:
        row = dict(raw)
        person, method = ctx.identity.join(row, source)
        if person is None:
            if source == 'directories' and row.get('new_person') is True and emails(row.get('email')):
                if row.get('record_id'):
                    quarantine.append({**row, 'reason': 'unknown Atlas ID on proposed new person'})
                    continue
                row['record_id'] = 'new-email:' + sorted(emails(row['email']))[0]
                method = 'new_email_candidate'
            else:
                quarantine.append({**row, 'reason': method})
                continue
        else:
            # Keep original source claims: normalized email identifies the destination,
            # not the author, PI, profile, or advisor that supplied the content.
            row['source_identity'] = {key: row[key] for key in ('email', 'emails', 'netid') if key in row}
            row['record_id'] = person['record_id']
            row['email'] = person.get('email', '')
        row['join_method'] = method
        row.setdefault('source', source)
        if not row.get('reason'):
            raise ValueError(f'{source}: record needs a source reason: {row["record_id"]}')
        normalized.append(row)
    # Occurrence numbers count per person, so they are assigned only now that
    # every kept row has its person. Collector-supplied ids are left as they are,
    # so a repeated supplied id is still caught below.
    assign_item_ids(source, normalized)
    seen = set()
    for row in normalized:
        key = (row['record_id'], str(row.get('item_id', '')))
        if key in seen:
            raise ValueError(f'{source}: duplicate normalized key {key}; reconcile upstream explicitly')
        seen.add(key)
    ctx.quarantine[source] = quarantine
    return normalized
