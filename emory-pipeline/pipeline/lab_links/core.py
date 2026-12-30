"""Shared evidence format, polite cached fetching and the ownership rules."""
from __future__ import annotations

import gzip
import hashlib
import json
import re
import threading
import time
import unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

AGENT = 'LabAtlas'
API = 'https://api.app.emory.edu/api/user/'
# 403/429 and 202 (bot challenge) mean "no": the whole host is left alone for the rest of the run.
REFUSED = (202, 403, 429)
CHALLENGE = re.compile(r'captcha|just a moment|verify you are (a )?human', re.I)
EMAIL = re.compile(r'([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})')

LAB_WORD = re.compile(r'\blabs?\b|laborator|research group', re.I)
NOT_A_LAB_WORD = re.compile(r'collab|palabra|alabama|elabor|label|syllab|available|labor(?!ator)', re.I)
NOT_LAB = re.compile(r'researchgate|scholar\.google|orcid\.org|linkedin|doi\.org|ncbi\.nlm|pubmed|twitter|//x\.com|'
                     r'facebook|instagram|youtube|doximity|healthgrades|webmd|vitals\.com|bit\.ly|grantome|'
                     r'reporter\.nih|publons|loop\.frontiersin|wikipedia|amazon\.|/news/|/stories/|\.pdf$|'
                     r'directory/profile|/providers|choa\.org/doctors|/faculty-staff/|labcorp|emorymedicallab|'
                     r'bsky\.app|tinyurl|hachettebookgroup|press\.|press\.com|/books?/|/titles/|journals|/articles?/|'
                     r'sagepub|wiley|dukeupress|science\.org|tandfonline|springer|academia\.edu|medium\.com|'
                     r'economist\.com|newsweek|nytimes|forbes\.com|clinical-?lab|labor(?:-|_)|collaborat|'
                     r'/profiles?/|/people/(?:faculty|bios)/|clinicaltrials\.gov|/(?:primary-)?faculty/|[-/]team/|/care-and-services/|'
                     r'/research-areas/|/bio-\d|expertfile\.com', re.I)
# Emory front doors: a path that does not say "lab" or "group" there is a unit page, not a lab.
GENERAL_HOSTS = {'emory.edu', 'med.emory.edu', 'sph.emory.edu', 'college.emory.edu', 'winshipcancer.emory.edu',
                 'nursing.emory.edu', 'emoryhealthcare.org', 'choa.org', 'pedsresearch.org'}
SUFFIX = {'jr', 'sr', 'ii', 'iii', 'iv', 'md', 'phd', 'do', 'dr', 'mph', 'ms', 'mba', 'rn'}
PI_WORDS = (r'(?:principal investigator|lab(?:oratory)? (?:director|head|chief)|(?:director|head) of the lab(?:oratory)?|'
            r'(?:lab|group|laboratory) (?:is )?(?:led|directed|headed) by|\bP\.?I\.?\b(?=\s*[:,-]))')


def asc(s):
    return unicodedata.normalize('NFKD', str(s or '')).encode('ascii', 'ignore').decode().lower()


def toks(name):
    return [t for t in re.split(r'[^a-z]+', asc(name)) if t and t not in SUFFIX]


def url_key(url):
    """One key for http/https, www, index pages, :443 and WordPress ?p= variants."""
    u = re.sub(r'\?p=.*$', '', str(url or '').strip().lower())
    u = re.sub(r'^https?://(www\.)?', '', u).replace(':443', '')
    return re.sub(r'/?(index\.(html?|php)|home)?/?$', '', u)


@dataclass(frozen=True)
class Candidate:
    """What every source yields. own=True: found on a record belonging to that person."""
    pid: int
    url: str
    source: str
    label: str = ''       # link text, or the words before the address
    own: bool = True
    declared: bool = False  # the person's own record calls it their lab
    listed: bool = False    # a department lab index lists it under their surname (unique in that department)


# ---------- fetching ----------
class Fetcher:
    def __init__(self, cache, read_only=(), offline=False, delay=1.0):
        self.cache, self.read_only = Path(cache), [Path(p) for p in read_only]
        self.offline, self.delay, self.today = offline, delay, time.strftime('%Y-%m-%d')
        self.cache.mkdir(parents=True, exist_ok=True)
        self.locks, self.last = defaultdict(threading.Lock), defaultdict(float)
        self.blocked, self.robots, self.requests = {}, {}, Counter()

    @staticmethod
    def name(url):
        return hashlib.sha1(url.encode()).hexdigest() + '.json.gz'

    def cached(self, url):
        for folder in (self.cache, *self.read_only):
            try:
                with gzip.open(folder / self.name(url), 'rt', encoding='utf-8') as handle:
                    return json.load(handle)
            except (OSError, ValueError, EOFError):
                continue
        return None

    def allowed(self, url):
        p = urlparse(url)
        host = p.netloc.lower()
        if host not in self.robots:
            import requests
            parser = RobotFileParser()
            try:
                r = requests.get(f'{p.scheme}://{host}/robots.txt', headers={'User-Agent': AGENT}, timeout=15)
                if r.status_code in REFUSED:
                    self.blocked[host] = r.status_code
                parser.parse(r.text.splitlines() if r.status_code == 200 else [])
            except (requests.RequestException, UnicodeError, ValueError):
                parser.parse([])
            self.robots[host] = parser
            time.sleep(self.delay)
        return self.robots[host].can_fetch(AGENT, url)

    def get(self, url, fresh=False):
        """Cached record; fresh=True wants one dated today. None when nothing may be fetched."""
        hit = self.cached(url)
        if hit and (not fresh or hit.get('fetched') == self.today):
            return hit
        host = urlparse(url).netloc.lower()
        if self.offline or not host:
            return hit
        with self.locks[host]:
            if host in self.blocked:
                return hit
            if not self.allowed(url) or host in self.blocked:
                return hit or {'status': 'robots', 'text': ''}
            import requests
            time.sleep(max(0, self.delay - (time.time() - self.last[host])))
            rec = {'url': url, 'fetched': self.today}
            try:
                with requests.get(url, headers={'User-Agent': AGENT}, timeout=20, stream=True) as r:
                    ctype = r.headers.get('content-type', '')
                    body = b''
                    feed = url.split('?')[0].endswith(('.json', '.xml'))
                    if re.search('html|json|text|xml', ctype):
                        for chunk in r.iter_content(65536):
                            body += chunk
                            if len(body) > (30_000_000 if feed else 1_500_000):
                                break
                    charset = r.encoding if r.encoding and 'charset' in ctype.lower() else 'utf-8'
                    text = body.decode(charset, 'replace')
                    if url.startswith(API):
                        text = scrub_api(text)
                    text = EMAIL.sub(lambda m: m[1] + '@' if m[2].lower() == 'emory.edu' else '', text) if feed else text
                    rec.update(status=r.status_code, final_url=r.url, ctype=ctype, text=text)
            except (requests.RequestException, UnicodeError, LookupError) as error:
                rec.update(status=-1, final_url='', ctype='', text='', error=type(error).__name__)
            self.last[host] = time.time()
            self.requests[host] += 1
            if rec['status'] == 200 and len(rec['text']) < 8000 and CHALLENGE.search(rec['text']):
                rec['status'] = 'captcha'
            if rec['status'] in REFUSED or rec['status'] == 'captcha':
                self.blocked[host] = rec['status']
        with gzip.open(self.cache / self.name(url), 'wt', encoding='utf-8') as handle:
            json.dump(rec, handle)
        return rec

    def get_all(self, urls, fresh=False):
        by_host = defaultdict(list)
        for u in dict.fromkeys(urls):
            by_host[urlparse(u).netloc.lower()].append(u)
        if sum(map(len, by_host.values())) < 10:  # single follow-up pages: no progress line
            for group in by_host.values():
                for u in group:
                    self.get(u, fresh)
            return
        print('fetching up to', sum(map(len, by_host.values())), 'urls on', len(by_host), 'hosts', flush=True)
        with ThreadPoolExecutor(max_workers=16) as pool:
            list(pool.map(lambda group: [self.get(u, fresh) for u in group], by_host.values()))


def scrub_api(text):
    try:
        data = json.loads(text)
    except ValueError:
        return text
    for rec in data if isinstance(data, list) else [data]:
        if isinstance(rec, dict):
            for key in ('userPhoto', 'eMail', 'workTelephone', 'addresses'):
                rec.pop(key, None)
            (rec.get('userRecord') or {}).pop('userAddresses', None)
    return json.dumps(data)


def ok(rec):
    return bool(rec) and str(rec.get('status')) == '200' and bool(rec.get('text'))


def read_target(text):
    """(head, body): title, h1 and site name; then visible text. Both ASCII, case kept."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(text, 'lxml')
    head = [soup.title.get_text(' ', strip=True) if soup.title else '']
    head += [h.get_text(' ', strip=True) for h in soup.find_all('h1')[:2]]
    head += [m.get('content', '') for m in soup.find_all('meta')
             if m.get('name', m.get('property', '')) in ('og:title', 'og:site_name')]
    for x in soup(['script', 'style', 'noscript']):
        x.decompose()

    def plain(s):
        return unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    return (plain(' | '.join(head)), plain(re.sub(r'\s+', ' ', soup.get_text(' '))[:200000]))


# ---------- ownership rules ----------
def quote(text, match):
    return text[max(0, match.start() - 50):match.end() + 50].strip()[:160]


def squash(url):
    p = urlparse(url)
    return re.sub(r'[^a-z/.]', '', asc(p.netloc + p.path))


def surname_in_url(url, last):
    """The address itself names their lab: smithlab.org, /smith-lab/, /labs/smith-jane/."""
    if len(last) < 2:
        return False
    s = squash(url)
    if re.search(r'%s(?:s)?(?:research)?lab|lab(?:oratory)?(?:of)?%s' % (last, last), s):
        return True
    return re.search(r'/(?:labs?|researchlabs|researchlaboratories|laboratories|researchgroup)/[a-z]*%s' % last,
                     s) is not None and len(last) > 3


def other_surname_lab(head, url, mine, surnames):
    """Another atlas surname presented as the lab's name ("Jones Lab", "deanjoneslab")."""
    for m in re.finditer(r'\b([A-Za-z][a-z]{2,})(?:\'s)?\s+(?:Research\s+)?(?:Lab|LAB|lab|Laboratory)\b', head):
        word = m[1].lower()
        if word in surnames and word not in mine:
            return word
    for segment in re.split(r'[/.]', squash(url)):
        m = re.fullmatch(r'([a-z]{3,}?)(?:research)?lab(?:oratory)?', segment)
        if m and m[1] in surnames and m[1] not in mine:
            return m[1]
    return ''


def judge(cand, name, head, body, final_url, surnames):
    """(accepted, rule, evidence quote). surnames: Counter of atlas last names."""
    t = toks(name)
    if len(t) < 2:
        return False, 'name too short to check', ''
    first, last = t[0], t[-1]
    # hyphenated surnames: the lab may go by either part
    parts = [w for w in re.split(r'[^a-z]+', asc(str(name).split()[-1])) if len(w) > 2]
    if len(parts) > 1:
        last = next((w for w in parts if re.search(r'\b%s(?:\b|(?=lab))|%slab' % (w, w), (head + ' ' + cand.url).lower())), last)
    for url in (cand.url, final_url or cand.url):
        if NOT_LAB.search(url):
            return False, 'not a lab site (social, database, news or profile page)', ''
    p = urlparse(final_url or cand.url)
    host = p.netloc.lower().replace('www.', '').replace(':443', '')
    if host in GENERAL_HOSTS and not re.search(r'lab|group', NOT_A_LAB_WORD.sub(' ', p.path), re.I):
        return False, 'general or unit page', ''
    if re.search(r'login|signin|sso\.|shibboleth', final_url or '', re.I):
        return False, 'login wall', ''
    low_head, low_body = head.lower(), body.lower()
    address = NOT_A_LAB_WORD.sub(' ', p.netloc + p.path)
    says_lab = (LAB_WORD.search(cand.label if cand.source != 'bios' else '') or re.search(r'lab|research-?group', address, re.I)
                or LAB_WORD.search(head) or re.search(r'\b%s\b[^|]{0,20}\bgroup\b' % last, low_head))
    if not says_lab:
        return False, 'does not read as a lab site', ''
    if not re.search(r'\b%s(?:\b|(?=lab))' % last, low_head + ' ' + low_body):
        return False, 'page does not name them', ''
    person = r'\b%s\b(?:\s+[a-z]\b\.?|\s+\([a-z]+\)){0,2}\s+(?:[a-z]+[ -])?%s\b' % (first, last)
    full = re.search(person, low_head + ' | ' + low_body) if len(first) > 1 else None
    if not cand.own:
        # A department's own lab index naming them is the second witness a page title otherwise has to give.
        lead = cand.listed and (surname_in_url(final_url or cand.url, last) or
                                re.search(r'\b%s(?:\'s)?\s+(?:research\s+)?(?:lab\b|laboratory|group\b)' % last, low_head))
        if not full or not (lead or re.search(person, low_head) or _pi_line(person, low_body)):
            return False, 'full name not in title or PI statement', ''
    titled = re.search(r'\b%s(?:\'s|s\')?(?:\s*[-/&]\s*[a-z]+)?\s+(?:research\s+)?(?:lab\b|laboratory|research group|group\b)|'
                       r'\b(?:lab|laboratory) of (?:dr\.? )?(?:[a-z]+\.? ){0,2}%s\b|\b%slab\b' % (last, last, last), low_head)
    pi = _pi_line(person, low_body) or re.search(
        r'\bdr\.? (?:[a-z]+\.? )?%s\'s (?:research )?(?:lab|laboratory|group)' % last, low_body)
    by_url = surname_in_url(final_url or cand.url, last)
    other = other_surname_lab(head, final_url or cand.url, set(t), surnames)
    if other and not (pi or titled):
        return False, 'names another person\'s lab (%s)' % other, ''
    # A surname shared by several atlas people needs a sign of which one; their own record calling it theirs is one.
    named = full or surnames[last] == 1 or cand.declared and cand.own or (len(first) > 1 and re.search(
        r'\b%s\b|\b(?:dr|prof)\.? %s\b' % (first, last), low_head + ' ' + low_body))
    if (titled or by_url) and named:
        m = titled or full
        return True, 'their name is the lab name' if titled else 'their surname is in the lab address', \
            quote(low_head if titled else low_body, m) if m else (final_url or cand.url)
    if pi:
        return True, 'page names them as PI', quote(low_body, pi)
    if cand.declared and full:
        stated = re.search(PI_WORDS + r'\W{0,3}(?:dr\.? )?[a-z]+ [a-z]', low_body)
        if stated and last not in low_body[stated.start():stated.end() + 40]:
            return False, 'page states another PI', ''
        if not (re.search(r'lab|group|research', address, re.I) or LAB_WORD.search(head)):
            return False, 'the page itself does not read as a lab', ''
        return True, 'own record calls it their lab; page names them', quote(low_body + ' ' + low_head, full)
    return False, 'named on the page, but nothing shows they lead it (possible member)', ''


def _pi_line(person, body):
    """PI wording right next to their full name, with no sentence break between."""
    title = r'(?:,? (?:ph\.?d|m\.?d|dr\.?p\.?h|sc\.?d|mph|ms|msc|rn|faan|do)\.?)*'
    return (re.search(person + title + r'[^.|]{0,40}?' + PI_WORDS, body, re.I)
            or re.search(PI_WORDS + r'[\s:,-]{0,4}(?:is )?(?:dr\.? )?' + person, body, re.I))
