"""Evidence-backed email equivalences. Names never establish an equivalence."""
from __future__ import annotations

from collections import defaultdict

from lib.identity import EMAIL, emails


def netid(address):
    """Same definition as source_jobs.links: Emory email local part, without a dot."""
    address = str(address or '').strip().casefold()
    local, separator, domain = address.partition('@')
    return local if separator and domain == 'emory.edu' and local and '.' not in local and EMAIL.fullmatch(address) else None


class AliasTable:
    def __init__(self, rows=()):
        self.evidence = []
        claims = defaultdict(set)
        for raw in rows:
            row = dict(raw)
            addresses = emails(row.get('alias'))
            target = str(row.get('netid', '')).strip().casefold()
            target = netid(target) if '@' in target else netid(target + '@emory.edu')
            if len(addresses) != 1 or not target or not row.get('source') or not row.get('evidence'):
                raise ValueError('Alias evidence needs one alias, NetID, source and evidence')
            alias = next(iter(addresses))
            if netid(alias) and netid(alias) != target:
                raise ValueError('Two distinct NetIDs must never become aliases')
            row.update(alias=alias, netid=target)
            self.evidence.append(row)
            claims[alias].add(target)
        self.mapping = {alias: next(iter(keys)) for alias, keys in claims.items() if len(keys) == 1}
        self.conflicts = [{'alias': alias, 'netids': sorted(keys), 'reason': 'conflicting alias evidence; review'}
                          for alias, keys in sorted(claims.items()) if len(keys) > 1]

    @classmethod
    def from_roster(cls, roster, evidence=()):
        rows = list(evidence)
        for person in roster:
            primary = emails([person.get('e'), person.get('email')])
            keys = {netid(address) for address in primary if netid(address)}
            if len(keys) != 1:
                continue
            for alias in sorted(emails(person.get('email_aliases'))):
                rows.append({'alias': alias, 'netid': next(iter(keys)), 'source': 'roster',
                             'evidence': f'Atlas record {person["record_id"]}: NetID email plus email_aliases'})
        return cls(rows)

    def key(self, address):
        address = str(address or '').strip().casefold()
        return netid(address) or self.mapping.get(address, address)

    def rows(self):
        conflicts = {row['alias'] for row in self.conflicts}
        return [dict(row, status='conflict' if row['alias'] in conflicts else 'mapped') for row in self.evidence]


def record_evidence(record, source, proven_orcids=None):
    """Extract paired addresses from directory/API, NetID profile, or proven author entries.

    Callers supply actual source records, never a name-derived candidate. PubMed
    ORCID owners must come from email-proven entries (namesakes.learn_orcids).
    """
    from lib.link_guard import som_netids

    addresses = emails([record.get('email'), record.get('emails'), record.get('eMail'),
                        record.get('alias'), record.get('affiliation'), record.get('a')])
    keys = {netid(address) for address in addresses if netid(address)}
    url = record.get('url', '')
    if source == 'profile':
        keys.update(som_netids(url))
    elif source == 'pubmed':
        from lib.namesakes import orcid
        keys = set()
        for identifier in record.get('o', []):
            owners = (proven_orcids or {}).get(orcid(identifier), set())
            if len(owners) == 1:
                keys.update(owner for owner in owners if netid(owner + '@emory.edu') == owner)
    elif source not in ('som_api', 'directory'):
        raise ValueError(f'Unsupported alias evidence source: {source}')
    if len(keys) != 1:
        return []
    key = next(iter(keys))
    return [{'alias': address, 'netid': key, 'source': source, 'evidence': record}
            for address in sorted(addresses) if not netid(address)]
