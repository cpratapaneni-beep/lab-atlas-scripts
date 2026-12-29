"""Audit the lab-site links (atlasdata.pis[i].lu) of a built Atlas page. Read only.

usage: python -B audit_lab_links.py <atlas_page.html> <out_dir>

Writes out_dir/links.csv (one row per person-link, with flags) and out_dir/summary.json.
GET only, user agent "LabAtlas", one request per second per host. A 403/429/202 answer is
reported as "blocked" (not verifiable), never worked around. Scholar and ForagerOne are never requested.
"""
import csv, html as H, json, re, sys, time, unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

UA = {'User-Agent': 'LabAtlas'}
SKIP = re.compile(r'scholar\.google|foragerone', re.I)
SOFT404 = re.compile(r'page (not|cannot be|could not be) found|\b404\b|domain (is )?for sale|'
                     r'site (not found|can.t be reached|is no longer)|account suspended|under construction|coming soon', re.I)


def asc(s):
    return unicodedata.normalize('NFKD', str(s or '')).encode('ascii', 'ignore').decode().lower()


def toks(name):
    drop = {'jr', 'sr', 'ii', 'iii', 'iv', 'md', 'phd', 'dr', 'do'}
    return [t for t in re.split(r'[^a-z]+', asc(name)) if t and t not in drop]


def key(u):
    return re.sub(r'^https?://(www\.)?|/?(index\.(html?|php))?/?$', '', u.lower())


def get(url):
    r = {'url': url, 'status': -1, 'final': '', 'title': '', 'body': '', 'error': ''}
    if SKIP.search(url):
        r['error'] = 'skipped by rule'
        return r
    try:
        x = requests.get(url, headers=UA, timeout=25)
        r.update(status=x.status_code, final=x.url)
        if re.search('html|text', x.headers.get('content-type', '')):
            enc = x.encoding if 'charset' in x.headers.get('content-type', '').lower() else 'utf-8'
            s = BeautifulSoup(x.content[:1500000].decode(enc or 'utf-8', 'replace'), 'lxml')
            r['title'] = ' | '.join([s.title.get_text(' ', strip=True) if s.title else ''] +
                                    [h.get_text(' ', strip=True) for h in s.find_all('h1')[:2]])[:300]
            for t in s(['script', 'style', 'noscript']):
                t.decompose()
            r['body'] = re.sub(r'\s+', ' ', s.get_text(' '))[:150000]
    except (requests.RequestException, UnicodeError, LookupError) as e:
        r['error'] = type(e).__name__
    return r


def host_run(urls):
    out = []
    for u in urls:
        out.append(get(u))
        time.sleep(1.0)
    return out


def state(r):
    if r['error'] == 'skipped by rule':
        return 'skipped'
    if r['status'] in (202, 401, 403, 429, 999):
        return 'blocked'
    if r['status'] != 200:
        return 'broken'
    if SOFT404.search(r['title']):
        return 'soft404'
    if re.search(r'login|signin|sso\.|shibboleth', r['final'], re.I):
        return 'login_wall'
    return 'live'


def main(page, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    src = Path(page).read_text(encoding='utf-8')

    def block(i):
        return json.loads(re.search(r'<script id="%s"[^>]*>(.*?)</script>' % i, src, re.S)[1])
    data, health = block('atlasdata'), block('atlaslinkhealth')
    pis, depts = data['pis'], data['depts']
    rows = [(i, u) for i, p in enumerate(pis) for u in p.get('lu') or []]
    urls = list(dict.fromkeys(u for _, u in rows))
    hosts = defaultdict(list)
    for u in urls:
        hosts[urlparse(u).netloc.lower()].append(u)
    with ThreadPoolExecutor(max_workers=12) as ex:
        got = {r['url']: r for rs in ex.map(host_run, hosts.values()) for r in rs}
    # one retry for connection and server errors, so a passing glitch is not called broken
    for u, r in got.items():
        if (r['status'] == -1 or r['status'] >= 500) and r['error'] != 'skipped by rule':
            time.sleep(20)
            got[u] = get(u)

    owners = defaultdict(set)
    for i, u in rows:
        owners[key(u)].add(i)
    surnames = Counter(toks(p['n'])[-1] for p in pis if toks(p['n']))

    # two links of one person that end at the same page
    def dest(u):
        return key(re.sub(r'\?.*$', '', got[u]['final'] or u))
    dests = Counter((i, dest(u)) for i, u in rows)
    result = []
    for i, u in rows:
        p, r = pis[i], got[u]
        t = toks(p['n'])
        title, body = asc(r['title']), asc(r['body'])
        flags = []
        first, last = (t[0], t[-1]) if len(t) > 1 else ('', t[-1] if t else '')
        full = bool(first) and re.search(r'\b%s\b(?:\W+\w+\.?){0,2}?\W+%s\b|\b%s,\s*%s\b'
                                         % (first, last, last, first), title + ' ' + body) is not None
        last_in_title_url = last in title or last in asc(u)
        if state(r) == 'live':
            if not re.search(r'\b%s' % last, title + ' ' + body):
                flags.append('name_absent')
            elif not full:
                flags.append('full_name_absent')
            if not last_in_title_url:
                flags.append('not_named_after_them')
        path = urlparse(u).path.strip('/')
        host = urlparse(u).netloc.lower()
        if host.endswith('emory.edu') and re.sub(r'(index|home)\.(html?|php)$', '', path).strip('/') == '':
            flags.append('emory_site_root')
        if r['final'] and urlparse(r['final']).netloc.lower().replace('www.', '') != host.replace('www.', ''):
            flags.append('redirects_to_other_host')
        if r['final'] and path and not urlparse(r['final']).path.strip('/'):
            flags.append('redirects_to_home')
        if len(owners[key(u)]) > 1:
            flags.append('shared_by_%d' % len(owners[key(u)]))
        if dests[i, dest(u)] > 1:
            flags.append('same_page_twice')
        if u in health.get('dead', {}):
            flags.append('page_already_marks_dead')
        result.append(dict(id=i, name=p['n'], departments='; '.join(depts[d]['n'] for d in p.get('d') or []),
                           url=u, state=state(r), status=r['status'], error=r['error'], final_url=r['final'],
                           title=r['title'], flags=' '.join(flags), namesakes_by_surname=surnames[last]))
    with open(out / 'links.csv', 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, list(result[0]))
        w.writeheader()
        w.writerows(result)
    json.dump({u: dict(title=r['title'], body=r['body'][:20000], status=r['status'], final=r['final'])
               for u, r in got.items()}, open(out / 'pages_local_only.json', 'w', encoding='utf-8'))
    s = dict(records=len(pis), people_with_lab_link=sum(bool(p.get('lu')) for p in pis), links=len(rows),
             unique_urls=len(urls), checked=time.strftime('%Y-%m-%d'),
             state=Counter(x['state'] for x in result),
             flags=Counter(f for x in result for f in x['flags'].split()))
    json.dump(s, open(out / 'summary.json', 'w'), indent=1)
    print(json.dumps(s, indent=1))


if __name__ == '__main__':
    main(*sys.argv[1:])
