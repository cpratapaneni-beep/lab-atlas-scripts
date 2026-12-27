"""Collect new PubMed papers for Atlas people. Proposes additions and PMID links only, never removals.

A paper is proposed only when an author entry matches the person's name AND carries identity proof:
their own email in that author's affiliation, or an ORCID that such an email taught us. A name plus an
Emory affiliation is not proof; those go to publications_review.csv for a human.
"""
from __future__ import annotations

import datetime
import hashlib
import http.client
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

from lib.identity import IdentityIndex, emails
from lib.master_io import write_json, write_rows
from lib.namesakes import (displays, email_named, learn_orcids, matching_authors, name_variants, orcid,
                           tokens, xml_articles)

EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'
AFFILIATION = '(Emory[ad] OR "Children\'s Healthcare of Atlanta"[ad] OR Yerkes[ad] OR Winship[ad])'
SEARCH_LIMIT = 10000  # NCBI's largest page; anyone over it is listed in the run summary
EMORY = re.compile(r"emory|children's healthcare of atlanta|yerkes|winship", re.I)


class Client:
    """NCBI E-utilities: POST, rate limited, retried, cached per run so a resumed run repeats nothing."""
    def __init__(self, cache, contact='', key=''):
        self.cache, self.contact, self.key, self.last = Path(cache), contact, key, 0.0
        self.interval = 0.11 if key else 0.34

    def post(self, endpoint, **params):
        name = hashlib.sha256(json.dumps([endpoint, params], sort_keys=True).encode()).hexdigest()
        cached = self.cache / (name + '.txt')
        if cached.is_file():
            return cached.read_text(encoding='utf-8')
        body = dict(params, tool='LabAtlas')
        if '@' in self.contact:
            body['email'] = self.contact
        if self.key:
            body['api_key'] = self.key
        for attempt in range(5):
            time.sleep(max(0, self.last + self.interval - time.monotonic()))
            self.last = time.monotonic()
            try:
                request = urllib.request.Request(EUTILS + endpoint, urllib.parse.urlencode(body).encode(),
                                                 {'User-Agent': 'LabAtlas'})
                with urllib.request.urlopen(request, timeout=60) as response:
                    text = response.read().decode('utf-8')
                if endpoint == 'esearch.fcgi' and 'idlist' not in json.loads(text)['esearchresult']:
                    raise ValueError('NCBI search returned no id list')
                break
            except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError, KeyError):
                if attempt == 4:
                    raise
                time.sleep(2 ** attempt)
        self.cache.mkdir(parents=True, exist_ok=True)
        cached.write_text(text, encoding='utf-8')
        return text


def surnames(parts):
    """The last word, plus every longer compound ending ('bayona vasquez'); initials never start one."""
    return {parts[-1], *(' '.join(parts[i:]) for i in range(1, len(parts) - 1) if len(parts[i]) > 1)}


def name_terms(names):
    terms = set()
    for parts in map(tokens, names):
        if len(parts) >= 2:
            first = parts[0]
            terms.update(f'"{last}, {first}"[fau]' if len(first) == 1 else f'{last}, {first}*[fau]'
                         for last in surnames(parts))
    return sorted(terms)


def at_emory(terms):
    return f'(({" OR ".join(terms)}) AND {AFFILIATION})'


def query(person):
    """Own email in any affiliation, or the full name at an Emory affiliation."""
    terms = [f'"{address}"[ad]' for address in sorted(emails([person.get('email'), person.get('emails')]))]
    names = name_terms(displays(person))
    if names:
        terms.append(at_emory(names))
    return ' OR '.join(terms)


def details(body):
    result = {}
    for article in ET.fromstring(body).findall('.//PubmedArticle'):
        title = article.find('./MedlineCitation/Article/ArticleTitle')
        date = article.find('./MedlineCitation/Article/Journal/JournalIssue/PubDate')
        year = re.search(r'(?:19|20)\d\d', ' '.join(date.itertext()) if date is not None else '')
        result[article.findtext('./MedlineCitation/PMID')] = {
            'title': ''.join(title.itertext()).strip() if title is not None else '',
            'label': article.findtext('./MedlineCitation/Article/Journal/ISOAbbreviation', ''),
            'tail': int(year.group()) if year else None}
    return result


def normal(title):
    return ''.join(char for char in str(title or '').casefold() if char.isalnum())


def same_work(entry, paper):
    """May this PubMed record take over a listed entry that has its title but no PMID?

    Not a 'Book' (a journal record is another work), and not when both years are known and more than
    one apart (online and print dates differ by one).
    """
    listed, found = entry.get('tail'), paper.get('tail')
    far = isinstance(listed, int) and isinstance(found, int) and abs(listed - found) > 1
    return entry.get('label') != 'Book' and not far


def propose(roster, identity, baseline, found, papers, authors):
    """Pure decision step: (all baseline rows plus proven additions, rows for human review)."""
    orcids = learn_orcids(identity, authors)
    rows = [dict(row) for row in baseline]
    by_person = {}
    for row in rows:
        by_person.setdefault(str(row['record_id']), []).append(row)
    review = []
    for person in roster:
        rid = person['record_id']
        mine = emails([person.get('email'), person.get('emails')])
        have = by_person.get(rid, [])
        pmids = {str(row.get('pmid') or '') for row in have}
        titles = {normal(row.get('title')): row for row in have}
        for pmid in found.get(rid, []):
            paper = papers.get(pmid)
            if not paper or not paper['title'] or pmid in pmids:
                continue
            entries = authors.get(pmid, [])
            named = matching_authors(person, entries, {})
            named += [author for author in entries if author not in named and email_named(person, author, mine, {}, identity)]
            proof = ''
            for author in named:
                if mine & emails(author.get('a')):
                    proof = 'own email on the matching author'
                elif any(orcids.get(orcid(value)) == {identity.key(rid)} for value in author.get('o', [])):
                    proof = 'ORCID proven by own email on another paper'
            if not proof:
                emailed = any(mine & emails(author.get('a')) for author in entries)
                if emailed or any(EMORY.search(text) for author in named for text in author['a']):
                    review.append({'record_id': rid, 'name': person.get('n', ''), 'pmid': pmid, 'title': paper['title'],
                                   'why': 'own email is on an author with a different name' if emailed
                                   else 'name and Emory affiliation only'})
                continue
            reason = f'PubMed {pmid}: {proof}'
            old = titles.get(normal(paper['title']))
            if old is None:
                added = {'record_id': rid, 'email': person.get('email', ''), **paper, 'pmid': pmid, 'flag': '',
                         'authors': entries, 'reason': reason}
                rows.append(added)
                titles[normal(paper['title'])] = added
            elif not old.get('pmid'):
                if same_work(old, paper):
                    old.update(pmid=pmid, reason=reason)
                else:
                    review.append({'record_id': rid, 'name': person.get('n', ''), 'pmid': pmid, 'title': paper['title'],
                                   'why': 'same title as a listed book or another year; entry left unchanged'})
    return rows, review


def collect(request, roster, baseline, directory):
    config = request['config']
    secret = Path(request['http']['ncbi_key_file']).expanduser()
    key = os.environ.get('NCBI_API_KEY') or (secret.read_text(encoding='utf-8').strip() if secret.is_file() else '')
    client = Client(directory / 'pubmed_cache', request['http'].get('mailto', ''), key)
    since = config.get('since_year') or 0
    window = {'datetype': 'pdat', 'mindate': since, 'maxdate': 3000} if since else {}
    only = {str(value) for value in config.get('only_records', [])}
    people = [person for person in roster
              if any(a.endswith('@emory.edu') for a in emails([person.get('email'), person.get('emails')]))
              and (not only or person['record_id'] in only)]
    found, papers, authors, truncated = {}, {}, {}, set()
    identity = IdentityIndex(roster)

    def search(rid, term):
        answer = json.loads(client.post('esearch.fcgi', db='pubmed', retmode='json', retmax=SEARCH_LIMIT,
                                        term=term, **window))['esearchresult']
        if int(answer.get('count', 0)) > len(answer['idlist']):
            truncated.add(rid)
        found[rid] = list(dict.fromkeys([*found.get(rid, []), *answer['idlist']]))

    def fetch():
        wanted = sorted({pmid for ids in found.values() for pmid in ids} - set(papers))
        for start in range(0, len(wanted), 200):
            body = client.post('efetch.fcgi', db='pubmed', retmode='xml', id=','.join(wanted[start:start + 200]))
            papers.update(details(body))
            authors.update(xml_articles(body))

    for number, person in enumerate(people, 1):
        search(person['record_id'], query(person))
        if number % 250 == 0:
            print(f'publications: searched {number}/{len(people)}', flush=True)
    fetch()
    # Second pass: spellings their email-named entries use ('Richmond' for 'Rick') find papers without an email.
    for index, person in enumerate(people):
        rid = person['record_id']
        mine = emails([person.get('email'), person.get('emails')])
        variants = name_variants(person, [authors.get(pmid, []) for pmid in found[rid]], mine, {}, identity)
        new_terms = sorted(set(name_terms(variants)) - set(name_terms(displays(person))))
        if new_terms:
            search(rid, at_emory(new_terms))
            people[index] = dict(person, name_aliases=[*person.get('name_aliases', []), *variants])
    fetch()
    rows, review = propose(people, identity, baseline, found, papers, authors)
    # .../out/master/<run>/raw/publications/<attempt>: the review list belongs next to CHANGES.md.
    out = directory.parents[2] if directory.parent.name == 'publications' else directory
    write_rows(out / 'publications_review.csv', review, ['record_id', 'name', 'pmid', 'title', 'why'])
    write_json(directory / 'publications_summary.json', {
        'people_searched': len(people), 'papers_fetched': len(papers), 'since_year': since or 'all',
        'search_truncated_records': sorted(truncated),
        'added': len(rows) - len(baseline), 'needs_review': len(review)})
    print(f'publications: {len(people)} people, {len(rows) - len(baseline)} proven additions, '
          f'{len(review)} for review in {out / "publications_review.csv"}', flush=True)
    return rows
