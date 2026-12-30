"""Fail a build when one Atlas record looks like two people. It flags for a split; it never merges or splits.

Identity key: a NetID or a work email, never a name. Two addresses are one person only when a
directory record pairs them; a numbered address (name2@) is its own person.
"""
from __future__ import annotations

import csv
import gzip
import json
import re
import unicodedata
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlparse

from lib.aliases import netid
from lib.identity import emails

# Pages that describe one person; lab and department pages list many people.
PERSON_PAGE = re.compile(r'/(directory/profile|profile/faculty|faculty/profile|profiles|faculty-staff)\b', re.I)
NETID_URL = re.compile(r'directory/profile(?:/index\.html)?/?\?(?:[^#]*&)?u=([A-Za-z0-9]+)', re.I)
# bounded and anchored: the plain address pattern is quadratic on the long unbroken runs in fetched pages
SHOWN = re.compile(r'(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,5}[A-Za-z]{2,24}')
DEPARTMENT = re.compile(r"\bDepartments? of ([A-Z][A-Za-z&,' -]+)|\b((?:[A-Z][a-z]+ ){1,4})Department of ([A-Z][A-Za-z&' -]+)")
FILLER = {'of', 'and', 'the', 'at', 'in', 'emory', 'department', 'school', 'medicine', 'sciences', 'science',
          'university', 'rollins', 'gangarosa', 'hubert', 'division', 'public', 'som'}
CREDENTIAL = re.compile(r'\b(MD|PhD|DO|DDS|DMD|PA-C|PsyD|EdD|DrPH|DPT|PharmD|DNP|DVM|OD)\b')
COMMON_SURNAME = 5   # records sharing a surname before paper clusters are judged
CLUSTER = 3          # papers before a group counts as a cluster


def fold(text):
    text = unicodedata.normalize('NFKD', str(text or '')).encode('ascii', 'ignore').decode().lower()
    return re.findall(r'[a-z]+', text)


def url_key(url):
    return str(url or '').strip().lower().split('#')[0].rstrip('/').replace('http://', 'https://')


class Evidence:
    """What collected pages and directory records actually say. No names are used to pair anything."""

    def __init__(self, directory=(), pages=()):
        self.directory = {}                 # NETID -> {'email', 'department'}
        self.pages = defaultdict(set)       # url key -> addresses shown
        for row in directory:
            self.add_directory(row)
        for url, addresses in dict(pages).items():
            self.pages[url_key(url)] |= emails(list(addresses))
        self._by_email = None

    def add_directory(self, row):
        user = str(row.get('userName') or row.get('netid') or '').strip().lower()
        if not user:
            return
        entry = self.directory.setdefault(user, {'email': '', 'department': ''})
        entry['email'] = entry['email'] or str(row.get('eMail') or row.get('email') or '').strip().lower()
        entry['department'] = entry['department'] or str(row.get('department') or '').strip()
        self._by_email = None

    def add_fetched(self, record):
        """One cached fetch: {url, text | body}."""
        url, text = record.get('url', ''), record.get('text') or record.get('body') or ''
        if 'api.app.emory.edu' in url:
            try:
                data = json.loads(text)
            except ValueError:
                return
            for row in data if isinstance(data, list) else [data]:
                if isinstance(row, dict):
                    self.add_directory(row)
        elif PERSON_PAGE.search(url):
            self.pages[url_key(url)] |= {a.lower() for a in SHOWN.findall(text)}

    @classmethod
    def load(cls, paths):
        """Folders of *.json.gz fetch caches, or folders/zips of *.json ones."""
        out = cls()
        for path in map(Path, paths):
            if not path.exists():
                raise ValueError(f'identity evidence not found: {path}')
            zips = [path] if path.suffix == '.zip' else sorted(path.rglob('*.zip'))
            for file in [] if path.suffix == '.zip' else sorted(path.rglob('*.json.gz')):
                with gzip.open(file, 'rt', encoding='utf-8') as handle:
                    out.add_fetched(json.load(handle))
            for file in zips:
                with zipfile.ZipFile(file) as bundle:
                    for name in bundle.namelist():
                        out.add_fetched(json.loads(bundle.read(name)))
        return out

    def key(self, address):
        address = str(address or '').strip().lower()
        if netid(address):
            return netid(address)
        if self._by_email is None:
            self._by_email = defaultdict(set)
            for user, row in self.directory.items():
                if row['email']:
                    self._by_email[row['email']].add(user)
        owners = self._by_email.get(address, set())
        return next(iter(owners)) if len(owners) == 1 else address


def record_addresses(person):
    return emails([person.get(k) for k in ('e', 'email', 'emails', 'ea', 'email_aliases')])


def numbered_sibling(a, b):
    """name@ and name2@ (dotted addresses) are different people."""
    (la, _, da), (lb, _, db) = a.partition('@'), b.partition('@')
    return da == db and '.' in la and la != lb and la.rstrip('0123456789') == lb.rstrip('0123456789')


def departments(text):
    found = []
    for m in DEPARTMENT.finditer(str(text or '')):
        phrase = m[1] or f'{m[2]} {m[3]}'
        phrase = re.split(r' at | in the | and (?:the|an?|is) |, and |, (?:an?|the) | Emory', phrase)[0]
        words = set(fold(phrase)) - FILLER
        if words:
            found.append((words, phrase.strip()))
    return found


def person_urls(person, link, phys):
    values = [person.get('u'), link.get('fu'), link.get('lu'), link.get('lab'), phys.get('pu')]
    return [u for u in values if isinstance(u, str) and u]


def check_emails(person, link, phys, evidence):
    mine = record_addresses(person)
    keys = {evidence.key(a) for a in mine}
    if len(keys) > 1:
        yield 'two_emails', 'record carries ' + ', '.join(sorted(mine))
    if any(numbered_sibling(a, b) for a in mine for b in mine):
        yield 'two_emails', 'numbered sibling addresses on one record'
    surname = fold(person.get('n'))[-1:] or ['?']
    known = {k for k in keys if k in evidence.directory and evidence.directory[k]['email']}
    proven = mine | {evidence.directory[k]['email'] for k in known}
    for url in person_urls(person, link, phys):
        found = NETID_URL.search(url)
        if found:
            other = found[1].lower()
            paired = evidence.directory.get(other, {}).get('email', '')
            # judged only when the directory can say whose NetID this is, or the record key is itself a NetID
            if keys and other not in keys and (any(netid(a) for a in mine) or paired) and paired not in mine:
                yield 'two_netids', f'profile link is NetID {other.upper()}, record is {", ".join(sorted(mine))}'
        shown = {a for a in evidence.pages.get(url_key(url), ())
                 if a.endswith('@emory.edu') and '.' in a.split('@')[0] and surname[0] in fold(a.split('@')[0])}
        if len(shown) > 2:
            continue
        for address in sorted(shown):
            if evidence.key(address) in keys or address in proven:
                continue
            if known or any(numbered_sibling(address, a) for a in mine):
                yield 'profile_email', f'{url} shows {address}, not proven to be {", ".join(sorted(mine))}'


def check_departments(person, link, phys, evidence):
    texts = [t for t in (person.get('b'), link.get('fd'), phys.get('pd')) if t]
    firsts = [(departments(t)[0], set(fold(t))) for t in texts if departments(t)]
    for i, ((words, phrase), body) in enumerate(firsts):
        for (other, other_phrase), other_body in firsts[i + 1:]:
            if words & other or words <= other_body or other <= body:
                continue
            yield 'bio_department', f'descriptions name "{phrase}" and "{other_phrase}"'
            return


def check_degrees(person, link, phys):
    """A description that introduces the person with doctorates the record does not have."""
    surname = fold(person.get('n'))[-1:]
    mine = set(CREDENTIAL.findall(str(person.get('g') or '')))
    if not surname or not mine:
        return
    for text in (person.get('b'), link.get('fd'), phys.get('pd')):
        head = re.search(r'\b%s\b\s*,?((?:\s*[A-Za-z.-]{2,6}\s*,?){1,5})' % surname[0], str(text or ''), re.I)
        theirs = set(CREDENTIAL.findall(head[1].replace('.', ''))) if head else set()
        if theirs and not theirs & mine:
            yield 'degree_conflict', f'description says {", ".join(sorted(theirs))}; record says {person.get("g")}'
            return


def surname_counts(people):
    return Counter(fold(p.get('n'))[-1] for p in people if fold(p.get('n')))


def check_clusters(index, person, people, coauthors, surnames):
    """Papers of a common surname that fall into groups sharing no coauthor and no coauthor department."""
    name = fold(person.get('n'))
    if not name or surnames[name[-1]] < COMMON_SURNAME:
        return
    papers = [(row[0], coauthors.get((index, row[0]), set())) for row in person.get('p') or [] if isinstance(row, list)]
    groups = []                                             # [departments, coauthors, papers]
    for paper, others in papers:
        if not others:
            continue
        depts = {d for o in others for d in people[o].get('d') or []} - set(person.get('d') or []) or \
                {d for o in others for d in people[o].get('d') or []}
        group = [depts, set(others), {paper}]
        for old in [g for g in groups if g[0] & group[0] or g[1] & group[1]]:
            groups.remove(old)
            for k in range(3):
                group[k] |= old[k]
        groups.append(group)
    big = [g for g in groups if len(g[2]) >= CLUSTER]
    if len(big) > 1:
        yield 'paper_clusters', f'{len(big)} unrelated paper groups ({", ".join(str(len(g[2])) for g in big)} papers)'


def check_split(person, link, past):
    why = str((person.get('ev') or {}).get('why_unclassified') or '')
    if not why.startswith('record split'):
        return
    missing = [label for label, value in (('bio', person.get('b') or link.get('fd')),
                                          ('profile link', person.get('u') or link.get('fu')),
                                          ('education', past), ('classification', False)) if not value]
    yield 'split_incomplete', 'split record still lacks ' + ', '.join(missing)


def roster_collisions(people, roster, evidence):
    """roster: [{'name', 'emails'}] identities before any merge; one record for two keys is flagged."""
    records = defaultdict(list)
    for index, person in enumerate(people):
        records[' '.join(fold(person.get('n')))].append(index)
    identities = defaultdict(list)
    for row in roster:
        keys = {evidence.key(a) for a in emails(row.get('emails'))}
        if keys:
            identities[' '.join(fold(row.get('name')))].append(keys)
    for name, sets in identities.items():
        if len(records.get(name, [])) != 1:
            continue
        joined = []
        for keys in sets:
            for old in [c for c in joined if c & keys]:
                keys = keys | old
                joined.remove(old)
            joined.append(set(keys))
        if len(joined) > 1:
            index = records[name][0]
            mine = {evidence.key(a) for a in record_addresses(people[index])}
            if any(c - mine for c in joined):
                yield index, 'roster_collapsed', 'one record for roster identities ' + \
                    ' / '.join(','.join(sorted(c)) for c in joined)


def run(blocks, evidence, roster=(), reviewed=()):
    """Return findings [{record, name, email, code, detail}]. reviewed: (record, code, evidence) rows."""
    data = blocks['atlasdata']
    people = data['pis']
    links = (blocks.get('atlaslinks') or {}).get('people') or []
    phys = (blocks.get('atlasphys') or {}).get('people') or []
    past = blocks.get('atlaspast') or {}
    coauthors = defaultdict(set)
    for a, b, papers in data.get('pubs') or []:
        for paper in papers:
            coauthors[(a, paper)].add(b)
            coauthors[(b, paper)].add(a)
    surnames = surname_counts(people)
    at = lambda rows, i: (rows[i] if i < len(rows) else None) or {}
    findings = []
    for index, person in enumerate(people):
        link, doctor = at(links, index), at(phys, index)
        for code, detail in [*check_emails(person, link, doctor, evidence),
                             *check_departments(person, link, doctor, evidence),
                             *check_degrees(person, link, doctor),
                             *check_clusters(index, person, people, coauthors, surnames),
                             *check_split(person, link, past.get(str(index)))]:
            findings.append((index, code, detail))
    findings.extend(roster_collisions(people, roster, evidence))
    cleared = {(str(r[0]), r[1]) for r in reviewed if len(r) > 2 and str(r[2]).strip()}
    out, seen = [], set()
    for index, code, detail in sorted(findings):
        if (str(index), code) in cleared or (index, code, detail) in seen:
            continue
        seen.add((index, code, detail))
        out.append({'record': index, 'name': people[index].get('n'), 'email': people[index].get('e', ''),
                    'code': code, 'detail': detail})
    return out


def write_findings(path, findings):
    with open(path, 'w', newline='', encoding='utf-8') as handle:
        writer = csv.DictWriter(handle, ['record', 'name', 'email', 'code', 'detail'])
        writer.writeheader()
        writer.writerows(findings)
