"""Names identify ambiguity; only source-bound identity evidence releases content."""
from __future__ import annotations

import json
import hashlib
import os
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from itertools import combinations, islice
from pathlib import Path

from lib.aliases import record_evidence
from lib.identity import SUFFIXES, emails, name_key, strip_glued_degrees
from lib.link_guard import hold_back, som_netids
from lib.master_io import BASE, read_rows, write_rows, writable
from lib.people_review import candidate_names


def tokens(value):
    folded = ''.join(char for char in unicodedata.normalize('NFKD', strip_glued_degrees(value))
                     if not unicodedata.combining(char)).casefold()
    folded = re.sub(r'(?<=[a-z])(?:ph\.?d\.?|m\.?d\.?)(?=\s*(?:,|$))', '', folded)
    folded = re.sub(r'\b(ph|m)\.\s*d\.?(?=\s|,|$)', lambda match: match.group(1) + 'd', folded)
    if ',' in folded:
        head, tail = folded.split(',', 1)
        folded = head if len(head.split()) >= 2 else f'{tail} {head}'
    # Retain initials; apostrophes fold inside words, hyphens preserve surname parts.
    return [word for word in re.findall(r'[^\W\d_]+', folded.replace("'", '').replace('’', ''))
            if word not in SUFFIXES | {'facs', 'dds'}]


def compatible(left, right, nicknames):
    a, b = tokens(left), tokens(right)
    if len(a) < 2 or len(b) < 2:
        return False
    if not compatible_surname(a, b):
        return False
    first_a, first_b = nicknames.get(a[0], a[0]), nicknames.get(b[0], b[0])
    # First segments are retained by tokens(), including compound given names.
    # Widening only registers ambiguity; it never establishes identity evidence.
    equal_first = first_a == first_b and candidate_names(f'{a[0]} {a[-1]}', f'{b[0]} {a[-1]}', nicknames)
    return equal_first or first_a.startswith(first_b) or first_b.startswith(first_a)


def compatible_surname(a, b):
    return len(a) >= 2 and len(b) >= 2 and (
        a[-1] == b[-1] or a[-1] in b[1:] or b[-1] in a[1:]
        or ''.join(a[1:]) == ''.join(b[1:]))


def displays(person):
    return [name for name in [person.get('n'), person.get('name'), *person.get('name_aliases', [])] if name]


class Namesakes:
    def __init__(self, identity, nicknames=None, seeds=()):
        self.identity = identity
        self.nicknames = nicknames or {}
        self.pairs = {}
        self.twins = defaultdict(set)
        self.merge_candidates = []
        # Bucket by every surname component, including joined compounds. Pair
        # classification still uses the full compatibility rule, never the bucket.
        buckets = defaultdict(set)
        for rid, person in identity.people.items():
            for name in displays(person):
                parts = tokens(name)
                for part in [*parts[1:], ''.join(parts[1:])]:
                    if part:
                        buckets[part].add(rid)
        candidates = set()
        for ids in buckets.values():
            candidates.update(combinations(sorted(ids), 2))
        for a, b in sorted(candidates):
            if identity.key(a) == identity.key(b):
                continue
            if any(compatible(x, y, self.nicknames) for x in displays(identity.people[a])
                   for y in displays(identity.people[b])):
                self.add(a, b, 'auto: compatible names after alias resolution', 'different')
                ka, kb = identity.key(a), identity.key(b)
                if ('@' in ka) != ('@' in kb) and not ka.startswith('record:') and not kb.startswith('record:'):
                    self.merge_candidates.append({**self.pairs[tuple(sorted((a, b)))],
                                                  'evidence_available': 'compatible names; no alias equivalence proof',
                                                  'your_decision': ''})
        slots = {str(p.get('slot', rid)): rid for rid, p in identity.people.items()}
        for row in seeds:
            if row.get('status') not in ('different', 'undecided', 'same_person_merged'):
                raise ValueError(f'Unknown namesake seed status: {row.get("status")}')
            a, b = slots.get(str(row['slot_a'])), slots.get(str(row['slot_b']))
            if a is None or b is None:
                if row['status'] == 'same_person_merged':
                    continue
                raise ValueError(f'Namesake seed references absent active slot: {row}')
            pair = tuple(sorted((a, b)))
            if row['status'] == 'same_person_merged':
                self.pairs.pop(pair, None)
                self.merge_candidates = [item for item in self.merge_candidates
                                         if tuple(sorted((item['record_id_a'], item['record_id_b']))) != pair]
            elif identity.key(a) != identity.key(b):
                self.add(a, b, 'seed: ' + row.get('evidence', ''), row['status'])
        for a, b in self.pairs:
            self.twins[a].add(b)
            self.twins[b].add(a)
        identity.namesake_ids = set(self.twins)
        identity.namesakes = self

    def add(self, a, b, evidence, status):
        a, b = sorted((a, b))
        pa, pb = self.identity.people[a], self.identity.people[b]
        self.pairs[(a, b)] = {'record_id_a': a, 'slot_a': pa.get('slot', a), 'name_a': pa.get('n', ''),
                              'email_a': pa.get('email', ''), 'record_id_b': b, 'slot_b': pb.get('slot', b),
                              'name_b': pb.get('n', ''), 'email_b': pb.get('email', ''),
                              'status': status, 'evidence': evidence}


def fits_someone_else(person, author, nicknames, identity):
    """Is there another Atlas identity this entry could just as well be?

    Either their full given name and surname are on it, or their address is and their name fits.
    """
    mine = identity.key(person['record_id'])
    given, surname = mismatch_author_parts(author)
    others = set(identity.name_ids.get(name_key(' '.join([*given[:1], *surname[-1:]])), ()))
    others.update(rid for address in author_addresses(author) for rid in identity.email_ids.get(address, ())
                  if any(mismatch_name_matches(name, author, nicknames) for name in displays(identity.people[rid])))
    return any(identity.key(rid) != mine for rid in others)


def email_named(person, author, own, nicknames, identity=None):
    """Their own address on this entry, same surname and same first initial (Rick/Richmond, Natalia/N J).

    The address is the identity proof; the name only has to be consistent with it.
    """
    if not author_addresses(author) & own:
        return False
    if identity is not None and fits_someone_else(person, author, nicknames, identity):
        return False
    given, surname = mismatch_author_parts(author)
    for name in displays(person):
        person_given, person_surname = mismatch_display_parts(name)
        if (given and person_given
                and compatible_surname([*person_given, *person_surname], [*given, *surname])
                and nicknames.get(person_given[0], person_given[0])[0] == nicknames.get(given[0], given[0])[0]):
            return True
    return False


def name_variants(person, articles, own, nicknames, identity=None):
    """Full-given-name spellings this person publishes under, learned only from email-named entries."""
    variants = set()
    for authors in articles:
        for author in authors:
            given = mismatch_author_parts(author)[0]
            if given and len(given[0]) > 1 and email_named(person, author, own, nicknames, identity):
                variants.add(f'{author.get("f", "")} {author.get("l", "")}'.strip())
    return sorted(variants)


def orcid(value):
    digits = re.sub(r'[^0-9X]', '', str(value).upper())[-16:]
    return digits if len(digits) == 16 else ''


def matching_authors(person, authors, nicknames):
    matched = []
    for author in authors:
        given = tokens(author.get('f'))
        if not given:
            continue
        for name in displays(person):
            parts = tokens(name)
            if (parts and nicknames.get(parts[0], parts[0]) == nicknames.get(given[0], given[0])
                    and compatible(name, f'{author.get("f", "")} {author.get("l", "")}', nicknames)):
                matched.append(author)
                break
    return matched


def author_addresses(author):
    return emails([author.get('a'), author.get('email'), author.get('emails')])


def learn_orcids(identity, articles, nicknames=None):
    """Port tier.py proof rule: only email-proven matching author entries teach ORCID.

    Owners use resolved identity keys. A proof shared by distinct people is unusable.
    """
    owners = defaultdict(set)
    for authors in articles.values():
        for author in authors:
            hits = {rid for address in author_addresses(author) for rid in identity.email_ids.get(address, ())}
            for rid in hits:
                person = identity.people[rid]
                if not (matching_authors(person, [author], nicknames or {})
                        or email_named(person, author, author_addresses(author), nicknames or {}, identity)):
                    continue
                for value in author.get('o', []):
                    identifier = orcid(value)
                    if identifier:
                        owners[identifier].add(identity.key(rid))
    return dict(owners)


class AuthorList(list):
    """List-compatible author evidence with conservative completeness metadata."""

    def __init__(self, entries=(), *, incomplete=False):
        super().__init__(entries)
        self.incomplete = incomplete

    def merge(self, entries):
        self.incomplete = self.incomplete or getattr(entries, 'incomplete', False)
        for entry in entries:
            if entry not in self:
                self.append(entry)


def xml_articles(body):
    root = ET.fromstring(body)
    result = {}
    for article in root.findall('.//PubmedArticle'):
        pmid = article.findtext('./MedlineCitation/PMID')
        if not pmid:
            continue
        author_list = article.find('./MedlineCitation/Article/AuthorList')
        incomplete = (author_list is not None and author_list.get('CompleteYN') == 'N'
                      or article.find('.//CollectiveName') is not None)
        entries = AuthorList(incomplete=incomplete)
        for author in [*article.findall('./MedlineCitation/Article/AuthorList/Author'),
                       *article.findall('./MedlineCitation/InvestigatorList/Investigator')]:
            entry = {'l': author.findtext('LastName', ''), 'f': author.findtext('ForeName', '') or author.findtext('Initials', ''),
                         'a': [''.join(aff.itertext()) for aff in author.findall('./AffiliationInfo/Affiliation')],
                         'o': [node.text or '' for node in author.findall('Identifier') if node.get('Source', '').casefold() == 'orcid']}
            if author.tag == 'Investigator':
                entry['inv'] = True
            entries.append(entry)
        result[pmid] = entries
    return result


def cached_files(roots, diagnostics):
    seen = set()
    for root in map(Path, roots):
        root = root.resolve()
        if not root.exists():
            diagnostics.append(f'Cache absent: {root}')
            continue
        for directory, folders, files in os.walk(root):
            folders[:] = sorted(folder for folder in folders if folder not in ('pubmed_meta', 'crossref', 'orcid'))
            for name in sorted(files):
                path = Path(directory) / name
                if path.suffix in ('.xml', '.json') and path not in seen:
                    seen.add(path)
                    yield path


def read_cached(path):
    try:
        return path, path.read_text(encoding='utf-8-sig'), None
    except OSError as exc:
        return path, '', f'Unreadable cache {path}: {type(exc).__name__}: {exc}'


def cache_payloads(roots, diagnostics):
    # Bounded read-ahead hides local disk latency without retaining whole caches.
    # Parsing and evidence reconciliation stay ordered on the calling thread.
    paths = iter(cached_files(roots, diagnostics))
    with ThreadPoolExecutor(max_workers=8) as pool:
        while batch := list(islice(paths, 128)):
            yield from pool.map(read_cached, batch)


class OfflineEvidence:
    """Read existing public receipts only; never create a cache or an HTTP client."""
    def __init__(self, roots=(), progress=None):
        self.articles = {}
        self.receipts = []
        self.grants = defaultdict(list)
        self.diagnostics = []
        bodies = set()
        count = 0
        for path, raw, error in cache_payloads(roots, self.diagnostics):
            if error:
                self.diagnostics.append(error)
                continue
            count += 1
            if progress and count % 5000 == 0:
                progress(f'Namesake cache: {count} files read; {len(self.articles)} PubMed records')
            try:
                payload = json.loads(raw) if path.suffix == '.json' else None
                if isinstance(payload, dict) and payload.get('ok') is False:
                    continue
                body = payload.get('body', '') if isinstance(payload, dict) else raw if payload is None else ''
                if not isinstance(body, str):
                    raise ValueError('Cache receipt body must be text')
                if '<PubmedArticleSet' in body or '<PubmedArticle>' in body:
                    checksum = hashlib.sha256(body.encode()).digest()
                    if checksum in bodies:
                        continue
                    bodies.add(checksum)
                    for pmid, authors in xml_articles(body).items():
                        self.articles.setdefault(pmid, AuthorList()).merge(authors)
                if isinstance(payload, dict):
                    url = payload.get('url', '')
                    if url.startswith('https://api.app.emory.edu/api/user/') or som_netids(url):
                        self.receipts.append(payload)
                    if 'principal_investigators' in raw:
                        grant_payload = json.loads(body) if body else payload
                        grant_rows = grant_payload.get('results', [grant_payload]) if isinstance(grant_payload, dict) else grant_payload
                        for grant in grant_rows:
                            application = str(grant.get('appl_id', ''))
                            if application and grant.get('principal_investigators'):
                                self.grants[application].extend(grant['principal_investigators'])
            except (ValueError, ET.ParseError, OSError) as exc:
                self.diagnostics.append(f'Unreadable cache {path}: {type(exc).__name__}: {exc}')

    def load_authors(self, path):
        """Load an explicitly configured tier.py authors.jsonl; fail on bad input.

        Preserve all author entries across receipts so conflicting proofs remain
        visible and cannot be resolved by file order.
        """
        with Path(path).open(encoding='utf-8-sig') as handle:
            for number, line in enumerate(handle, 1):
                try:
                    row = json.loads(line)
                    if not isinstance(row, dict) or not any(
                            isinstance(row.get(key), (str, int)) and str(row[key]).strip()
                            for key in ('pmid', 'doi')):
                        raise ValueError('expected pmid or doi and au')
                    for key in ('pmid', 'doi'):
                        identifier = row.get(key)
                        if identifier is None or identifier == '':
                            continue
                        if isinstance(identifier, bool) or not isinstance(identifier, (str, int)):
                            raise ValueError(f'{key} must be a nonempty identifier')
                        if isinstance(identifier, int) and (key == 'doi' or identifier <= 0):
                            raise ValueError(f'{key} must be a nonempty identifier')
                        if not str(identifier).strip():
                            raise ValueError(f'{key} must be a nonempty identifier')
                        if key == 'doi' and not re.match(r'^10\.\d+/', normalize_doi(identifier)):
                            raise ValueError('doi must contain a DOI identifier')
                    authors = row.get('au')
                    if not isinstance(authors, list):
                        raise ValueError('au must be a list')
                    if 'incomplete' in row and not isinstance(row['incomplete'], bool):
                        raise ValueError('incomplete must be a boolean')
                    for author in authors:
                        if not isinstance(author, dict) or not all(isinstance(author.get(key), str) for key in ('l', 'f')):
                            raise ValueError('author l and f must be strings')
                        if not all(isinstance(author.get(key), list) and all(isinstance(value, str) for value in author[key]) for key in ('a', 'o')):
                            raise ValueError('author a and o must be lists of strings')
                    for key in ('pmid', 'doi'):
                        if row.get(key):
                            identifier = str(row[key]) if key == 'pmid' else normalize_doi(row[key])
                            self.articles.setdefault(identifier, AuthorList()).merge(
                                AuthorList(authors, incomplete=row.get('incomplete', False)))
                except ValueError as exc:
                    raise ValueError(f'Invalid namesake author evidence {path}:{number}: {exc}') from exc


def setup(ctx, evidence=None):
    if hasattr(ctx, 'namesakes'):
        return ctx.namesakes
    settings = getattr(ctx, 'settings', {})
    master = settings.get('master', {})
    if getattr(ctx, 'example', False):
        # Synthetic roster slots cannot consume live-page seed/alias receipts.
        master = {**master, 'namesake_registry': '', 'alias_evidence': '', 'namesake_author_evidence': ''}
    registry_value = master.get('namesake_registry', '')
    registry = Path(registry_value) if registry_value else None
    if registry is not None and not registry.is_absolute():
        registry = BASE / registry
    nicknames = settings.get('source', {}).get('directories', {}).get('nicknames', {})
    if evidence is None and hasattr(ctx, 'blocks') and not getattr(ctx, 'example', False):
        paths = settings.get('paths', {})
        roots = [paths.get('cache', 'cache'), *paths.get('cache_sources', [])]
        evidence = OfflineEvidence([path if Path(path).is_absolute() else BASE / path for path in roots],
                                   lambda message: print(message, file=sys.stderr, flush=True))
    ctx.namesake_evidence = evidence or OfflineEvidence()
    author_file = master.get('namesake_author_evidence', '')
    if author_file:
        target = Path(author_file)
        ctx.namesake_evidence.load_authors(target if target.is_absolute() else BASE / target)
    alias_rows = []
    for receipt in ctx.namesake_evidence.receipts:
        url = receipt['url']
        body = receipt.get('body', '')
        if url.startswith('https://api.app.emory.edu/api/user/'):
            try:
                records = json.loads(body)
            except ValueError as exc:
                ctx.namesake_evidence.diagnostics.append(f'Invalid SOM API receipt {url}: {exc}')
                continue
            for record in records if isinstance(records, list) else [records]:
                alias_rows.extend(record_evidence(record, 'som_api'))
        elif som_netids(url):
            alias_rows.extend(record_evidence({'url': url, 'emails': sorted(emails(body))}, 'profile'))
    proven = learn_orcids(ctx.identity, ctx.namesake_evidence.articles, nicknames)
    for authors in ctx.namesake_evidence.articles.values():
        for author in authors:
            alias_rows.extend(record_evidence(author, 'pubmed', proven))
    alias_file = master.get('alias_evidence', '')
    if alias_file:
        target = Path(alias_file)
        alias_rows.extend(read_rows(target if target.is_absolute() else BASE / target))
    if alias_rows:
        ctx.identity.add_alias_evidence(alias_rows)
    ctx.namesakes = Namesakes(ctx.identity, nicknames, read_rows(registry) if registry is not None and registry.is_file() else [])
    ctx.proven_orcids = learn_orcids(ctx.identity, ctx.namesake_evidence.articles, nicknames)
    return ctx.namesakes


def address_owners(ctx, addresses):
    return {rid for address in addresses for rid in ctx.identity.email_ids.get(address, ())}


def identity_claims(ctx, value):
    """Read explicit evidence, excluding destination record_id and normalized email."""
    if not isinstance(value, dict):
        return set()
    claims = address_owners(ctx, emails([value.get(key) for key in ('email', 'emails', 'eMail', 'pi_email', 'author_email')]))
    for key in ('netid', 'som_netid'):
        if value.get(key):
            claims.update(address_owners(ctx, {str(value[key]).casefold() + '@emory.edu'}))
    for key in ('url', 'source_url'):
        for identifier in som_netids(value.get(key)):
            claims.update(address_owners(ctx, {identifier + '@emory.edu'}))
    return claims


def verdict(ctx, rid, owners, detail):
    key = ctx.identity.key(rid)
    if any(ctx.identity.key(owner) == key for owner in owners):
        return 'own', detail
    twins = owners & ctx.namesakes.twins[rid]
    if twins:
        twin = sorted(twins)[0]
        return 'names_twin', f'evidence names namesake {twin}; {detail}'
    return 'name_only_hold', 'namesake: name-only evidence; ' + detail


EMORY_AFFILIATION = re.compile(
    r"emory|children'?s healthcare of atlanta|\bchoa\b|georgia inst(itute)? of tech|"
    r"georgia tech|winship|yerkes|grady (memorial|health)|rollins school", re.I)


def publication_authors(ctx, row):
    evidence = row.get('evidence') if isinstance(row.get('evidence'), dict) else {}
    pmid, doi = publication_identifiers(row)
    return (row.get('authors') or evidence.get('authors')
            or ctx.namesake_evidence.articles.get(pmid, [])
            or ctx.namesake_evidence.articles.get(doi, []))


def normalize_doi(value):
    value = str(value or '').strip().casefold()
    for prefix in ('https://doi.org/', 'http://doi.org/', 'doi:'):
        if value.startswith(prefix):
            value = value[len(prefix):].strip()
    return value


def publication_identifiers(row):
    """The packed page stores either PMID or DOI in its legacy pmid column."""
    legacy = str(row.get('pmid') or '').strip()
    candidate = normalize_doi(legacy)
    if re.match(r'^10\.\d+/', candidate):
        return '', candidate
    return legacy, normalize_doi(row.get('doi'))


def mismatch_tokens(value):
    """Fold punctuation within names only for the negative-evidence guard.

    Keep hyphens as component boundaries and commas for tokens()'s existing
    display-name/suffix ordering. Apostrophe letters also need explicit folding.
    """
    # Unicode dashes (Crossref "El‐Chami") are surname component boundaries.
    value = ''.join('-' if unicodedata.category(char) == 'Pd' else char for char in str(value or ''))
    folded = ''.join(char for char in value
                     if char not in "'’ʼ`" and
                     (not unicodedata.category(char).startswith('P') or char in '-,'))
    return tokens(folded)


def mismatch_given(value):
    """Given names for the negative check; packed capitals ("TG", "BD") are initials."""
    words = []
    for word in re.split(r'[\s.]+', str(value or '')):
        letters = re.sub(r'[\W\d_]', '', word)
        words.extend(letters if 2 <= len(letters) <= 3 and letters.isupper() else [word])
    return tokens(' '.join(words))


def mismatch_author_parts(author):
    given = mismatch_given(author.get('f'))
    surname = mismatch_tokens(author.get('l'))
    if not given and len(surname) >= 2:
        given, surname = surname[:-1], surname[-1:]
    return given, surname


def mismatch_display_parts(name):
    """Keep given-name initials intact while folding surname punctuation."""
    display = str(name or '')
    if ',' in display:
        head, tail = display.split(',', 1)
        display = head if len(head.split()) >= 2 else f'{tail} {head}'
    words = display.split()
    while words and not tokens(words[-1]):
        words.pop()
    if not words:
        return [], []
    return tokens(' '.join(words[:-1])), mismatch_tokens(words[-1])


def mismatch_surname_matches(name, author):
    given, surname = mismatch_author_parts(author)
    person_given, person_surname = mismatch_display_parts(name)
    return compatible_surname([*person_given, *person_surname], [*given, *surname])


def mismatch_name_matches(name, author, nicknames):
    """Lenient negative-evidence check; namesake pair compatibility stays separate.

    Given-name boundaries come from the explicit author field and the display
    name before its surname. Any segment can match, including initials.
    """
    person_given, person_surname = mismatch_display_parts(name)
    given, surname = mismatch_author_parts(author)
    if not compatible_surname([*person_given, *person_surname], [*given, *surname]):
        return False
    if not given:
        return True  # surname-only entry: no negative given-name evidence
    for left in person_given:
        for right in given:
            a, b = nicknames.get(left, left), nicknames.get(right, right)
            if a == b or (min(len(a), len(b)) == 1 and a[0] == b[0]):
                return True
            if min(len(a), len(b)) >= 2 and (a.startswith(b) or b.startswith(a)):
                return True
    return False


def author_name_check(person, authors, nicknames, *, identity=None, proven_orcids=None, incomplete=False,
                      variants=()):
    """Negative author evidence only; a compatible name never proves identity.

    Only upgrade a name mismatch when a surname candidate matches another
    identity's name and carries that identity's owned proof. A compatible name
    always passes here; twin ownership remains the separate namesake guard's job.
    """
    detail = 'author entries seen: ' + json.dumps(authors, ensure_ascii=False, sort_keys=True)
    if not authors:
        return 'unknown', detail
    names = [*displays(person), *variants]
    if any(mismatch_name_matches(name, author, nicknames) for author in authors for name in names):
        return 'match', detail
    if incomplete or getattr(authors, 'incomplete', False):
        return 'unknown', detail + '; incomplete author list'
    own = emails([person.get(key) for key in ('e', 'email', 'emails', 'ea', 'email_aliases')])
    own_key = identity.key(person['record_id']) if identity is not None else None
    if identity is not None:
        # Validate roster addresses against resolved ownership, then add proven
        # aliases directly. Never scan the whole Atlas for each paper.
        own = {address for address in own if any(identity.key(rid) == own_key
               for rid in identity.email_ids.get(address, ()))}
        own.update(address for address, key in identity.aliases.mapping.items() if key == own_key)
    if any(email_named(person, author, own, nicknames, identity) for author in authors):
        return 'match', detail
    surname_entries = [author for author in authors if any(
        mismatch_surname_matches(name, author)
        for name in displays(person))]
    def other_person(author):
        addresses = author_addresses(author)
        if addresses & own:
            return False
        if own_key is not None:
            owner_ids = {rid for address in addresses for rid in identity.email_ids.get(address, ())}
            owners = {identity.key(rid) for rid in owner_ids}
            if own_key in owners:
                return False
            for value in author.get('o', []):
                owners = (proven_orcids or {}).get(orcid(value), set())
                if len(owners) == 1 and own_key not in owners:
                    owner_ids.update(rid for key in owners for rid in identity.key_ids.get(key, ()))
            return any(identity.key(rid) != own_key and
                       any(mismatch_name_matches(name, author, nicknames)
                           for name in displays(identity.people[rid]))
                       for rid in owner_ids)
        return False
    if any(other_person(author) for author in surname_entries):
        return 'author_is_other_person', detail
    return 'author_name_mismatch', detail


def check_publication(ctx, row, variants=()):
    evidence = row.get('evidence') if isinstance(row.get('evidence'), dict) else {}
    return author_name_check(ctx.identity.people[str(row['record_id'])], publication_authors(ctx, row),
                             ctx.namesakes.nicknames, identity=ctx.identity, proven_orcids=ctx.proven_orcids,
                             incomplete=row.get('incomplete', False) or evidence.get('incomplete', False),
                             variants=variants)


def author_guard(ctx, rows):
    setup(ctx)
    incoming = {str(index): publication_authors(ctx, row) for index, row in enumerate(rows)}
    for identifier, owners in learn_orcids(ctx.identity, incoming, ctx.namesakes.nicknames).items():
        ctx.proven_orcids.setdefault(identifier, set()).update(owners)
    by_person = defaultdict(list)
    for index, row in enumerate(rows):
        by_person[str(row['record_id'])].append(incoming[str(index)])
    variants = {}
    for rid, articles in by_person.items():
        person = ctx.identity.people[rid]
        own = emails([person.get(key) for key in ('e', 'email', 'emails', 'ea', 'email_aliases')])
        variants[rid] = name_variants(person, articles, own, ctx.namesakes.nicknames, ctx.identity)
    retained = []
    held = 0
    for row in rows:
        result, detail = check_publication(ctx, row, variants[str(row['record_id'])])
        if result in ('author_name_mismatch', 'author_is_other_person'):
            if str(row['record_id']) in ctx.namesakes.twins:
                twin_result, twin_detail = classify(ctx, 'publications', row)
                if twin_result == 'names_twin':
                    detail += '; ' + twin_detail
            ctx.quarantine.setdefault('publications', []).append(
                {**row, 'verdict': result, 'reason_code': result, 'reason': detail})
            held += 1
        else:
            retained.append(row)
    return retained, held


def author_baseline(ctx):
    setup(ctx)
    flags = []
    counts = Counter()
    for row in ctx.baseline['publications']:
        result, detail = check_publication(ctx, row)
        counts[result] += 1
        if result in ('author_name_mismatch', 'author_is_other_person'):
            rid = str(row['record_id'])
            person = ctx.identity.people[rid]
            pmid, doi = publication_identifiers(row)
            flags.append({'record_id': rid, 'slot': person.get('slot', rid), 'name': person.get('n', ''),
                          'email': person.get('email', ''),
                          'item': pmid or doi or str(row.get('item_id', '')),
                          'verdict': result, 'reason_code': result, 'authors_seen': detail})
    return flags, counts


def author_preflight(ctx):
    flags, counts = author_baseline(ctx)
    known = sum(bool(publication_authors(ctx, row)) for row in ctx.baseline['publications'])
    fraction = len(flags) / known if known else 0
    limit = ctx.settings.get('master', {}).get('fail_author_mismatch_fraction', .2)
    if not 0 <= limit <= 1:
        raise ValueError('master.fail_author_mismatch_fraction must be between 0 and 1')
    detail = f'{len(flags)}/{known} papers with author data flagged ({fraction:.2%}; limit {limit:.0%}); unknown={counts["unknown"]}'
    if flags:
        detail += '; examples: ' + '; '.join(f'{row["record_id"]}/{row["item"]}: {row["authors_seen"]}' for row in flags[:5])
    return ('FAIL' if fraction > limit else 'WARN' if flags else 'PASS'), detail


def reason_code(ctx, source, row, result):
    """Stable hold codes; author ambiguity never overrides explicit proof."""
    if result == 'names_twin':
        return 'namesake_names_twin'
    if result == 'own':
        return ''
    if source == 'publications':
        person = ctx.identity.people[str(row['record_id'])]
        for author in publication_authors(ctx, row):
            if not any(compatible(name, f'{author.get("f", "")} {author.get("l", "")}', ctx.namesakes.nicknames)
                       for name in displays(person)):
                continue
            given = tokens(author.get('f'))
            initial_only = bool(given) and all(len(part) == 1 for part in given)
            if initial_only or not EMORY_AFFILIATION.search(' '.join(author.get('a', []))):
                return 'namesake_ambiguous_author'
    return 'namesake_name_only'


def classify(ctx, source, row, field=None):
    rid = str(row['record_id'])
    evidence = row.get('evidence') if isinstance(row.get('evidence'), dict) else {}
    owners = set()
    detail = []
    if source == 'publications':
        authors = publication_authors(ctx, row)
        # The evidence may describe a twin whose full first name differs from
        # this destination's initial. Still identify that twin for a hard hold.
        matching = [author for author in authors if any(matching_authors(ctx.identity.people[owner], [author], ctx.namesakes.nicknames)
                    for owner in {rid, *ctx.namesakes.twins[rid]})]
        addresses = set()
        identifiers = set()
        for author in matching:
            addresses.update(author_addresses(author))
            owners.update(address_owners(ctx, author_addresses(author)))
            for value in author.get('o', []):
                keys = ctx.proven_orcids.get(orcid(value), set())
                if len(keys) == 1:
                    identifiers.add(orcid(value))
                    owners.update(owner for key in keys for owner in ctx.identity.key_ids.get(key, ()))
        detail.append(f'PubMed {row.get("pmid", "")}: matching author email or email-proven ORCID; {len(authors)} cached/provided authors')
        detail.append(f'author emails={sorted(addresses)}; proven ORCIDs={sorted(identifiers)}')
        # atlaspubsrc must carry an actual author-level proof, not a destination email.
        proof = row.get('author_proof')
        if isinstance(proof, dict):
            owners.update(identity_claims(ctx, proof))
            for value in proof.get('orcids', []):
                keys = ctx.proven_orcids.get(orcid(value), set())
                if len(keys) == 1:
                    owners.update(owner for key in keys for owner in ctx.identity.key_ids.get(key, ()))
        elif isinstance(proof, str):
            owners.update(address_owners(ctx, emails(proof)))
    elif source == 'grants':
        pi = row.get('pi') or evidence.get('pi') or {}
        if isinstance(pi, dict):
            owners.update(identity_claims(ctx, pi))
        owners.update(address_owners(ctx, emails([row.get('pi_email'), evidence.get('pi_email')])))
        profile = row.get('profile_id', evidence.get('profile_id', pi.get('profile_id') if isinstance(pi, dict) else None))
        owner = ctx.identity.external_ids.get(('reporter', str(profile)))
        if owner:
            owners.add(owner)
        for investigator in ctx.namesake_evidence.grants.get(str(row.get('item_id', '')), []):
            owners.update(identity_claims(ctx, investigator))
            owner = ctx.identity.external_ids.get(('reporter', str(investigator.get('profile_id', ''))))
            if owner:
                owners.add(owner)
        detail.append(f'NIH PI profile_id={profile}; explicit PI email/crosswalk required')
    elif source == 'mentors':
        owners.update(identity_claims(ctx, row.get('source_identity', {})))
        owners.update(identity_claims(ctx, evidence))
        # Direct hook callers have not normalized their input yet.
        if 'source_identity' not in row and row.get('reason') != 'current-page baseline':
            owners.update(identity_claims(ctx, row))
        detail.append('advisor email/NetID required')
    else:
        url = row.get(field, '') if field else row.get('url', '')
        for identifier in som_netids(url):
            owners.update(address_owners(ctx, {identifier + '@emory.edu'}))
        field_proof = evidence.get(field, {})
        owners.update(identity_claims(ctx, field_proof))
        # A directory/API response may prove the fields in that same response;
        # an unrelated API lookup must not bless a name-fetched school biography.
        api = evidence.get('som_api', {})
        if isinstance(api, dict) and field in api.get('fields', []):
            owners.update(identity_claims(ctx, api))
        if field in ('bio', 'description'):
            for identifier in som_netids(row.get('url') or row.get('faculty_url')):
                owners.update(address_owners(ctx, {identifier + '@emory.edu'}))
        detail.append(f'{field}: {url if field not in ("bio", "description") else "profile text"}; own NetID URL or field-bound SOM API proof required')
    return verdict(ctx, rid, owners, '; '.join(detail))


def guard(ctx, source, rows):
    setup(ctx)
    if source == 'publications':
        articles = {str(index): row.get('authors') or (row.get('evidence') or {}).get('authors', [])
                    for index, row in enumerate(rows) if isinstance(row.get('evidence', {}), dict)}
        for identifier, owners in learn_orcids(ctx.identity, articles, ctx.namesakes.nicknames).items():
            ctx.proven_orcids.setdefault(identifier, set()).update(owners)
    retained = []
    held = 0
    for row in rows:
        rid = str(row['record_id'])
        if rid not in ctx.namesakes.twins:
            retained.append(row)
            continue
        if source in ('publications', 'grants', 'mentors'):
            result, evidence = classify(ctx, source, row)
            if result != 'own':
                ctx.quarantine.setdefault(source, []).append({**row, 'reason': evidence, 'verdict': result,
                                                             'reason_code': reason_code(ctx, source, row, result)})
                held += 1
                continue
        else:
            # Classify an immutable snapshot; hold_back restores evidence/dependents.
            snapshot = dict(row)
            fields = ('url', 'bio', 'description') if source == 'directories' else ('faculty_url', 'physician_url', 'lab_url', 'bio', 'description', 'profiles')
            rejected = []
            for field in fields:
                if not snapshot.get(field):
                    continue
                if field == 'profiles':
                    for url in snapshot[field]:
                        result, evidence = classify(ctx, source, dict(snapshot, faculty_url=url), 'faculty_url')
                        if result != 'own':
                            rejected.append((field, evidence, reason_code(ctx, source, snapshot, result)))
                            break
                else:
                    result, evidence = classify(ctx, source, snapshot, field)
                    if result != 'own':
                        rejected.append((field, evidence, reason_code(ctx, source, snapshot, result)))
            for field, evidence, code in rejected:
                hold_back(ctx, row, source, field, evidence, reason_code=code)
                held += 1
        retained.append(row)
    return retained, held


def baseline_audit(ctx):
    setup(ctx)
    if hasattr(ctx, 'namesake_audit_rows'):
        return ctx.namesake_audit_rows
    result = []
    for source, rows in ctx.baseline.items():
        for row in rows:
            rid = str(row['record_id'])
            if rid not in ctx.namesakes.twins:
                continue
            fields = ('bio', 'url') if source == 'directories' else ('faculty_url', 'physician_url', 'lab_url') if source == 'links' else (None,)
            for field in fields:
                if field and not row.get(field):
                    continue
                checked = dict(row)
                # Side-block evidence is per slot; never pair using filtered positions.
                blocks = getattr(ctx, 'blocks', {})
                if source == 'publications':
                    proof = blocks.get('atlaspubsrc', {}).get(rid, {})
                    if isinstance(proof, dict):
                        checked['author_proof'] = proof.get(str(row.get('pmid', '')))
                value, evidence = classify(ctx, source, checked, field)
                person = ctx.identity.people[rid]
                result.append({'record_id': rid, 'slot': person.get('slot', rid), 'name': person.get('n', ''),
                               'email': person.get('email', ''), 'item kind': field or source,
                               'item': row.get(field) if field else str(row.get('pmid') or row.get('item_id') or row.get('title', '')),
                               'verdict': value, 'reason_code': reason_code(ctx, source, checked, value), 'evidence': evidence})
    blocks = getattr(ctx, 'blocks', {})
    side = blocks.get('atlaslinks', {}).get('people', [])
    if side:
        from lib.atlas_page import slot_records
        side = slot_records(blocks, 'atlaslinks')
        for rid in ctx.namesakes.twins:
            person = ctx.identity.people[rid]
            link = side[person['slot']] or {}
            # The legacy profile may mask a separate faculty URL/description in
            # the side block. Check that evidence at its original page slot too.
            for key, field in (('fu', 'faculty_url'), ('fd', 'description')):
                if not link.get(key):
                    continue
                value, evidence = classify(ctx, 'links', {'record_id': rid, field: link[key],
                                                         'faculty_url': link.get('fu', '')}, field)
                result.append({'record_id': rid, 'slot': person['slot'], 'name': person.get('n', ''),
                               'email': person.get('email', ''), 'item kind': 'atlaslinks.' + key,
                               'item': link[key], 'verdict': value,
                               'reason_code': reason_code(ctx, 'links', {}, value), 'evidence': evidence})
    ctx.namesake_audit_rows = result
    return result


def preflight(ctx):
    rows = baseline_audit(ctx)
    flags = [row for row in rows if row['verdict'] == 'names_twin']
    fraction = len({row['record_id'] for row in flags}) / len(ctx.namesakes.twins) if ctx.namesakes.twins else 0
    limit = getattr(ctx, 'settings', {}).get('master', {}).get('fail_namesake_flag_fraction', .5)
    if not 0 <= limit <= 1:
        raise ValueError('master.fail_namesake_flag_fraction must be between 0 and 1')
    detail = f'{len(flags)} content flags on {len({row["record_id"] for row in flags})}/{len(ctx.namesakes.twins)} namesake people ({fraction:.2%}; limit {limit:.0%})'
    if flags:
        detail += '; examples: ' + '; '.join(f'{row["record_id"]} {row["item kind"]}: {row["evidence"]}' for row in flags[:5])
    return ('FAIL' if fraction > limit else 'WARN' if flags else 'PASS'), detail


def preserve_existing_items(ctx, source, rows):
    """Quarantine never proposes removal of a shipped namesake item."""
    if source not in ('publications', 'grants', 'mentors'):
        return rows
    def item_key(row):
        identifier = row.get('item_id') or row.get('pmid') or normalize_doi(row.get('doi')) or row.get('title', '')
        return str(row['record_id']), str(identifier)
    keys = {item_key(row) for row in rows}
    # Name-only holds have no record_id, so they cannot match a shipped item.
    held = {item_key(row) for row in ctx.quarantine.get(source, [])
            # A held publication is always put back: a namesake hold must never read as a removal.
            if 'record_id' in row and (source == 'publications'
                or row.get('reason_code') in ('author_name_mismatch', 'author_is_other_person'))}
    return [*rows, *[dict(row) for row in ctx.baseline[source]
                     if (item_key(row) in held or str(row['record_id']) in ctx.namesakes.twins)
                     and item_key(row) not in keys]]


def write_tables(ctx):
    write_rows(ctx.out / 'namesake_registry.csv', list(ctx.namesakes.pairs.values()))
    write_rows(ctx.out / 'alias_table.csv', ctx.identity.aliases.rows(), ['alias', 'netid', 'source', 'evidence', 'status'])
    write_rows(ctx.out / 'merge_candidates.csv', ctx.namesakes.merge_candidates)


def write_audit(ctx):
    rows = baseline_audit(ctx)
    author_flags, author_counts = author_baseline(ctx)
    write_rows(ctx.out / 'author_mismatch.csv', author_flags,
               ['record_id', 'slot', 'name', 'email', 'item', 'verdict', 'reason_code', 'authors_seen'])
    write_tables(ctx)
    write_rows(ctx.out / 'namesake_holds.csv', rows, ['record_id', 'slot', 'name', 'email', 'item kind', 'item', 'verdict', 'reason_code', 'evidence'])
    counts = Counter(row['item kind'] for row in rows if row['verdict'] != 'own')
    lines = ['# Namesake audit', '', f'Pairs: {len(ctx.namesakes.pairs)}; merge candidates: {len(ctx.namesakes.merge_candidates)}.',
             f'Verdicts: {dict(Counter(row["verdict"] for row in rows))}. Holds by kind: {dict(counts)}.',
             'Canary: ' + '; '.join(f'{item["status"]} {item["check"]}' for item in ctx.canary),
             'Preflight: ' + str(preflight(ctx)), '', '## Alias conflicts', *[str(row) for row in ctx.identity.aliases.conflicts],
             '', '## Cache diagnostics', *ctx.namesake_evidence.diagnostics, '', '## Every hold and flag']
    for row in rows:
        if row['verdict'] != 'own':
            lines.append(f'- {row["record_id"]} {row["name"]}: {row["item kind"]} {row["item"]} — {row["verdict"]}: {row["evidence"]}')
    lines += ['', '## All-person author name check', f'Verdicts: {dict(author_counts)}.',
              'Preflight: ' + str(author_preflight(ctx))]
    for row in author_flags:
        lines.append(f'- {row["slot"]}/{row["item"]}: {row["verdict"]}; {row["authors_seen"]}')
    crosscheck = BASE.parent / 'artifacts/v121_links_rings/namesakes/compatible_pairs.json'
    if crosscheck.is_file():
        expected = {tuple(sorted(map(str, pair))) for pair in json.loads(crosscheck.read_text(encoding='utf-8-sig'))}
        actual = {tuple(sorted((str(row['slot_a']), str(row['slot_b'])))) for row in ctx.namesakes.pairs.values()}
        missing = expected - actual
        lines += ['', '## Compatibility cross-check', f'Covered {len(expected - missing)}/{len(expected)} reference pairs.',
                  'Round 2 rule: configured nickname folding, first-segment equality, initials or prefixes; compatible surname parts. Names register ambiguity only.']
        slots = {str(person.get('slot', rid)): person for rid, person in ctx.identity.people.items()}
        for a, b in sorted(missing):
            lines.append(f'- Missing reference pair {a}/{b}: {slots.get(a, {}).get("n", "absent active slot")} / {slots.get(b, {}).get("n", "absent active slot")}.')
    fixes = BASE.parent / 'artifacts/v121_links_rings/namesakes/namesake_fixes.csv'
    covered = total = 0
    if fixes.is_file():
        lines += ['', '## fixes.csv coverage (comparison only, never evidence)']
        for fix in read_rows(fixes):
            if fix['action'] not in ('remove_paper', 'remove_grant'):
                continue
            total += 1
            titles = {str(item.get('item_id')): item.get('title') for item in ctx.baseline['grants']
                      if str(item['record_id']) in ctx.namesakes.twins}
            hits = [row for row in rows if str(row['slot']) == fix['slot'] and (row['item'] == fix['item']
                    or row['item kind'] == 'grants' and titles.get(row['item']) == fix['item'])
                    and row['item kind'] == ('publications' if fix['action'] == 'remove_paper' else 'grants')
                    and row['verdict'] != 'own']
            covered += bool(hits)
            author_hits = [row for row in author_flags if str(row['slot']) == fix['slot']
                           and row['item'] == normalize_doi(fix['item'])] if fix['action'] == 'remove_paper' else []
            if author_hits and not hits:
                covered += 1
            explanation = ('covered: ' + ', '.join(sorted({row['verdict'] for row in [*hits, *author_hits]}))
                           if hits or author_hits else 'explained: no negative author evidence or namesake hold; compatible names and unknown data do not establish wrong identity')
            lines.append(f'- {fix["slot"]}/{fix["item"]}: {explanation}.')
        lines.append(f'Coverage: {covered}/{total}.')
    writable(ctx.out / 'NAMESAKES.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return {'pairs': len(ctx.namesakes.pairs), 'merge_candidates': len(ctx.namesakes.merge_candidates),
            'holds_by_kind': dict(counts), 'fixes_coverage': f'{covered}/{total}',
            'author_verdicts': dict(author_counts), 'author_flags': len(author_flags)}
