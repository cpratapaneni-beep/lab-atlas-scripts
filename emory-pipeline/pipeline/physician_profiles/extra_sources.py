"""Training history (residency, fellowship) and non-Medicare physicians from three more open sources.

python -m physician_profiles.extra_sources --page atlas.html --out DIR [--sources choa,emory_alumni]
    [--nppes-file npidata_pfile.csv] [--all-physicians] [--offline]   (run from pipeline/)

choa          Children's Healthcare of Atlanta provider pages (listed in its public sitemap).
emory_alumni  Emory School of Medicine resident, fellow and alumni pages (listed in its public sitemap).
nppes_file    The monthly NPPES file from https://download.cms.gov/nppes/NPI_Files.html, downloaded by
              hand. It covers physicians who never bill Medicare and is matched locally.

No person name or email leaves the machine: whole pages or files are read and matched here.
Writes DIR/extra_profiles.csv, DIR/extra_ambiguous.csv and DIR/extra_summary.json. The page is only read.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
import urllib.robotparser
import zipfile
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path

from .core import MD_DEGREE, Fetcher, fold, kind, name_parts, people, same_name
from .sources import EMORY_PLACE, PHYSICIAN_CODE, clean, specialty_fits

HERE = Path(__file__).resolve().parent
CHOA_SITEMAP = 'https://www.choa.org/childrens_sitemap.xml'
SOM_SITEMAP = 'https://med.emory.edu/pages-sitemap.xml'
TRAINEE_PAGE = re.compile(r'alumni|graduates|former-(fellows|residents)|/(residents|fellows|current-fellows|chiefs)\.html')
NOT_ROSTER = re.compile(r'/(labs?|news|giving|research-lab)[/-]|laboratory|newsletter|testimonial|award|lab-members')
CHILDRENS_PLACE = re.compile(r'CHILDREN.?S HEALTHCARE|2220 N(ORTH)? DRUID|2174 N(ORTH)? DRUID|35 JESSE HILL'
                             r'|1001 JOHNSON FERRY', re.I)
FIELDS = ['id', 'name', 'netid', 'departments', 'has_profile', 'source', 'degree', 'specialty', 'medical_school',
          'residency', 'fellowship', 'listing', 'npi', 'url', 'evidence']


def wanted(everyone, all_physicians=False):
    """(first, last) -> the one Atlas record to look for; names shared by two records are left out."""
    counts = Counter(name_parts(p['name'])[:2] for p in everyone)
    out = {}
    for person in everyone:
        key = name_parts(person['name'])[:2]
        if key[1] and counts[key] == 1 and kind(person) and (all_physicians or not person['has_profile']):
            out[key] = person
    return out


def allowed(url, fetch, rules):
    """True when the host's robots.txt lets this program read the address; unreadable rules mean no."""
    root = re.match(r'https://[^/]+', url)[0]
    if root not in rules:
        text = fetch.get(root + '/robots.txt')
        parser = None
        if text:
            parser = urllib.robotparser.RobotFileParser()
            parser.parse(text.lstrip('\ufeff').splitlines())
        rules[root] = parser
    return bool(rules[root]) and rules[root].can_fetch('LabAtlas', url)


def row_for(person, source, **values):
    return dict(values, id=person['id'], name=person['name'], netid=person['netid'],
                departments='; '.join(person['depts']), has_profile=person['has_profile'], source=source)


# ---------------------------------------------------------------- Children's Healthcare of Atlanta

def choa_fields(page):
    """Name shown, degree, specialty and training lists of one provider page."""
    title = re.search(r'<title>(.*?)\|', page, re.S)
    shown = clean(title[1]) if title else ''
    found = {'shown': shown}
    specialty = re.search(r'<h3>Primary Specialty</h3>\s*<p[^>]*>(.*?)</p>', page, re.S)
    found['specialty'] = clean(specialty[1]) if specialty else ''
    block = re.search(r'<h3>Education</h3>\s*<dl>(.*?)</dl>', page, re.S)
    label = ''
    lists = {}
    for tag, text in re.findall(r'<(dt|dd)[^>]*>(.*?)</\1>', block[1] if block else '', re.S):
        if tag == 'dt':
            label = clean(text).rstrip(':')
        else:
            lists.setdefault(label, []).append(clean(text))
    for name, key in (('Medical School', 'medical_school'), ('Residency', 'residency'), ('Fellowship', 'fellowship')):
        found[key] = '; '.join(dict.fromkeys(filter(None, lists.get(name, []))))
    degree = re.search(re.escape(shown) + r'\s*,\s*([A-Z][A-Za-z.]{1,6})', page) if shown else None
    found['degree'] = degree[1] if degree and MD_DEGREE.search(degree[1]) else ''
    return found


def choa(targets, fetch, rules):
    listing = fetch.get(CHOA_SITEMAP) or ''
    for url in re.findall(r'<loc>(https://www\.choa\.org/doctors/[^<]+)</loc>', listing):
        words = [w for w in url.rstrip('/').rsplit('/', 1)[1].split('-') if w.isalpha()]
        person = targets.get((words[0], words[-1])) if len(words) > 1 else None
        if not person or not allowed(url, fetch, rules):
            continue
        page = fetch.get(url)
        if not page:
            continue
        found = choa_fields(page)
        shown = found.pop('shown')
        if not same_name(shown, person['name']):
            continue
        # a children's hospital: any specialty listed there fits a Pediatrics appointment
        pediatric = any(re.search('Pediatric|Peds', d) for d in person['depts'])
        if pediatric or specialty_fits(person['depts'], found['specialty']):
            reason = 'Pediatrics appointment' if pediatric else 'specialty fits department'
            yield True, row_for(person, 'choa', url=url, evidence=f'same name, {reason}', **found)
        else:
            yield False, row_for(person, 'choa', url=url, evidence=f'specialty "{found["specialty"]}" does not fit')


# ---------------------------------------------------------------- Emory School of Medicine trainee lists

class Lines(HTMLParser):
    """Visible text of a page, one entry per block or line break."""
    BREAKS = {'br', 'p', 'li', 'td', 'tr', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'}
    HIDDEN = {'script', 'style', 'nav'}

    def __init__(self):
        super().__init__()
        self.parts, self.hidden = [], 0

    def handle_starttag(self, tag, attrs):
        self.hidden += tag in self.HIDDEN
        if tag in self.BREAKS:
            self.parts.append('\n')

    def handle_endtag(self, tag):
        self.hidden -= tag in self.HIDDEN and self.hidden > 0
        if tag in self.BREAKS:
            self.parts.append('\n')

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data.replace('\n', ' '))


def lines_of(page):
    reader = Lines()
    reader.feed(page)
    return [line for line in (clean(x) for x in ''.join(reader.parts).split('\n')) if line]


def listed_names(lines):
    """(index, name as written, rest of the line, last year heading seen) for lines that start with a name."""
    year = ''
    for i, line in enumerate(lines):
        heading = re.search(r'\b(19|20)\d\d\b', line)
        if heading and len(line) < 40:
            year = heading[0]
        head, _, rest = line.partition(',')
        words = fold(head)
        if 1 < len(words) <= 4 and len(head) < 45:
            yield i, head, rest.strip(), year


def emory_alumni(targets, fetch, rules):
    listing = fetch.get(SOM_SITEMAP) or ''
    for url in re.findall(r'<loc>([^<]*/departments/[^<]+)</loc>', listing):
        url = url.replace('http://', 'https://')
        if not TRAINEE_PAGE.search(url) or NOT_ROSTER.search(url) or not allowed(url, fetch, rules):
            continue
        lines = lines_of(fetch.get(url) or '')
        department = url.split('/departments/')[1].split('/')[0]
        program = 'fellowship' if 'fellow' in url else 'residency' if 'residen' in url else ''
        for i, shown, rest, year in listed_names(lines):
            person = targets.get(name_parts(shown)[:2])
            if not person or not same_name(shown, person['name']):
                continue
            detail = ' | '.join(filter(None, [rest, *lines[i + 1:i + 2]]))[:200]
            row = row_for(person, 'emory_alumni', url=url,
                          listing=' | '.join(filter(None, [department, program or 'trainee page', year, detail])))
            if program and specialty_fits(person['depts'], department.replace('-', ' ')):
                row[program] = f'Emory {department.replace("-", " ")} {program}' + (f', listed under {year}' if year else '')
                yield True, dict(row, evidence='same name, page department fits')
            else:
                yield False, dict(row, evidence='program not clear from the address or department differs')


# ---------------------------------------------------------------- NPPES monthly file

def nppes_rows(path):
    if str(path).lower().endswith('.zip'):
        with zipfile.ZipFile(path) as archive:
            member = next(n for n in archive.namelist()
                          if n.startswith('npidata_pfile') and 'fileheader' not in n.lower())
            with archive.open(member) as raw:
                yield from csv.DictReader(io.TextIOWrapper(raw, 'utf-8', errors='replace'))
    else:
        with open(path, encoding='utf-8', errors='replace', newline='') as handle:
            yield from csv.DictReader(handle)


def nppes_file(targets, path):
    """One Georgia physician of the name, practising at an Emory or Children's address."""
    hits = {}
    for raw in nppes_rows(path):
        if raw.get('Entity Type Code') != '1':
            continue
        if raw.get('Provider Business Practice Location Address State Name') != 'GA':
            continue
        first = raw.get('Provider First Name') or ''
        last = raw.get('Provider Last Name (Legal Name)') or ''
        listed = ' '.join(filter(None, (first, raw.get('Provider Middle Name'), last)))
        person = targets.get(name_parts(listed)[:2])
        if not person or not same_name(listed, person['name']):
            continue
        codes = [raw.get(f'Healthcare Provider Taxonomy Code_{n}') or '' for n in range(1, 16)]
        codes = [c for c in codes if PHYSICIAN_CODE.match(c) or c == '390200000X']
        if codes:
            hits.setdefault(person['id'], (person, []))[1].append((raw, codes))
    for person, found in hits.values():
        raw, codes = found[0]
        address = ' '.join(raw.get(f'Provider {k} Line Business Practice Location Address') or ''
                           for k in ('First', 'Second'))
        npi = raw.get('NPI', '')
        row = row_for(person, 'nppes_file', npi=npi, degree=raw.get('Provider Credential Text') or '',
                      specialty='taxonomy ' + ' '.join(codes),
                      url=f'https://npiregistry.cms.hhs.gov/provider-view/{npi}')
        if len(found) == 1 and (EMORY_PLACE.search(address) or CHILDRENS_PLACE.search(address)):
            yield True, dict(row, evidence=f'only Georgia physician of this name; address "{address[:60]}"')
        else:
            yield False, dict(row, evidence=f'{len(found)} of this name; address "{address[:60]}"')


def write(path, rows):
    with open(path, 'w', newline='', encoding='utf-8') as handle:
        writer = csv.DictWriter(handle, FIELDS, extrasaction='ignore')
        writer.writeheader()
        writer.writerows(rows)


def run(page, out, names=('choa', 'emory_alumni'), nppes_path=None, all_physicians=False, offline=False,
        cache=None):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    targets = wanted(people(Path(page).read_text(encoding='utf-8')), all_physicians)
    fetch = Fetcher(Path(cache) if cache else HERE / 'cache', offline)
    rules = {}
    streams = [source(targets, fetch, rules) for key, source in (('choa', choa), ('emory_alumni', emory_alumni))
               if key in names]
    if nppes_path:
        streams.append(nppes_file(targets, nppes_path))
    accepted, unsure = {}, []
    for stream in streams:
        for sure, row in stream:
            if sure:
                accepted[(row['id'], row['source'], row['url'])] = row
            else:
                unsure.append(row)
    rows = list(accepted.values())
    write(out / 'extra_profiles.csv', rows)
    write(out / 'extra_ambiguous.csv', unsure)
    people_by_source = Counter(source for _, source in {(r['id'], r['source']) for r in rows})
    summary = dict(screened=len(targets), people=len({r['id'] for r in rows}), people_by_source=people_by_source,
                   with_training=len({r['id'] for r in rows if r.get('residency') or r.get('fellowship')}),
                   ambiguous_people=len({r['id'] for r in unsure}), requests=fetch.requests,
                   refused_hosts=fetch.blocked)
    (out / 'extra_summary.json').write_text(json.dumps(summary, indent=1), encoding='utf-8')
    print(json.dumps(summary, indent=1), flush=True)
    return summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--sources', default='choa,emory_alumni')
    parser.add_argument('--nppes-file')
    parser.add_argument('--all-physicians', action='store_true')
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--cache')
    args = parser.parse_args(argv)
    run(args.page, args.out, args.sources.split(','), args.nppes_file, args.all_physicians, args.offline, args.cache)


if __name__ == '__main__':
    main()
