"""Page reading, target selection, polite fetching and name rules."""
from __future__ import annotations

import gzip
import hashlib
import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

AGENT = 'LabAtlas'
MD_DEGREE = re.compile(r'(?<![A-Za-z])(M\.?D\.?|D\.?O\.?|MBBS|MBChB|MBBCh|MB ?BCh)(?![A-Za-z])')
RESEARCH_DEGREE = re.compile(r'Ph\.?D|ScD|DrPH|PsyD|DVM|DPT|DNP|PharmD|DDS|DMD')
CLINICAL_DEPTS = re.compile(
    r'^(Ophthalmology|Radiology|Medicine$|Neurology|Pathology|Family|Surgery|Psychiatry|Otolaryngology|Emergency'
    r'|Neurosurgery|Pediatrics|Rehabilitation|Radiation Oncology|Hematology|Orthop|Anesthesiology|Dermatology'
    r'|Gynecology|Cardiology|Urology|SOM: Medicine|SOM: Surgery|SOM: Peds|SOMPI)')


def read_block(html, name, required=True):
    found = re.search(r'<script id="%s" type="application/json">(.*?)</script>' % name, html, re.S)
    if not found:
        if required:
            raise ValueError(f'page has no {name} block')
        return {}
    return json.loads(found[1])


def fold(text):
    """Lower-case ASCII words of a name; hyphens split, apostrophes vanish."""
    ascii_text = unicodedata.normalize('NFKD', str(text or '')).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z ]', ' ', ascii_text.lower().replace("'", '')).split()


def name_parts(name):
    words = [w for w in fold(re.split(r',', str(name))[0]) if w not in ('jr', 'sr', 'ii', 'iii', 'iv', 'md', 'phd')]
    return (words[0], words[-1], words[1:-1]) if len(words) > 1 else ('', '', [])


def same_name(a, b):
    """First and last names equal and middle initials, where both give one, not in conflict."""
    first_a, last_a, mid_a = name_parts(a)
    first_b, last_b, mid_b = name_parts(b)
    if not last_a or first_a != first_b or last_a != last_b:
        return False
    return not (mid_a and mid_b) or mid_a[0][0] == mid_b[0][0]


def netid_of(*urls):
    for url in urls:
        found = re.search(r'med\.emory\.edu/directory/(?:faculty-)?profiles?/(?:index\.html)?\?u=([A-Za-z0-9_]+)', str(url or ''))
        if found:
            return found[1].upper()
    return ''


def people(html):
    data = read_block(html, 'atlasdata')
    links = read_block(html, 'atlaslinks').get('people', [])
    phys = read_block(html, 'atlasphys', False).get('people', [])
    out = []
    for i, p in enumerate(data['pis']):
        link = (links[i] if i < len(links) else None) or {}
        md = (phys[i] if i < len(phys) else None) or {}
        out.append({'id': i, 'name': p['n'], 'email': str(p.get('e') or '').lower(), 'degrees': p.get('g') or '',
                    'netid': netid_of(p.get('u'), link.get('fu')),
                    'depts': [data['depts'][d]['n'] for d in p.get('d') or []],
                    'has_profile': bool(md.get('pu') or md.get('pd') or link.get('fd') or p.get('b')),
                    'phys': md.get('c') or ''})
    return out


def kind(person):
    """'physician' (medical degree or clinical entry), 'possible' (clinical department, degree unknown) or ''."""
    if MD_DEGREE.search(person['degrees']) or person['phys']:
        return 'physician'
    if not RESEARCH_DEGREE.search(person['degrees']) and any(CLINICAL_DEPTS.search(d) for d in person['depts']):
        return 'possible'
    return ''


def targets(everyone):
    return [dict(p, kind=kind(p)) for p in everyone if kind(p) and not p['has_profile']]


class Blocked(Exception):
    pass


class Fetcher:
    """One request at a time per run, cached on disk; a host that refuses is not asked again."""

    def __init__(self, cache, offline=False, delay=0.35):
        self.cache, self.offline, self.delay = cache, offline, delay
        self.blocked, self.requests = {}, 0
        cache.mkdir(parents=True, exist_ok=True)

    def get(self, url):
        saved = self.cache / (hashlib.sha1(url.encode()).hexdigest() + '.gz')
        if saved.exists():
            return gzip.decompress(saved.read_bytes()).decode('utf-8', 'replace')
        host = urllib.parse.urlsplit(url).netloc
        if self.offline or host in self.blocked:
            return None
        for attempt in range(3):
            time.sleep((1.0 if host.endswith('emoryhealthcare.org') else self.delay) + attempt * 4)
            self.requests += 1
            try:
                request = urllib.request.Request(url, headers={'User-Agent': AGENT})
                with urllib.request.urlopen(request, timeout=40) as response:
                    text = response.read().decode('utf-8', 'replace')
                saved.write_bytes(gzip.compress(text.encode('utf-8')))
                return text
            except urllib.error.HTTPError as error:
                if error.code in (401, 403, 429):
                    self.blocked[host] = error.code
                    return None
                if error.code == 404:
                    return None
            except OSError:
                continue
        return None
