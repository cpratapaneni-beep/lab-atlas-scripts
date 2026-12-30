"""The four sources. Each returns (found, problem): a dict of fields with its evidence, or a reason not to use it."""
from __future__ import annotations

import csv
import gzip
import hashlib
import html
import json
import re
import urllib.parse

from .core import MD_DEGREE, fold, name_parts, netid_of, same_name  # noqa: F401  (netid_of re-exported)

# registry pool: asked by place and specialty, never by a person's name
EMORY_ZIPS = ['30322', '30329', '30308', '30303', '30342', '30033', '30030', '30097', '30058', '30084', '30309']
TAXONOMY_TERMS = ['Internal Medicine', 'Pediatrics', 'Radiology', 'Surgery', 'Anesthesiology', 'Psychiatry',
                  'Neurology', 'Pathology', 'Family Medicine', 'Emergency Medicine', 'Ophthalmology', 'Otolaryngology',
                  'Neurological Surgery', 'Physical Medicine', 'Radiation Oncology', 'Dermatology', 'Obstetrics',
                  'Urology', 'Orthopaedic', 'Thoracic', 'Preventive Medicine', 'Nuclear Medicine']

DIRECTORY_API = 'https://api.app.emory.edu/api/user/'
NPPES_API = 'https://npiregistry.cms.hhs.gov/api/?'
SITEMAP = 'https://www.emoryhealthcare.org/sitemap.xml'
PHYSICIAN_CODE = re.compile(r'^20[4678]')
ASSISTANT = re.compile(r'(?<![A-Za-z])(P\.?A(-?C|A)?|A\.?A(-?C)?|C?RNA|N\.?P|APRN)(?![A-Za-z])')

# Atlas department (pattern) -> words a matching specialty must contain
SPECIALTY_BY_DEPT = [
    (r'Ophthal', r'ophthalm'), (r'Radiation Onc', r'radiation oncology'), (r'Radiology', r'radiolog|nuclear'),
    (r'Neurosurg', r'neurolog\w* surg|neurosurg'), (r'Neurology', r'neurolog|epilep|vascular neuro|neuromuscular'),
    (r'Pathology', r'patholog'), (r'Family', r'family|preventive|occupational|internal|geriatric'),
    (r'Surgery', r'surg|transplant'), (r'Psychiatry', r'psychiatr'), (r'Otolaryng', r'otolaryng|otology|laryng'),
    (r'Emergency', r'emergency|toxicolog'), (r'Pediatric|Peds|SOMPI|Aflac|Marcus', r'p(a)?ediatric|neonat|child|developmental'),
    (r'Rehabilitation', r'physical medicine|rehabilitation'), (r'Hematology|Oncology', r'hematolog|oncology'),
    (r'Orthop', r'orthop|hand surg|sports'), (r'Anesthes', r'anesthes|pain'), (r'Dermatol', r'dermat'),
    (r'Gynecology|Obstetrics', r'obstetric|gynecolog|maternal|reproductive'), (r'Urology', r'urolog'),
    (r'Cardiology|CVC', r'cardio|cardiac|internal'),
    (r'Medicine', r'internal|hospitalist|geriatric|nephrolog|gastroent|hepatolog|pulmonary|critical care|rheumatolog'
                  r'|endocrin|infectious|cardio|hematolog|oncology|allergy|palliative|sleep|primary care'),
]
EMORY_PLACE = re.compile(
    r'\b(emory|13[6][45]\w? CLIFTON|1440 CLIFTON|1525 CLIFTON|1605 CHANTILLY|550 PEACHTREE|49 JESSE HILL|80 JESSE HILL'
    r'|6325 HOSPITAL P|5665 PEACHTREE D|2701 N(ORTH)? DECATUR|1648 PIERCE|101 WOODRUFF C|2015 UPPERGATE|1760 HAYGOOD'
    r'|12 EXECUTIVE PARK|1256 BRIARCLIFF|1462 CLIFTON|2004 RIDGEWOOD|1405 CLIFTON|100 WOODRUFF C|615 MICHAEL)', re.I)


def specialty_fits(depts, specialty):
    for pattern, words in SPECIALTY_BY_DEPT:
        if any(re.search(pattern, d) for d in depts) and re.search(words, specialty, re.I):
            return True
    return False


def clean(text):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', str(text or '')))).strip(' ,')


def year_of(date):
    found = re.match(r'(19|20)\d\d', str(date or ''))
    return found[0] if found else ''


def internal(entry):
    return str(entry.get('privacyLevel') or '').casefold() == 'internal'


def private(entry):
    return str(entry.get('privacyLevel') or '').casefold() == 'private'


# ---------------------------------------------------------------- Emory School of Medicine directory

def directory(person, fetch):
    """Asked by the NetID in the record's own directory address, so no name search is involved."""
    netid = person['netid']
    if not netid:
        return None, 'no NetID on the record'
    text = fetch.get(DIRECTORY_API + netid)
    try:
        rows = json.loads(text) if text else []
    except ValueError:
        rows = []
    if not rows:
        return None, 'directory has no entry for this NetID'
    entry = rows[0]
    listed = f"{entry.get('firstName', '')} {entry.get('lastName', '')}"
    email = str(entry.get('eMail') or '').lower()
    if str(entry.get('userName', '')).upper() != netid:
        return None, 'directory answered for another NetID'
    if email != person['email'] and name_parts(listed)[1] != name_parts(person['name'])[1]:
        return None, f'NetID {netid} belongs to "{listed}", neither email nor surname agrees'
    record = entry.get('userRecord') or {}
    medical = [d for d in record.get('degrees') or [] if (MD_DEGREE.search(str(d.get('name') or '')) or str(d.get('name')).strip().lower() == 'medical degree')
               and not private(d)]
    found = {'evidence': f'NetID {netid}' + (' and email' if email == person['email'] else ' and surname'),
             'profile_url': f'https://med.emory.edu/directory/profile/?u={netid}'}
    marks = found['marks'] = {}
    if medical:
        degree = min(medical, key=lambda d: (internal(d), str(d.get('endDate') or '9999')))
        if internal(degree):
            marks.update({k: {'vis': 'internal'} for k in ('degree', 'medical_school', 'grad_year')})
        found.update(degree=clean(degree.get('name')), medical_school=clean(degree.get('institutionAddressOrganization')),
                     grad_year=year_of(degree.get('endDate')))
    for label, wanted in (('residency', 'resid'), ('fellowship', 'fellow')):
        items, public = [], []
        for t in record.get('postgraduateTrainings') or []:
            title = clean(t.get('title'))
            if wanted in title.lower() and 'post' not in title.lower().replace('postgraduate', '') and not private(t):
                place = clean(t.get('institutionAddressOrganization'))
                items.append(', '.join(filter(None, (title, place, year_of(t.get('endDate'))))))
                if not internal(t):
                    public.append(items[-1])
        if items:
            found[label] = '; '.join(dict.fromkeys(items))
            if len(public) < len(items):
                marks[label] = {'vis': 'internal', 'public': '; '.join(dict.fromkeys(public))}
    return found, ''


# ---------------------------------------------------------------- Emory Healthcare provider pages

def provider_index(fetch):
    """(first, last) -> provider page addresses, from the public sitemap."""
    index = {}
    for url in re.findall(r'<loc>([^<]*/providers/[^<]+)</loc>', fetch.get(SITEMAP) or ''):
        words = [w for w in url.rstrip('/').rsplit('/', 1)[1].split('-') if w.isalpha()]
        if len(words) > 1:
            index.setdefault((words[0], words[-1]), []).append(url)
    return index


def provider_page(person, fetch, index):
    first, last, _ = name_parts(person['name'])
    urls = index.get((first, last), [])
    if not urls:
        return None, 'no provider page'
    hits, seen = [], 0
    for url in urls:
        page = fetch.get(url)
        title = re.search(r'<title>(.*?)</title>', page or '', re.S)
        if not title:
            continue
        seen += 1
        shown = clean(title[1]).split('|')[0].split(' - ')[0]
        if not same_name(shown, person['name']):
            continue
        heading = re.search(r'Emory Faculty\s*(?:</[^>]+>\s*<[^>]+>\s*)*' + r'.{0,600}', re.sub(r'\s+', ' ', page), re.S)
        education = re.search(r'<h3>Education</h3>(.*?)</ul>', page, re.S)
        items = [clean(x) for x in re.findall(r'<li>(.*?)</li>', education[1], re.S)] if education else []
        text = clean(heading[0]) if heading else ''
        hits.append((url, items, text))
    if len(hits) != 1:
        return None, f'{len(hits)} provider pages carry this name ({seen} read)'
    url, items, text = hits[0]
    trained = ' '.join(i for i in items if not i.startswith('Medical Education'))
    words = ' '.join([text[:400], trained])
    if not specialty_fits(person['depts'], words):
        return None, f'provider page {url} does not show the specialty of {", ".join(person["depts"])}'
    found = {'evidence': 'Emory Healthcare page: same name, specialty fits department', 'profile_url': url}
    for item in items:
        label, _, rest = item.partition(':')
        rest = rest.strip()
        year = re.search(r'(19|20)\d\d$', rest)
        if label == 'Medical Education':
            parts = [p.strip() for p in rest.split(',')]
            if year:
                parts = parts[:-1]
            if len(parts) > 1 and MD_DEGREE.search(parts[-1]):
                found['degree'] = parts.pop()
            found.update(medical_school=', '.join(parts), grad_year=year[0] if year else '')
        elif label in ('Residency', 'Fellowship'):
            found[label.lower()] = '; '.join(filter(None, (found.get(label.lower()), rest)))
    return found, ''


# ---------------------------------------------------------------- NPPES registry

def nppes_pool(fetch):
    """(first, last) -> registry records of Georgia people at Emory-area postal codes."""
    records = {}
    for zip_code in EMORY_ZIPS:
        for term in TAXONOMY_TERMS:
            for skip in range(0, 1001, 200):
                query = urllib.parse.urlencode({'version': '2.1', 'enumeration_type': 'NPI-1', 'state': 'GA',
                                                'postal_code': zip_code + '*', 'taxonomy_description': term,
                                                'address_purpose': 'LOCATION', 'limit': 200, 'skip': skip})
                text = fetch.get(NPPES_API + query)
                results = json.loads(text).get('results', []) if text else []
                records.update({r['number']: r for r in results})
                if len(results) < 200:
                    break
    pool = {}
    for record in records.values():
        basic = record.get('basic', {})
        key = name_parts(f"{basic.get('first_name', '')} {basic.get('last_name', '')}")[:2]
        pool.setdefault(key, []).append(record)
    return pool


def nppes_records(person, pool, old_cache):
    """Pool records of this name, joined with a state-wide answer saved by an earlier run if there is one."""
    first, last, _ = name_parts(person['name'])
    records = {r['number']: r for r in pool.get((first, last), [])}
    query = urllib.parse.urlencode({'version': '2.1', 'enumeration_type': 'NPI-1', 'state': 'GA',
                                    'first_name': first, 'last_name': last, 'limit': 50})
    saved = old_cache / (hashlib.sha1(query.encode()).hexdigest() + '.json.gz') if old_cache else None
    if saved and saved.exists():
        with gzip.open(saved, 'rt', encoding='utf-8') as handle:
            records.update({r['number']: r for r in json.load(handle).get('results', [])})
    return list(records.values())


def nppes(person, pool, old_cache):
    hits = []
    for record in nppes_records(person, pool, old_cache):
        basic = record.get('basic', {})
        listed = ' '.join(filter(None, (basic.get('first_name'), basic.get('middle_name'), basic.get('last_name'))))
        physician = [t for t in record.get('taxonomies', [])
                     if PHYSICIAN_CODE.match(t.get('code', '')) or t.get('code') == '390200000X']
        credential = str(basic.get('credential') or '')
        if ASSISTANT.search(credential) and not MD_DEGREE.search(credential):
            continue
        if same_name(listed, person['name']) and (physician or MD_DEGREE.search(credential)):
            hits.append(record)
    mail = [r for r in hits if person['email'] and
            any(str(e.get('endpoint', '')).lower() == person['email'] for e in r.get('endpoints', []))]
    if len(mail) == 1:
        record, evidence = mail[0], 'NPPES: endpoint is the record email'
    elif len(hits) != 1:
        return None, f'{len(hits)} Georgia physicians of this name in NPPES'
    else:
        record = hits[0]
    taxonomies = sorted(record.get('taxonomies', []), key=lambda t: not t.get('primary'))
    specialty = next((t.get('desc') or '' for t in taxonomies if PHYSICIAN_CODE.match(t.get('code', ''))), '')
    if not mail:
        places = [a for a in record.get('addresses', []) + record.get('practiceLocations', [])]
        text = [' '.join(filter(None, (a.get('address_1'), a.get('address_2')))) for a in places]
        text += [' '.join(str(e.get(k, '')) for k in ('endpoint', 'affiliationName', 'address_1'))
                 for e in record.get('endpoints', [])]
        place = next((t for t in text if EMORY_PLACE.search(t)), '')
        fits = next((t.get('desc') for t in taxonomies if PHYSICIAN_CODE.match(t.get('code', ''))
                     and specialty_fits(person['depts'], t.get('desc') or '')), '')
        if not place or not fits:
            missing = ' and '.join(m for m, ok in (('Emory address', place), ('matching specialty', fits)) if not ok)
            return None, f'NPI {record.get("number")} has this name but no {missing}'
        specialty, evidence = fits, f'NPPES: only such name; specialty "{fits}"; address "{place[:60]}"'
    return {'evidence': evidence, 'npi': str(record.get('number')), 'specialty': specialty,
            'profile_url': f'https://npiregistry.cms.hhs.gov/provider-view/{record.get("number")}'}, ''


# ---------------------------------------------------------------- CMS Doctors and Clinicians (local file)

def cms_table(path, npis):
    """{npi: fields} from a CSV downloaded by hand; only rows for NPIs already matched are kept."""
    out = {}
    with open(path, encoding='utf-8-sig', newline='', errors='replace') as handle:
        for raw in csv.DictReader(handle):
            row = {' '.join(fold(k)): (v or '').strip() for k, v in raw.items() if k}
            npi = row.get('npi', '')
            if npi not in npis:
                continue
            school = row.get('med sch', '')
            out[npi] = {'medical_school': '' if school.upper() == 'OTHER' else school.title(),
                        'grad_year': row.get('grd yr', ''), 'specialty': row.get('pri spec', '').title(),
                        'degree': row.get('cred', '')}
    return out
