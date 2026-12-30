"""python -m lab_links --page atlas.html --out DIR [--offline] [--only a,b]   (run from pipeline/)

Writes DIR/candidates.csv (every candidate, rule and evidence quote), DIR/new_links.csv (accepted links the
page does not have yet) and DIR/summary.json. The page is only read.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path

from .core import NOT_LAB, Fetcher, judge, ok, read_target, toks, url_key
from .sources import SOURCES, Context, anchors

BASE = Path(__file__).resolve().parent.parent
OLD_CACHES = [BASE.parent / 'artifacts/v163_lab_links/cache', BASE.parent / 'data/links/cache',
              BASE / 'local_collectors/links_v97/cache']
SUBPAGE = re.compile(r'/(?:people|lab-members|members|team|positions|publications|bio)(?:\.html?)?/?$', re.I)
FIELDS = ['id', 'name', 'netid', 'url', 'source', 'label', 'verdict', 'rule', 'evidence', 'checked']
PREFERENCE = ['directory_record', 'gdbbs', 'profile_page', 'winship', 'college_bios', 'bios', 'orcid', 'lab_index', 'lab_pages']


def load_page(path):
    text = Path(path).read_text(encoding='utf-8')

    def block(name, required=True):
        m = re.search(r'<script id="%s" type="application/json">(.*?)</script>' % name, text, re.S)
        if not m and required:
            raise ValueError(f'page has no {name} block')
        return json.loads(m[1]) if m else {}
    data = block('atlasdata')
    links, phys = block('atlaslinks', False).get('people', []), block('atlasphys', False).get('people', [])
    people = []
    for i, p in enumerate(data['pis']):
        link = (links[i] if i < len(links) else None) or {}
        md = (phys[i] if i < len(phys) else None) or {}
        profiles = [u for u in dict.fromkeys([link.get('fu'), p.get('u'), md.get('pu')]) if u]
        netid = str(p.get('e') or '').split('@')[0].upper() if str(p.get('e') or '').endswith('@emory.edu') else ''
        people.append({'id': i, 'name': p['n'], 'netid': netid, 'profiles': profiles, 'links': p.get('lu') or [],
                       'bios': [b for b in (link.get('fd'), md.get('pd')) if b],
                       'depts': [data['depts'][d]['n'] for d in p.get('d') or []]})
    return people


def people_pages(rec, url):
    base = rec.get('final_url') or url
    root = base.rsplit('/', 1)[0]
    found = [u for u, label in anchors(rec['text'], base)
             if u.startswith(root) and url_key(u) != url_key(base) and
             re.search(r'\b(people|team|members?|about|principal investigator|pi|meet)\b', label, re.I)
             and not label.startswith('in text:')]
    return list(dict.fromkeys(found))[:3]


def decide(cands, people, fetch, surnames):
    """One row per distinct (person, address); targets are re-requested before acceptance."""
    rows, seen = [], {}
    for c in sorted(cands, key=lambda c: (c.pid, PREFERENCE.index(c.source) if c.source in PREFERENCE else 9,
                                          not c.declared, c.url)):
        key = (c.pid, url_key(c.url))
        if key in seen and seen[key]['verdict'] == 'accept':
            continue
        person = people[c.pid]
        rec = fetch.get(c.url)
        if not rec:
            verdict = (False, 'not fetched (offline or host refused)', '')
        elif not ok(rec):
            verdict = (False, 'unreachable (%s)' % rec.get('status'), '')
        else:
            head, body = read_target(rec['text'])
            verdict = judge(c, person['name'], head, body, rec.get('final_url'), surnames)
            if c.own and verdict[1].startswith(('page does not name', 'named on the page')):
                # a lab's home page often leaves the PI to its people or about page
                more = people_pages(rec, c.url)
                fetch.get_all(more)
                extra = [read_target(r['text'])[1] for r in map(fetch.get, more) if ok(r)]
                if extra:
                    verdict = judge(c, person['name'], head, ' | '.join([body, *extra]), rec.get('final_url'), surnames)
        url = c.url
        top = SUBPAGE.sub('/', c.url)
        if verdict[0] and top != c.url:  # keep the lab's front page, not its people or positions page
            front = fetch.get(top)
            if ok(front) and judge(replace(c, url=top), person['name'], *read_target(front['text']),
                                   front.get('final_url'), surnames)[0]:
                url, rec = top, front
        final = (rec or {}).get('final_url') or ''
        if verdict[0] and final and url_key(final) != url_key(url):
            url = final  # moved: store where it really is
        row = dict(id=c.pid, name=person['name'], netid=person['netid'], url=re.sub(r'\?p=\d+$', '', url),
                   source=c.source, label=c.label[:80], verdict='accept' if verdict[0] else 'reject',
                   rule=verdict[1], evidence=verdict[2], checked=(rec or {}).get('fetched', ''), own=c.own)
        seen[key] = row
        rows.append(row)
    return rows


def drop_shared(rows):
    """One address for several people needs its own naming evidence for each; else it is a group page."""
    holders = defaultdict(set)
    for r in rows:
        if r['verdict'] == 'accept':
            holders[url_key(r['url'])].add(r['id'])
    for r in rows:
        if r['verdict'] == 'accept':
            n = len(holders[url_key(r['url'])])
            if n > 2 or (n == 2 and r['rule'].startswith('own record')):
                r.update(verdict='reject', rule=f'one page claimed by {n} people without PI evidence')


def new_links(rows, people):
    """Accepted links not on the page yet, at most two per person in total."""
    have = {p['id']: [url_key(u) for u in p['links']] for p in people}
    out = []
    for r in rows:
        key = url_key(r['url'])
        if r['verdict'] == 'accept' and key not in have[r['id']] and len(have[r['id']]) < 2:
            have[r['id']].append(key)
            out.append(r)
    return out


def write(path, rows):
    with open(path, 'w', newline='', encoding='utf-8') as handle:
        w = csv.DictWriter(handle, FIELDS, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


def run(page, out, offline=False, only=None, cache=None, sitemap=None):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    people = load_page(page)
    fetch = Fetcher(cache or BASE / 'cache/lab_links', OLD_CACHES, offline)
    ctx = Context(people, fetch, Path(sitemap) if sitemap else BASE.parent / 'data/links/sitemap_urls.txt', BASE.parent)
    names = only or list(SOURCES)
    cands = []
    for name in names:
        found = list(dict.fromkeys(SOURCES[name](ctx)))
        print(name, len(found), 'candidates', flush=True)
        cands += found
    surnames = Counter(toks(p['name'])[-1] for p in people if toks(p['name']))
    cands = [c for c in cands if not NOT_LAB.search(c.url)]
    fetch.get_all([c.url for c in cands])
    first = decide(cands, people, fetch, surnames)
    fetch.get_all([r['url'] for r in first if r['verdict'] == 'accept'], fresh=True)
    rows = decide(cands, people, fetch, surnames)
    drop_shared(rows)
    fresh = new_links(rows, people)
    write(out / 'candidates.csv', rows)
    write(out / 'new_links.csv', fresh)
    before = {p['id'] for p in people if p['links']}
    summary = dict(people_before=len(before), new_links=len(fresh), new_people=len({r['id'] for r in fresh} - before),
                   people_after=len(before | {r['id'] for r in fresh}),
                   new_by_source=Counter(r['source'] for r in fresh), new_by_rule=Counter(r['rule'] for r in fresh),
                   rejected=Counter(re.sub(r' \(.*?\)$', '', r['rule']) for r in rows if r['verdict'] == 'reject'),
                   refused_hosts=fetch.blocked, requests=sum(fetch.requests.values()),
                   no_profile_url=sum(not p['profiles'] for p in people))
    (out / 'summary.json').write_text(json.dumps(summary, indent=1), encoding='utf-8')
    print(json.dumps(summary, indent=1), flush=True)
    return summary


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--page', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--offline', action='store_true')
    ap.add_argument('--only', help='comma-separated: ' + ', '.join(SOURCES))
    ap.add_argument('--cache')
    ap.add_argument('--sitemap')
    a = ap.parse_args(argv)
    only = a.only.split(',') if a.only else None
    if only and set(only) - set(SOURCES):
        ap.error('unknown source; choose from ' + ', '.join(SOURCES))
    run(a.page, a.out, a.offline, only, a.cache, a.sitemap)


if __name__ == '__main__':
    main()
