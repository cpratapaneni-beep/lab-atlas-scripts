"""Second-pass cleaning of past and current institution records: drop only what is not an institution.

    python -X utf8 clean_rules.py RAW_past_institutions.json PAGE.html [OUT_DIR]

RAW is data/past_institutions/past_institutions.json from branch data/past-institutions.
Writes past_institutions.json ({slot: {name, degree[], training[], job[], other[], society[], city[]}}) and drop_counts.json.
Each record is {n: institution} plus vis: "internal" | "private" when it rests only on directory entries
with that mark. Private and Internal entries are included (decision of 2026-12-29). No years are written.
Bio-text-only entries and jobs that may be current are kept (user, 2026-12-29). Where the kind is unclear the
record goes under `other` ("Also at"); societies and committee posts under `society`; bare city names
under `city`, which is never shown, and into cities.json grouped by city.
"""
from __future__ import annotations

import collections
import json
import re
import sys
import unicodedata
from pathlib import Path


PLACES = ('degree', 'training', 'job', 'other')
KINDS = PLACES + ('society', 'city')
MARKS = ('', 'internal', 'private')   # most public first

EMORY = re.compile(r'\b(emory|emroy|empory|emory\w+|eusm|eusom|euh\w?|wesley woods|crawford( w\.?)? long|winship|yerkes|rollins school|'
                   r'laney graduate|gdbbs|goizueta|nell hodgson|candler school|oxford college|hope clinic|woodruff|'
                   r'budd terrace|sibley heart|j\.? willis hurst|atlanta clinical and translational|'
                   r'georgia clinical and translational|graduate division of biological|hubert department|travelwell)\b', re.I)
CITIES = {c.lower().replace('.', ' ').replace('-', ' ').replace('  ', ' '): c for c in (
    'Accra|Albany|Albuquerque|Allentown|Alma|Ann Arbor|Atlanta|Augusta|Baltimore|Baroda|Batavia|Berwyn|Bethesda|Birmingham|'
    'Bombay|Boston|Bronx|Brooklyn|Buffalo|Cairo|Camden|Cape Town|Carlisle|Cartersville|Charlotte|Charlottesville|Chicago|'
    'Cincinnati|Cleveland|Coimbatore|Colombo|Cooperstown|Dallas|Decatur|Delft|Denver|Detroit|Downey|Dublin|Durham|'
    'East Lansing|Edinburgh|Farmington Hills|Flint|Flushing|Fort Walton Beach|Framingham|Gainesville|Galveston|Gent|'
    'Great Yarmouth|Guayaquil|Guntur|Hendersonville|Houston|Ipoh|Jackson|Jacksonville|Johannesburg|Kaduna|Karachi|Kisoro|'
    'La Jolla|LaGrange|Lake City|Lexington|Little Rock|London|Los Angeles|Macuto|Madison|Madrid|Melbourne|Memphis|Miami|'
    'Middlebury|Minneapolis|Montreal|Munich|Mysore|Nashville|New Brunswick|New Canaan|New Haven|New Orleans|New York|'
    'Niceville|Oak Lawn|Oakland|Orlando|Oxford|Palo Alto|Paramus|Pearl River|Philadelphia|Pittsburgh|Portsmouth|Pune|'
    'Redding|Richmond|Rochester|Royal Oak|Sacramento|Salt Lake City|San Antonio|San Diego|San Francisco|Santiago Cuba|'
    'Sao Paulo|Sapporo|Sarasota|Shreveport|Spartanburg|St. Louis|St. Paul|St. Petersburg|Staten Island|Strasbourg|Sydney|'
    'Tacoma|Tampa|Tucker|Vail|Victoria|Vineland|Washington|Washington DC|Wheeling|Winnipeg|Winston-Salem|Worcester|'
    'Yokosuka|Zamalek|Zurich').split('|')}
CITY_ALIASES = {'new york city': 'new york', 'pittsburg': 'pittsburgh'}
SOCIETY = re.compile(r'\b(society|association|alliance|council|committee|study section|consortium|registry|'
                     r'(american|royal) (academy|college|board) of|board of)\b', re.I)
NOT_INSTITUTION = re.compile(
    r'\b(journal|magazine|conference|congress|program|programme|award|scholars?|scholarship|fellow(ship)?|residency|'
    r'internship|course|initiative|clinical trial|service line|rotation|clinical laboratory improvement|dean.?s list|'
    r'private practice|independent practice|solo medical practice|professor|instructor|attending physician|coordinator|'
    r'ambassador)\b|#|^(now|pre-|music)\b', re.I)
# "foundation", "network" and the like only disqualify a name that has no institution word.
BODY_WORD = re.compile(r'\b(foundation|network|unit|team|staff|physician|study|trial|board)\b', re.I)
PLACE_WORD = re.compile(r'universi|college|hospital|clinic\b|medical cent|school|institut|\btrust\b|health|service', re.I)
KEYWORD = re.compile(r'universi|univ\b|unversity|college|colege|institut|hospital|h[ôo]pital|clinic\b|medical cent|'
                     r'medical school|school|health (system|science)|health ?care system|cancer cent|children|infirmary|polytechni|'
                     r'conservatory|seminary|health cent|research cent|national lab|cl[íi]nica|facultad|faculdade|'
                     r'\bcent(er|re)\b|laborator|health\s?care|\bhealth\b|vamc|v\.a\.m\.c|\bva\b|academy|\bmedical\b|ministry|agency|'
                     r'organi[sz]ation|corporation|\bcompany\b|pharmaceutical|biosciences|therapeutics|technologies|\bgroup\b|'
                     r'services?\b|nursing home|hospice|pediatrics\b|associates|air force|\bnavy\b|marine corps|'
                     r'department of (public health|health|veterans|labor|defense|the navy|juvenile|behavioral)|'
                     r'colegio|lyc[ée]e|lyceum|gymnasium|vidyalaya|escola|consiglio', re.I)
GENERIC_WORDS = set('''a university univ universidad universidade universite college hospital hospitals institute
 institutes instituto school schools of the and at in for de del la medical medicine center centre health sciences
 science public graduate national central general city regional memorial va vamc veterans affairs administration
 children childrens s clinic system services arts business law nursing dental dentistry pharmacy research teaching
 state county community department division surgery pediatrics internal family psychiatry faculty specialty
 elementary campus main affiliated government care clinical cancer excellence service office education primary emergency
 group private practice urgent student radiology mental veterinary engineering technology doctors resident'''.split())
UNIT_START = re.compile(r'^(department|division|section|dept|office|school of|college of (medicine|nursing|arts|science|humanities)|'
                        r'graduate school|graduate division|faculty of|internal medicine)\b', re.I)
UNIT_EXEMPT = re.compile(r'universi|institut|hospital(?! medicine)|department of (public health|health|veterans|labor|defense|the navy|juvenile|behavioral)', re.I)
TRUNCATED = re.compile(r'\b(of|of st|st|and|the|for|in|at|de|del|&|for medical|center san|at the institute|college of william)$|^[a-z] university$|^wake virginia', re.I)

# Names written without a generic keyword (or only generic words) that are still unambiguous.
KNOWN = {
    'weill cornell medicine': 'Weill Cornell Medicine', 'stanford medicine': 'Stanford Medicine',
    'center for disease control': 'Centers for Disease Control and Prevention',
    'college william mary': 'College of William & Mary',
    'university california': 'University of California',
    'childrens national medical center': "Children's National Medical Center",
    'children national medical center': "Children's National Medical Center",
    'childrens memorial hospital': "Children's Memorial Hospital", 'children memorial hospital': "Children's Memorial Hospital",
    'university college hospital': 'University College Hospital',
    'national institute for medical research': 'National Institute for Medical Research',
    'georgia state': 'Georgia State University', 'harvard': 'Harvard University', 'morehouse': 'Morehouse College',
    'rutgers': 'Rutgers University', 'notre dame': 'University of Notre Dame', 'case western reserve': 'Case Western Reserve University',
    'aub': 'American University of Beirut', 'aecom': 'Albert Einstein College of Medicine', 'umdnj': 'University of Medicine and Dentistry of New Jersey',
    'uams': 'University of Arkansas for Medical Sciences', 'unc ch': 'University of North Carolina at Chapel Hill',
    'unc chapel hill': 'University of North Carolina at Chapel Hill', 'ccny': 'City College of New York',
    'uthscsa': 'UT Health San Antonio', 'uthealth': 'UTHealth Houston', 'umist': 'UMIST', 'espci paris': 'ESPCI Paris',
    'agro paris tech': 'AgroParisTech', 'sorbonne paris cite': 'Sorbonne Paris Cite', 'cinvestav ipn': 'CINVESTAV-IPN', 'itesm': 'ITESM',
    'john h stroger': 'John H. Stroger Jr. Hospital of Cook County', 'jackson memorial': 'Jackson Memorial Hospital',
    'lpch': "Lucile Packard Children's Hospital", 'kaiser permanente': 'Kaiser Permanente', 'woods hole': 'Woods Hole',
    'cold spring harbor': 'Cold Spring Harbor Laboratory', 'fda': 'Food and Drug Administration',
    'faa': 'Federal Aviation Administration', 'nimh': 'National Institute of Mental Health', 'citadel': 'The Citadel',
    'american red cross': 'American Red Cross', 'suny geneseo': 'SUNY Geneseo', 'suny buffalo': 'University at Buffalo',
    'mass general brigham': 'Mass General Brigham', 'fundacao getulio vargas': 'Fundacao Getulio Vargas',
    'ut southwestern dallas': 'UT Southwestern Medical Center', 'bristol myers squibb': 'Bristol Myers Squibb',
    'emcare': 'EmCare', 'skyland trail': 'Skyland Trail', 'upmc mercy': 'UPMC Mercy',
    'cdc': 'Centers for Disease Control and Prevention', 'u s cdc': 'Centers for Disease Control and Prevention',
    'centers for disease control': 'Centers for Disease Control and Prevention',
    'centers for disease control prevention': 'Centers for Disease Control and Prevention',
    'nih': 'National Institutes of Health', 'national institutes health': 'National Institutes of Health',
    'national institute health': 'National Institutes of Health',
    'national cancer institute': 'National Cancer Institute',
    'mit': 'Massachusetts Institute of Technology', 'caltech': 'California Institute of Technology',
    'ucla': 'University of California, Los Angeles', 'u c l a': 'University of California, Los Angeles',
    'ucsf': 'University of California, San Francisco', 'ucsd': 'University of California, San Diego',
    'nyu': 'New York University', 'u penn': 'University of Pennsylvania', 'georgia tech': 'Georgia Institute of Technology',
    'virginia tech': 'Virginia Tech', 'uab': 'University of Alabama at Birmingham',
    'unc': 'University of North Carolina at Chapel Hill', 'upmc': 'University of Pittsburgh Medical Center',
    'usuhs': 'Uniformed Services University of the Health Sciences', 'johns hopkins': 'Johns Hopkins University',
    'john hopkins': 'Johns Hopkins University', 'mount sinai': 'Mount Sinai', 'md anderson': 'MD Anderson Cancer Center',
    'mskcc': 'Memorial Sloan Kettering Cancer Center', 'memorial sloan kettering': 'Memorial Sloan Kettering Cancer Center',
    'walter reed': 'Walter Reed', 'massachusetts general': 'Massachusetts General Hospital',
    'brigham women': 'Brigham and Women\'s Hospital', 'u s air force academy': 'United States Air Force Academy',
    'united states naval academy': 'United States Naval Academy',
}
ALIASES = {  # spellings of one place
    'university michigan ann arbor': 'university michigan', 'university washington seattle': 'university washington',
    'university north carolina chapel hill': 'university north carolina', 'university wisconsin madison': 'university wisconsin',
    'ohio state university columbus': 'ohio state university',
}
PARTNERS = (  # Atlanta partner sites: pattern -> one display name
    (re.compile(r'\bgrady\b', re.I), 'Grady Memorial Hospital'),
    (re.compile(r'children.{0,3}s healthcare of atlanta|\bCHOA\b|egleston|scottish rite|hughes spalding', re.I),
     "Children's Healthcare of Atlanta"),
    (re.compile(r'(atlanta|decatur).{0,40}\b(va|vamc|vahcs|veterans?)\b|\b(va|vamc|veterans?)\b.{0,40}(atlanta|decatur)', re.I),
     'Atlanta VA Medical Center'),
)
TYPOS = ((r'\b(Unversity|Univerisity|Univesity|Universtiy|Uiversity|Unniversity|Univerity|Univerrsity)\b', 'University'),
         (r'\b(Instititue|Insitute)\b', 'Institute'), (r'\bUniv\.? of\b', 'University of'))

TRAIN_WORD = re.compile(r'residen|fellow|intern(ship)?\b|post-?doc|trained|training', re.I)
DEGREE_WORD = re.compile(r'(?<!post)(?<!post-)\b(ph\.?d|m\.?d\b|m\.?b\.?b\.?s|m\.?p\.?h|m\.?s\.?n?\b|b\.?s\.?n?\b|b\.?a\b|'
                         r'd\.?v\.?m|j\.?d\b|pharm\.?d|sc\.?d\b|d\.?o\b|d\.?p\.?t|doctorate|doctor of|master|bachelor|'
                         r'degree|graduated|graduate of|alumn|medical school|studied|attended|education)', re.I)
PAST_CUE = re.compile(r'\b(prior to|before (joining|coming|arriving|moving)|previously|formerly|former |'
                      r'(came|moved|recruited|arrived)\b[^.]{0,40}\bfrom\b)', re.I)
SOCIETY_DETAIL = re.compile(r'^(F[A-Z]{2,5}$|Diplomate|Fellow\b|Member|Board)', re.I)
NOT_A_DEGREE = re.compile(r'^(Certifi|Diploma$|No Degree|Pre-?Med|High School|Post-?Bac)', re.I)
TRAIN_DETAIL = re.compile(r'residen|fellowship|internship|post-?doc', re.I)
COURSE = re.compile(r'leadership|course|certif|instructor|workshop|development|teacher program|participant', re.I)
STUDENT = re.compile(r'graduate student|^masters|\bstudent\b', re.I)
TRAINEE_TITLE = re.compile(r'\b(fellow|resident|intern|post-?doc\w*|trainee)\b', re.I)
NOT_A_JOB = re.compile(r'\b(member|committee|volunteer|board|reviewer|editor|advisor|advisory|panel)\b', re.I)


def fold(text):
    text = unicodedata.normalize('NFKD', text).replace('\u2019', "'").encode('ascii', 'ignore').decode().lower()
    text = re.sub(r"'s\b|\(.*?\)", '', text)
    return ' '.join(w for w in re.findall(r'[a-z0-9]+', text) if w not in ('the', 'of', 'at', 'in', 'and'))


def tidy(name):
    for pattern, fix in TYPOS:
        name = re.sub(pattern, fix, name, flags=re.I)
    # scraped tails: a physician-group suffix, a long or unclosed bracket, a cut-off "at St"
    name = re.sub(r"\s+Childrens Physician Group\b.*$|\s*\([^)]{30,}\)|\s*\([^)]*$|\s+at St$|\s*\(graduated[^)]*\)", '', name, flags=re.I)
    name = re.sub(r'^(19|20)\d\d(\s*-\s*(19|20)\d\d)?\s+|\s*\(?\b(19|20)\d\d\s*-\s*(present|(19|20)\d\d)\)?$', '', name, flags=re.I)
    name = re.sub(r'\s*-\s*(summa |magna )?cum laude.*$|\s+(summa |magna )?cum laude\b.*$|\s*\((summa |magna )?cum laude\)|\s*\(VHA\)|\s*\(magna.*?\)', '', name, flags=re.I)
    name = re.sub(r'\s+(MPH|MS|MSEE|MSN|BSN|PhD|MD|EH|MBA)$', '', name)
    name = re.sub(r'\s+at the University$', '', name)
    name = re.sub(r'^Chair of ', '', name)
    # "Wake Forest University in Winston-Salem": a known city after "in" is not part of the name
    place = re.search(r'\s+in\s+([A-Z][\w. -]+)$', name)
    if place and place.group(1).lower().replace('.', ' ').replace('-', ' ').replace('  ', ' ') in CITIES:
        name = name[:place.start()]
    return ' '.join(name.split()).strip(' .,;:-/')


def city_of(name):
    key = fold(tidy(name))
    return CITIES.get(CITY_ALIASES.get(key, key), '')


def canonical(row, society=False):
    """(display name, '') or ('', reason it is dropped). society: a membership or committee entry."""
    name = tidy(row['institution'])
    text = row['sentence'] if row['source'].startswith('som_api') else ''
    if EMORY.search(name) or EMORY.search(text):
        return '', 'emory_site_or_unit'
    for pattern, display in PARTNERS:
        if pattern.search(name):
            return display, ''
    if fold(name) in KNOWN:
        return KNOWN[fold(name)], ''
    if NOT_INSTITUTION.search(name) or (not society and BODY_WORD.search(name) and not PLACE_WORD.search(name)):
        return '', 'program_award_journal_or_not_a_place'
    if TRUNCATED.search(name) or len(name) > 130 or name.count('(') != name.count(')'):
        return '', 'truncated_or_garbled'
    words = re.findall(r'[a-z0-9]+', unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower())
    if all(w in GENERIC_WORDS for w in words):
        return '', 'generic_name'
    if society:
        return name, ''
    if not KEYWORD.search(name):
        return '', 'unrecognised'
    if UNIT_START.search(name) and not UNIT_EXEMPT.search(name):
        return '', 'unit_without_institution'
    return name, ''


def text_kind_ok(row):
    """A free-text record keeps its kind only if the words next to the place agree."""
    sentence, name = row['sentence'], row['institution']
    at = sentence.find(name[:25])
    if at < 0:
        return False
    before, after = sentence[max(0, at - 110):at], sentence[at + len(name):at + len(name) + 45]
    if re.search(r'certificat|honorary|adjunct', before + after, re.I):
        return False
    last = lambda pattern: max((m.start() for m in pattern.finditer(before)), default=-1)
    degree, train = last(DEGREE_WORD), last(TRAIN_WORD)
    if row['kind'] == 'degree':
        if re.search(r'post-?doc', before[-60:], re.I):
            return False
        return degree > train or bool(re.search(r'where .{0,30}(earned|received|obtained|degree|ph\.?d|m\.?d)', after, re.I))
    if row['kind'] == 'training':
        if re.search(r'doctoral (training|stud)|graduate (training|stud|work)', before, re.I):
            return False
        return train > degree or bool(TRAIN_WORD.search(after[:30]) and degree < 0)
    return not re.search(r'\bcurrently\b|\balso\b|continues to', sentence, re.I)


def screen(row):
    """(row with its kind and name, '') or (None, reason). An unsure kind becomes 'other', not a drop."""
    detail, kind = (row['detail'] or '').strip(), row['kind']
    structured = row['source'].startswith('som_api')

    def done(kind, name):
        return dict(row, kind=kind, institution=name, structured=structured), ''

    city = city_of(row['institution'])
    if city:
        return done('city', city)
    society = bool(SOCIETY.search(row['institution'])) and not re.search(r'universi|hospital|school|institut', row['institution'], re.I)
    if (kind == 'degree' and SOCIETY_DETAIL.match(detail)) or (kind == 'job' and NOT_A_JOB.search(detail)):
        society = True
    if society:
        name, why = canonical(row, society=True)
        return done('society', name) if not why else (None, why)
    if structured and kind == 'degree':
        if TRAIN_DETAIL.search(detail):
            kind = 'training'          # the record itself says residency or fellowship
        elif NOT_A_DEGREE.match(detail):
            kind = 'other'
    if structured and kind == 'training':
        if COURSE.search(detail):
            return None, 'course_or_workshop'
        if STUDENT.search(detail):
            kind = 'other'
    if kind == 'job':
        if TRAINEE_TITLE.search(detail):
            kind = 'training'          # a fellow or resident post is training, not a position
        elif STUDENT.search(detail):
            kind = 'other'
    if not structured:
        if kind == 'degree' and re.search(r'honorary|honoris', row['sentence'], re.I):
            return None, 'honorary_degree'
        if not text_kind_ok(row):
            kind = 'other'
    name, why = canonical(row)
    if why:
        return None, why
    if kind == 'degree':
        partner = any(name == display for _, display in PARTNERS)
        hospital = re.search(r'hospital|clinic|medical cent|health', name, re.I) \
            and not re.search(r'universi|college|school|institut', name, re.I)
        if partner or hospital:
            kind = 'other'
    return done(kind, name)


def merge_key(name):
    key = fold(name)
    key = ALIASES.get(key, key)
    return re.sub(r' (university )?(school|college) medicine$| medical school$', '', key)


def same_place(a, b):
    """True for spellings of one place. 'University of Washington' and 'Washington University' differ."""
    if a == b:
        return True
    short, long = sorted((a, b), key=len)
    if long in (short + ' university', 'university ' + short + ' main campus'):
        return True
    # "Benghazi University" / "University of Benghazi"; Washington has one of each.
    return 'washington' not in a and short.startswith('university ') and long == short[11:] + ' university'


def mark_of(row):
    return 'private' if row['private'] else 'internal' if row['internal'] else ''


def clean_person(rows, drops):
    kept = []
    for row in rows:
        item, why = screen(row)
        if why:
            drops[why] += 1
            if mark_of(row):
                drops[f'of which {mark_of(row)}'] += 1
        else:
            kept.append(item)
    out = {k: [] for k in KINDS}
    order = sorted(kept, key=lambda r: (r['kind'] == 'other', not r['structured'], r['end_year'] or r['start_year'] or 9999))
    for row in order:
        key, kind, rank = merge_key(row['institution']), row['kind'], MARKS.index(mark_of(row))
        # an unclear record joins any place group that already has it; others only their own
        groups = PLACES if kind == 'other' else (kind,)
        twin = next(((g, i) for g in groups for i, (k, _, _) in enumerate(out[g]) if same_place(k, key)), None)
        if twin is not None:
            drops['merged_name_variant'] += 1
            group, i = twin
            _, name, held = out[group][i]
            fuller = len(row['institution']) > len(name) and fold(row['institution']).endswith('university')
            # a more public source lowers the mark and supplies the spelling; a less public one supplies neither
            if rank < held or (rank == held and fuller):
                out[group][i] = (key, row['institution'], rank)
            continue
        out[kind].append((key, row['institution'], rank))
    # the bare system name adds nothing next to one of its campuses
    if any(key.startswith('university california ') for g in PLACES for key, _, _ in out[g]):
        out = {k: [t for t in group if t[0] != 'university california'] for k, group in out.items()}
    return {k: [{'n': name, **({'vis': MARKS[rank]} if rank else {})} for _, name, rank in v]
            for k, v in out.items()}


def main(raw_path, page_path, out_dir=None):
    raw = json.loads(Path(raw_path).read_text(encoding='utf-8'))
    text = Path(page_path).read_text(encoding='utf-8-sig')
    people = json.loads(re.search(r'<script[^>]*id="atlasdata"[^>]*>(.*?)</script>', text, re.S).group(1))['pis']
    drops, result = collections.Counter(), {}
    for slot, rows in raw.items():
        lists = clean_person(rows, drops)
        if any(lists.values()):
            result[slot] = dict(name=people[int(slot)]['n'], **lists)
    out = Path(out_dir or Path(__file__).parent)
    shown_kinds = [k for k in KINDS if k != 'city']
    kept = collections.Counter(r.get('vis', 'normal') for p in result.values() for k in shown_kinds for r in p[k])
    given = collections.Counter(mark_of(r) or 'normal' for rows in raw.values() for r in rows)
    cities = collections.defaultdict(list)
    for slot, p in result.items():
        for r in p['city']:
            cities[r['n']].append({'slot': int(slot), **({'vis': r['vis']} if 'vis' in r else {})})
    stats = {'input_people': len(raw), 'input_rows': sum(given.values()), 'input_by_mark': dict(given),
             'people_shown': sum(any(p[k] for k in shown_kinds) for p in result.values()), 'records_shown': sum(kept.values()),
             'shown_by_mark': dict(kept),
             'shown_by_group': {k: sum(len(p[k]) for p in result.values()) for k in shown_kinds},
             'hidden_city_records': sum(map(len, cities.values())), 'hidden_city_people': sum(bool(p['city']) for p in result.values()),
             'distinct_cities': len(cities), 'dropped': dict(drops.most_common())}
    out = Path(out_dir or Path(__file__).parent)
    for file, value in (('past_institutions.json', result), ('cities.json', dict(sorted(cities.items())))):
        (out / file).write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    (out / 'drop_counts.json').write_text(json.dumps(stats, indent=1), encoding='utf-8')
    print(json.dumps(stats, indent=1))


if __name__ == '__main__':
    main(*sys.argv[1:4])
