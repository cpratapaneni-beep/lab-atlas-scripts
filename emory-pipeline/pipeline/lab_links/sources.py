"""Candidate sources. One function per source: it takes a Context and yields Candidate objects."""
from __future__ import annotations

import csv
import gzip
import json
import re
from collections import defaultdict
from urllib.parse import urljoin, urlparse

from .core import API, LAB_WORD, NOT_LAB, Candidate, asc, ok, read_target, toks, url_key

SOURCES = {}
PERSONAL_HOSTS = ('.wixsite.com', '.weebly.com', '.github.io', '.wordpress.com', '.squarespace.com')


def source(name):
    def register(function):
        SOURCES[name] = function
        return function
    return register


class Context:
    """people: [{id, name, profiles, bios, depts}]; fetch: core.Fetcher."""

    def __init__(self, people, fetch, sitemap=None, repo=None):
        self.people, self.fetch, self.sitemap, self.repo = people, fetch, sitemap, repo

    def directory_records(self):
        for person in self.people:
            for url in person['profiles']:
                netid = netid_of(url)
                if not netid:
                    continue
                rec = self.fetch.get(API + netid)
                if not ok(rec):
                    continue
                try:
                    data = json.loads(rec['text'])
                except ValueError:
                    continue
                data = data[0] if isinstance(data, list) and data else data
                if isinstance(data, dict) and data.get('userName'):
                    yield person, data


def netid_of(url):
    m = re.search(r'directory/profile/?\?u=([A-Za-z0-9]+)', url or '')
    return m[1].upper() if m else ''


def clean(url, base=''):
    u = str(url or '').strip().rstrip('.,;)')
    if not u or u.startswith(('mailto:', 'tel:', '#', 'javascript:')):
        return ''
    if u.startswith('www.'):
        u = 'https://' + u
    try:
        u = urljoin(base, u).split('#')[0]
        p = urlparse(u)
    except ValueError:
        return ''
    return u if p.scheme in ('http', 'https') and '.' in p.netloc and ' ' not in u else ''


def text_urls(text):
    """(url, words just before it) for addresses written in prose."""
    for m in re.finditer(r'(?:https?://|www\.)[^\s<>"\')\]]+', str(text or '')):
        u = clean(m[0])
        if u:
            yield u, str(text)[max(0, m.start() - 80):m.start()]


def says_their_lab(label, person):
    last = (toks(person['name']) or ['?'])[-1]
    return bool(re.search(r'\b(my|our)\s+(research\s+)?(lab|laboratory|group)\b|\blab(oratory)?\s*(web\s?(site|page)|home\s?page)|'
                          r'\b%s\s+(research\s+)?(lab|laboratory|group)\b' % last, asc(label)))


@source('directory_record')
def directory_record(ctx):
    for person, data in ctx.directory_records():
        for w in (data.get('userRecord') or {}).get('webAddress') or []:
            if str(w.get('privacyLevel') or '').casefold() == 'private':
                continue
            url, label = clean(w.get('url')), str(w.get('label') or '')
            if url:
                yield Candidate(person['id'], url, 'directory_record', label,
                                declared=bool(LAB_WORD.search(label)))


@source('bios')
def bios(ctx):
    records = [(person, data.get('overview')) for person, data in ctx.directory_records()]
    records += [(person, bio) for person in ctx.people for bio in person['bios']]
    for person, text in records:
        for url, before in text_urls(text):
            yield Candidate(person['id'], url, 'bios', before, declared=says_their_lab(before[-60:], person))


def anchors(text, url):
    """(href, link text) outside navigation, header and footer."""
    from lxml import html
    try:
        root = html.fromstring(text.encode('utf-8'), parser=html.HTMLParser(encoding='utf-8'))
    except (ValueError, html.etree.ParserError):
        return []
    for x in root.xpath('//nav|//header|//footer|//script|//style'):
        x.drop_tree()
    found = [(clean(a.get('href'), url), ' '.join(a.text_content().split())[:120]) for a in root.iter('a')]
    body = root.text_content()
    return [(u, l) for u, l in found if u] + [(u, 'in text: ' + before) for u, before in text_urls(body)]


def plausible(url, label, last):
    """Worth a request: the link text or the address hints at a lab, or the address carries their surname."""
    p = urlparse(url)
    address = asc(p.netloc + p.path)
    emory_general = p.netloc.lower().endswith(('emory.edu', 'emoryhealthcare.org', 'choa.org'))
    if LAB_WORD.search(label) or re.search(r'lab(?!or\b)|group', address) or (len(last) > 3 and last in address):
        return True
    if p.netloc.lower().replace('www.', '') in ('sites.google.com',) or p.netloc.lower().endswith(PERSONAL_HOSTS):
        return True  # free site builders, where many labs live under a name that says nothing
    return bool(re.search(r'\b(personal|research|my)\b.{0,20}\b(web\s?site|web\s?page|site|home\s?page)\b|^(web\s?site|home\s?page)$',
                          asc(label))) and not emory_general


@source('profile_page')
def profile_page(ctx):
    """Every link on every non-directory profile page. A link on 5+ people's pages is site furniture."""
    found, holders = [], defaultdict(set)
    for person in ctx.people:
        for prof in person['profiles']:
            if netid_of(prof):
                continue
            rec = ctx.fetch.get(prof)
            if not ok(rec):
                continue
            for url, label in anchors(rec['text'], rec.get('final_url') or prof):
                holders[url].add(person['id'])
                found.append((person, prof, url, label))
    yield from page_candidates('profile_page', found, holders)


def page_candidates(name, found, holders):
    for person, prof, url, label in found:
        last = (toks(person['name']) or ['?'])[-1]
        if len(holders[url]) >= 5 or NOT_LAB.search(url) or url == prof or url in person['profiles'] \
                or not plausible(url, label, last):
            continue
        yield Candidate(person['id'], url, name, label, declared=says_their_lab(label, person))


@source('lab_pages')
def lab_pages(ctx):
    """med.emory.edu lab pages from the sitemap, matched to the one person they name in their department."""
    if not ctx.sitemap or not ctx.sitemap.is_file():
        return
    urls = ctx.sitemap.read_text(encoding='utf-8').split()
    roots = sorted({m[0] for u in urls if 'med.emory.edu' in u for m in
                    [re.match(r'^.*?/(?:labs?|research-labs|research-laboratories)/[^/]+/',
                              u.replace('http://', 'https://'))] if m})
    by_last, names = defaultdict(list), defaultdict(int)
    for person in ctx.people:
        t = toks(person['name'])
        if len(t) > 1:
            by_last[t[-1]].append(person)
            names[t[0], t[-1]] += 1
    ctx.fetch.get_all(roots)
    generic = {'lab', 'labs', 'laboratory', 'research', 'group', 'the', 'index', 'html', 'home'}
    for root in roots:
        rec = ctx.fetch.get(root)
        if not ok(rec):
            continue
        parts = [w for w in re.split(r'[^a-z]+', asc(root.rstrip('/').split('/')[-1])) if w and w not in generic]
        head = read_target(rec['text'])[0]
        parts += re.findall(r'[a-z]+', head.lower())
        where = asc(urlparse(root).path)
        seen = set()
        for word in parts:
            for person in by_last.get(re.sub(r'lab$', '', word), []):
                t = toks(person['name'])
                dept = {w[:5] for w in re.split(r'[^a-z]+', asc(' '.join(person['depts']))) if len(w) > 3}
                if person['id'] not in seen and names[t[0], t[-1]] == 1 and any(w in where for w in dept):
                    seen.add(person['id'])
                    yield Candidate(person['id'], root, 'lab_pages', '', own=False)


def name_index(people):
    """(first, last) -> person, only where one atlas record has that name."""
    found = defaultdict(list)
    for person in people:
        t = toks(person['name'])
        if len(t) > 1 and len(t[0]) > 1:
            found[t[0], t[-1]].append(person)
    return {k: v[0] for k, v in found.items() if len(v) == 1}


@source('gdbbs')
def gdbbs(ctx):
    """The Graduate Division's public faculty feed: each entry is the faculty member's own record."""
    rec = ctx.fetch.get('https://biomed.emory.edu/static/gdbbs-faculty.json')
    if not ok(rec):
        return
    feed = json.loads(rec['text'])
    feed = feed if isinstance(feed, list) else next(v for v in feed.values() if isinstance(v, list))
    names = name_index(ctx.people)
    netids = {p['netid']: p for p in ctx.people if p['netid']}
    for entry in feed:
        contacts = entry.get('contactInfo') or []
        person = next((netids[n] for n in (str(c.get('value') or '').strip().rstrip('@').upper() for c in contacts
                                           if str(c.get('method')).lower() == 'email') if n in netids), None)
        t = toks(f"{entry.get('nameFirst', '')} {entry.get('nameLast', '')}")
        if person is None and len(t) > 1:
            person = names.get((t[0], t[-1]))
        if person is None:
            continue
        for c in contacts:
            url = clean(c.get('value')) if str(c.get('method')).lower() == 'url' else ''
            label = str(c.get('location') or '')
            if url:
                yield Candidate(person['id'], url, 'gdbbs', label, declared=bool(LAB_WORD.search(label)))
        for url in re.findall(r'href="(https?://[^"]+)"', entry.get('researchDescriptionLong') or ''):
            if re.search(r'lab|group', urlparse(url).netloc + urlparse(url).path, re.I):
                yield Candidate(person['id'], url, 'gdbbs', 'research description')


def sitemap_profiles(ctx, sitemaps, path_pattern):
    pages = []
    for sm in sitemaps:
        rec = ctx.fetch.get(sm, fresh=True)  # older caches kept sitemaps without their body
        if ok(rec):
            pages += [u for u in re.findall(r'<loc>\s*([^<\s]+)\s*</loc>', rec['text'])
                      if re.search(path_pattern, urlparse(u).path, re.I)]
    return list(dict.fromkeys(pages))


def whose_page(same_name, text):
    """Which of the people with this name a profile page is about, or None. The directory profile it links to
    decides (two people of one name); then the department it mentions; a name alone only when it is unique."""
    linked = {n.upper() for n in re.findall(r'directory/profile/?\?u=([A-Za-z0-9]+)', text)}
    ids = [({p['netid']} | {netid_of(u) for u in p['profiles']}) - {''} for p in same_name]
    hit = [p for p, mine in zip(same_name, ids) if mine & linked]
    if hit:
        return hit[0] if len(hit) == 1 else None
    if len(same_name) == 1:
        return None if linked and ids[0] else same_name[0]  # it links to somebody else's record
    body = asc(re.sub(r'<[^>]+>', ' ', text))
    hit = [p for p in same_name if any(asc(d) in body for d in p['depts'])]
    return hit[0] if len(hit) == 1 else None


def own_bio_pages(ctx, name, pages):
    """Profile pages the atlas does not point to, matched to one person by the name in the page title."""
    names = defaultdict(list)
    for person in ctx.people:
        t = toks(person['name'])
        if len(t) > 1:
            names[t[0], t[-1]].append(person)
    known = {url_key(u) for p in ctx.people for u in p['profiles']}
    pages = [u for u in pages if url_key(u) not in known]
    ctx.fetch.get_all(pages)
    found, holders = [], defaultdict(set)
    for page in pages:
        rec = ctx.fetch.get(page)
        if not ok(rec):
            continue
        heading = re.search(r'<title[^>]*>(.*?)</title>', rec['text'], re.S | re.I)
        t = toks(re.split(r'[|,]| - ', heading[1].strip())[0]) if heading else []
        person = whose_page(names.get((t[0], t[-1]), []) if len(t) > 1 else [], rec['text'])
        if person is None:
            continue
        for url, label in anchors(rec['text'], rec.get('final_url') or page):
            holders[url].add(person['id'])
            found.append((person, page, url, label))
    yield from page_candidates(name, found, holders)


@source('winship')
def winship(ctx):
    """Winship profiles, including the "Related Links" sidebar (anchors() keeps <aside>)."""
    pages = sitemap_profiles(ctx, ['https://winshipcancer.emory.edu/sitemap.xml'], r'^/profiles/[^/]+\.php$')
    yield from own_bio_pages(ctx, 'winship', pages)


@source('college_bios')
def college_bios(ctx):
    pages = []
    for host in ('biology', 'physics', 'psychology'):  # their sitemaps do not list people; the people index does
        index = f'https://{host}.emory.edu/people/index.html'
        rec = ctx.fetch.get(index, fresh=True)
        if ok(rec):
            pages += [u for u, _ in anchors(rec['text'], index) if re.search(r'/people/(bios|faculty)/.+\.html$', u)
                      and not u.endswith('index.html')]
    yield from own_bio_pages(ctx, 'college_bios', list(dict.fromkeys(pages)))


_MED = 'https://med.emory.edu/departments/'
LAB_INDEXES = {  # department lab index -> pattern over the person's department names
    _MED + 'biochemistry/research-labs/index.html': 'biochem',
    _MED + 'cell-biology/labs/index.html': 'cell',
    _MED + 'microbiology-immunology/research/labs/index.html': 'microbio|vaccine',
    _MED + 'pharmacology-chemical-biology/labs/index.html': 'pharmacol',
    _MED + 'neurology/research/laboratories/index.html': 'neurolog',
    _MED + 'hematology-medical-oncology/research/laboratories/index.html': 'hematol|medicine',
    _MED + 'pediatrics/research/labs/index.html': 'pediatr|aflac',
    _MED + 'urology/research/laboratories/index.html': 'urolog',
    _MED + 'radiology/research/research-labs/index.html': 'radiolog',
    _MED + 'radiation-oncology/research-laboratories/index.html': 'radiation',
    _MED + 'dermatology/research/research-labs/index.html': 'dermatol',
    'https://psychology.emory.edu/research/research-labs.html': 'psycholog',
    'https://biology.emory.edu/research/index.html': 'biolog',
    'https://chemistry.emory.edu/research/index.html': 'chemistr',
    'https://physics.emory.edu/research/index.html': 'physic',
    'https://nbb.emory.edu/research/index.html': 'neuroscience|behav',
    'https://computerscience.emory.edu/research/index.html': 'computer',
}


@source('lab_index')
def lab_index(ctx):
    ctx.fetch.get_all(list(LAB_INDEXES))
    for index, pattern in LAB_INDEXES.items():
        rec = ctx.fetch.get(index)
        if not ok(rec):
            continue
        pool = defaultdict(list)
        for person in ctx.people:
            t = toks(person['name'])
            if len(t) > 1 and re.search(pattern, ' '.join(person['depts']), re.I):
                pool[t[-1]].append(person)
        for url, label in anchors(rec['text'], rec.get('final_url') or index):
            p = urlparse(url)
            tail = re.sub(r'/(?:labs?|research-labs|research-laboratories|laboratories)/', '/', p.path)
            if url_key(url) == url_key(index) or not (LAB_WORD.search(label) or re.search(r'lab|group', p.netloc + tail, re.I)):
                continue
            words = set(re.split(r'[^a-z]+', asc(label + ' ' + p.netloc + p.path)))
            words |= {w[:-3] for w in words if w.endswith('lab')}
            for last in words & set(pool):
                if len(pool[last]) == 1:
                    yield Candidate(pool[last][0]['id'], url, 'lab_index', label, own=False, listed=True)


def orcid_inputs(ctx):
    """(confirmed id table, record cache): the ORCID pull already on disk. Nothing is requested from ORCID."""
    repo = ctx.repo
    for root in [repo, *sorted(repo.glob('.claude/worktrees/*'))]:
        table, cache = root / 'data/orcid/orcid.csv', root / 'pipeline/out/orcid/api_cache'
        if table.is_file() and cache.is_dir():
            return table, cache
    return None, None


@source('orcid')
def orcid(ctx):
    """Researcher URLs people entered on their own ORCID record (iDs with status "confirmed" only)."""
    table, cache = orcid_inputs(ctx)
    if not table:
        print('orcid: no cached records; skipped', flush=True)
        return
    with open(table, encoding='utf-8-sig', newline='') as handle:
        rows = [r for r in csv.DictReader(handle) if r['status'] == 'confirmed']
    names = name_index(ctx.people)
    people = {}
    for r in rows:
        t = toks(r['name'])
        person = names.get((t[0], t[-1])) if len(t) > 1 else None
        if person:
            people[r['orcid']] = person
    for path in cache.glob('*/*.json.gz'):
        with gzip.open(path, 'rt', encoding='utf-8') as handle:
            rec = json.load(handle)
        m = re.search(r'/([\dX-]{19})/record$', rec.get('url', ''))
        if not m or m[1] not in people or not isinstance(rec.get('body'), (dict, str)):
            continue
        body = json.loads(rec['body']) if isinstance(rec['body'], str) and rec['body'] else rec['body']
        urls = (((body or {}).get('person') or {}).get('researcher-urls') or {}).get('researcher-url') or []
        for u in urls:
            url, label = clean(((u.get('url') or {}).get('value'))), str(u.get('url-name') or '')
            if url and plausible(url, label, toks(people[m[1]]['name'])[-1]):
                yield Candidate(people[m[1]]['id'], url, 'orcid', label,
                                declared=says_their_lab(label, people[m[1]]) or bool(LAB_WORD.search(label)))
