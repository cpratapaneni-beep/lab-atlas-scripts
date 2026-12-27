"""Publications for chosen humanities faculty, from OpenAlex (the humanities stand-in for PubMed).

Written by Charan (scripts/ecas_humanities/enrich_openalex.py); adapted to read the Atlas roster and
write only under --out.

An OpenAlex author counts only when the first and last name match, Emory is on the author's
affiliations, and at least half of the author's topics are in the Social Sciences domain (which holds
Arts & Humanities). Works outside that domain are dropped, so a same-named physician's papers cannot
come through. Set OPENALEX_MAILTO to send a contact address; none is sent by default.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from hum_common import add_roster_arguments, ascii_fold, clean_name, load_roster, name_key, selected, write_result

API, EMORY = 'https://api.openalex.org', 'I150468666'
# Common names whose OpenAlex author merges several scholars: keep none, or only Emory-affiliated works.
NONE = {'Ji-Eun Lee', 'Jieun Lee', 'Yun Kim'}
MIXED = {'Elizabeth A. Wilson', 'Carla Freeman', 'Jinsook Kim', 'Kristin Phillips', 'Jason Ashe'}
PARA = re.compile(r"^(introduction|preface|foreword|index|acknowledg|contents|notes?|bibliography|front ?matter|"
                  r"back ?matter|review|book review|reviews|contributors|editor'?s? note|errat|correction)\b|"
                  r"book review|^review of", re.I)


class Client:
    """Cached, rate limited OpenAlex reads. get() returns None when a request fails."""
    def __init__(self, cache):
        self.cache, self.lock, self.last = Path(cache), threading.Lock(), 0.0
        self.stats = collections.Counter()

    def get(self, path, **query):
        url = f'{API}/{path}?' + urllib.parse.urlencode(query)
        cached = self.cache / ('oa_' + hashlib.sha1(url.encode()).hexdigest() + '.json')
        if cached.exists():
            return json.loads(cached.read_text(encoding='utf-8'))
        mailto = os.environ.get('OPENALEX_MAILTO')
        if mailto:
            url += '&' + urllib.parse.urlencode({'mailto': mailto})
        for attempt in range(5):
            with self.lock:
                self.last = start = max(time.time(), self.last + 0.13)
            time.sleep(max(0, start - time.time()))
            try:
                request = urllib.request.Request(url, headers={'User-Agent': 'faculty-directory-reader/1.0'})
                with urllib.request.urlopen(request, timeout=30) as response:
                    body = json.load(response)
                self.cache.mkdir(parents=True, exist_ok=True)
                cached.write_text(json.dumps(body), encoding='utf-8')
                self.stats['fetched'] += 1
                return body
            except urllib.error.HTTPError as error:
                self.stats[f'HTTP {error.code}'] += 1
                if error.code not in (429, 500, 502, 503):
                    return None
            except (OSError, ValueError) as error:
                self.stats[type(error).__name__] += 1
            time.sleep(2 * 2 ** attempt)
        self.stats['gave up'] += 1
        return None


def person_works(client, name):
    """{name, authors, papers: [[title, source, year, OpenAlex id]], why} for one person."""
    name = clean_name(name)
    key = name_key(name)
    out = {'name': name, 'authors': [], 'papers': [], 'why': ''}
    if name in NONE:
        out['why'] = 'common name, mixed author'
        return out
    found = client.get('authors', search=ascii_fold(name), filter=f'affiliations.institution.id:{EMORY}',
                       **{'per-page': 15, 'select': 'id,display_name,display_name_alternatives,topics,works_count'})
    if found is None:
        out['why'] = 'request failed'
        return out
    same = [author for author in found['results'] if key in
            {name_key(x) for x in [author['display_name'], *(author.get('display_name_alternatives') or [])]}]
    if not same:
        out['why'] = 'no Emory author by that name'
        return out
    for author in same:
        weights = collections.Counter()
        for topic in author.get('topics') or []:
            weights[topic['domain']['display_name']] += topic['count']
        if weights and weights['Social Sciences'] / sum(weights.values()) >= .5:
            out['authors'].append(author['id'].rsplit('/', 1)[-1])
    if not out['authors']:
        out['why'] = 'same name, other field'
        return out
    works = client.get('works', filter=f'author.id:{"|".join(out["authors"][:5])},'
                       'type:article|book|book-chapter|review,is_paratext:false', sort='publication_date:desc',
                       **{'per-page': 100,
                          'select': 'id,doi,title,publication_year,primary_location,primary_topic,type,authorships'})
    if works is None:
        out['why'] = 'request failed'
        return out
    seen = set()
    for work in works['results']:
        title = re.sub(r'<[^>]+>', '', re.sub(r'\s+', ' ', work.get('title') or '')).strip()
        domain = ((work.get('primary_topic') or {}).get('domain') or {}).get('display_name')
        folded = re.sub(r'\W', '', title.lower())
        mine = [a for a in work.get('authorships') or []
                if (a['author']['id'] or '').rsplit('/', 1)[-1] in out['authors']]
        if name in MIXED and not any(i['id'].endswith(EMORY) for a in mine for i in a.get('institutions') or []):
            continue
        if len(title.split()) < 3 or PARA.search(title) or folded in seen or (domain and domain != 'Social Sciences'):
            continue
        seen.add(folded)
        source = (((work.get('primary_location') or {}).get('source') or {}).get('display_name')
                  or {'book': 'Book', 'book-chapter': 'Book chapter'}.get(work['type'], 'OpenAlex'))
        out['papers'].append([title, source, work.get('publication_year'), work['id'].rsplit('/', 1)[-1]])
    if not out['papers']:
        out['why'] = 'author found, no usable works'
    return out


def enrich(client, roster, departments=(), records=()):
    """Results by record id. Two roster records sharing a name get nothing: a name cannot tell them apart."""
    counts = collections.Counter(name_key(person['n']) for person in roster)
    chosen = [p for p in roster if not p['emeritus'] and selected(p, departments, records)]

    def one(person):
        if counts[name_key(person['n'])] > 1:
            return person['record_id'], {'name': clean_name(person['n']), 'authors': [], 'papers': [],
                                         'why': 'name shared inside the roster'}
        return person['record_id'], person_works(client, person['n'])

    with ThreadPoolExecutor(6) as pool:
        return dict(pool.map(one, chosen))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    add_roster_arguments(parser)
    args = parser.parse_args(argv)
    if not args.department and not args.record:
        parser.error('name the people to search with --department or --record')
    roster = load_roster(args.page, args.roster)
    client = Client(Path(args.out) / 'cache')
    results = enrich(client, roster, args.department, set(args.record))
    target = write_result(args.out, 'openalex_papers.json', results, [args.page, args.roster])
    print(f'people {len(results)} | with papers {sum(bool(r["papers"]) for r in results.values())} | '
          f'papers {sum(len(r["papers"]) for r in results.values())} | {dict(client.stats)}')
    print('why none', dict(collections.Counter(r['why'] for r in results.values() if r['why'])))
    print(target)


if __name__ == '__main__':
    main()
