"""Past institutions of one person, read only from that person's own Emory records.

Sources: the SOM directory API record (degrees, training, appointments), the SOM
professional-activities list, and the person's profile text. Coauthor data is never used.
A record is evidence that someone was at a place; a paper carrying that place is only
"likely" theirs.

Record: {institution, kind: degree|training|job, start_year, end_year, detail, source, sentence,
         internal, internal_fields, private, private_fields}
internal/internal_fields are hidden tags, never shown to users: the directory marks some
entries "Internal", and strip_internal() removes everything that rests only on them.
Entries marked "Private" are used only to find papers and grants: they are tagged private (and internal),
and anything shown to a user must go through shown() first.
"""
from __future__ import annotations

import re
import unicodedata

# Emory and its own units are not "past institutions": the Atlas already matches them.
EMORY = re.compile(r'\b(emory|winship|yerkes|rollins school|nell hodgson|goizueta|candler school|oxford college of emory)\b', re.I)
# Atlanta partner sites: kept, flagged, because Emory faculty work there while at Emory.
LOCAL = re.compile(r"\b(grady|children['’]?s healthcare of atlanta|egleston|scottish rite|"
                   r"atlanta (va|veterans)|(va|veterans affairs) medical center,? (atlanta|decatur)|atlanta department of veterans)", re.I)

# Universities whose campus follows a comma ("University of California, Davis").
MULTI_CAMPUS = re.compile(r'^university of (california|texas|illinois|michigan|maryland|massachusetts|wisconsin|'
                          r'missouri|colorado|north carolina|tennessee|washington|nebraska|minnesota|south carolina)$', re.I)
CAMPUS = re.compile(r'^(san francisco|los angeles|san diego|davis|irvine|berkeley|santa (barbara|cruz)|riverside|merced|'
                    r'austin|dallas|houston|san antonio|southwestern.*|chicago|urbana.?champaign|ann arbor|flint|dearborn|'
                    r'baltimore|college park|amherst|boston|worcester|madison|milwaukee|kansas city|columbia|st\.? louis|'
                    r'denver|boulder|chapel hill|charlotte|greensboro|memphis|knoxville|seattle|omaha|duluth|twin cities)$', re.I)


def key(name):
    """Comparison key for an institution name."""
    folded = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower()
    folded = re.sub(r'\(.*?\)', ' ', folded)
    folded = re.sub(r'\b(the|at|of|in|and)\b', ' ', folded)
    return ' '.join(re.findall(r'[a-z0-9]+', folded))


def clean_org(value):
    """Institution name without the trailing city/state/country or department."""
    text = ' '.join(str(value or '').replace('&amp;', '&').split()).strip(' .,;:-')
    if not text or text.lower() in ('none', 'n/a', 'unknown', 'other', 'various', 'self-employed', 'retired'):
        return ''
    parts = [p.strip() for p in text.split(',') if p.strip()]
    name = parts[0]
    if len(parts) > 1 and MULTI_CAMPUS.match(name) and CAMPUS.match(parts[1]):
        name = f'{name}, {parts[1]}'
    # "School of Medicine, Duke University": the second part is the institution.
    elif len(parts) > 1 and re.match(r'(the )?(school|college|department|faculty) of\b', name, re.I) \
            and re.search(r'universit|institut', parts[1], re.I):
        name = f'{name}, {parts[1]}'
    # "X University School of Medicine" is X University: one name to match papers against.
    name = re.sub(r"(Universit(?:y|é))(?:['’]s)? +(?:School|College) of .*$", r'\1', name)
    # "Harvard Medical School in Boston": the city is not part of the name.
    name = re.sub(r'((?:University|Universit[a\u00e9]|School|College|Hospital|Center|Clinic)\b.*?) in [A-Z][\w. ]+$', r'\1', name)
    return name.strip(' .')


def _year(value):
    match = re.match(r'(19|20)\d\d', str(value or ''))
    return int(match.group(0)) if match else None


def _is_internal(entry):
    return str(entry.get('privacyLevel') or '').casefold() == 'internal'


def _is_private(entry):
    return str(entry.get('privacyLevel') or '').casefold() == 'private'


def record(institution, kind, source, sentence, start=None, end=None, detail='', internal=False, private=False):
    name = clean_org(institution)
    if not name or EMORY.search(name):
        return None
    return {'institution': name, 'kind': kind, 'start_year': start, 'end_year': end,
            'detail': detail or '', 'source': source, 'sentence': sentence, 'local': bool(LOCAL.search(name)),
            'internal': internal or private, 'internal_fields': [],
            'private': private, 'private_fields': []}


def _sentence(label, what, org, start, end):
    years = f' ({start or "?"}-{end or "?"})' if start or end else ''
    return f'{label}: {what + " at " if what else ""}{org}{years}'


API_LISTS = (  # userRecord list, kind, organisation field, detail field, label
    ('degrees', 'degree', 'institutionAddressOrganization', 'name', 'Degree'),
    ('postgraduateTrainings', 'training', 'institutionAddressOrganization', 'category', 'Postgraduate training'),
    ('academicAppointments', 'job', 'institutionAddressOrganization', 'position', 'Academic appointment'),
    ('nonAcademicEmployments', 'job', 'employerAddressOrganization', 'position', 'Employment'),
)


def from_api(user_record):
    """Records from the userRecord block of the SOM directory API."""
    out = []
    for field, kind, org_field, detail_field, label in API_LISTS:
        for entry in (user_record or {}).get(field) or []:
            org = entry.get(org_field)
            start, end = _year(entry.get('startDate')), _year(entry.get('endDate'))
            detail = entry.get(detail_field) or entry.get('postgraduateTrainingCategory') or ''
            item = record(org, kind, f'som_api.{field}', _sentence(label, detail, org, start, end), start, end, detail,
                          _is_internal(entry),
                          _is_private(entry))
            if item:
                out.append(item)
    return out


ACTIVITY_TYPES = {  # type -> kind, organisation field, detail field
    'Education': ('degree', 'nameOfInstitution', 'degree'),
    'Post Graduate Training': ('training', 'nameOfInstitution', 'postGraduateTrainingCategory'),
    'Professional Work Experience': ('job', 'nameOfOrganizationAgencyOrInstitution', 'computedTitle'),
}


def from_activities(activities):
    """Records from the SOM professional-activities list (visits, talks and committees are ignored)."""
    out = []
    for entry in activities or []:
        spec = ACTIVITY_TYPES.get(entry.get('type'))
        if not spec:
            continue
        kind, org_field, detail_field = spec
        org = entry.get(org_field)
        start, end = _year(entry.get('startDate')), _year(entry.get('endDate'))
        detail = entry.get(detail_field) or ''
        if detail == 'Medical Student':
            kind = 'degree'
        label = entry['type']
        item = record(org, kind, 'som_api.professional_activities',
                      _sentence(label, detail, org, start, end), start, end, detail,
                      internal=True,  # this list has no privacy label, so assume Internal
                      private=_is_private(entry))
        if item:
            out.append(item)
    return out


# ---- profile text -----------------------------------------------------------

_W = r"(?:[A-Z][A-Za-z'’\-]*\.?|[A-Z]\.)"                # one capitalised word
# No "at"/"for" joiners: "Chief of Pediatrics at X University" must start at X.
_WORDS = rf'{_W}(?:[ \-–]+(?:(?:of|and|de|la|del|&)[ ]+)*{_W}){{0,6}}?'
_HEAD = r'(?:University|College|Institute|Hospitals?|Clinic|Medical Center|Medical School|School of Medicine|Polytechnic|Universit[aà]t?|Universidad|Université)'
_TAIL = (rf"(?:[ ]+(?:of|at|in|for|de|del)[ ]+(?:the[ ]+)?{_W}(?:(?:[ \-–]+|[ ]*&[ ]*|[ ]+and[ ]+(?=(?:Science|Technology|Medicine))){_W}){{0,4}})?"
         r"(?:(?:,[ ]*|[ ]*[-–][ ]*|[ ]+at[ ]+)(?:San Francisco|Los Angeles|San Diego|Davis|Irvine|Berkeley|Santa Barbara|Santa Cruz|Riverside|"
         r"Austin|Dallas|Houston|San Antonio|Chicago|Urbana[\-–]Champaign|Ann Arbor|Baltimore|College Park|Amherst|Boston|Madison|Milwaukee|"
         r"Kansas City|St\.? Louis|Denver|Boulder|Chapel Hill|Memphis|Knoxville|Seattle|Southwestern))?")
ACRONYMS = ('MIT', 'NIH', 'CDC', 'UCSF', 'UCLA', 'UCSD', 'Caltech', 'UNC', 'NYU', 'Georgia Tech',
            'MD Anderson', 'Mayo Clinic', 'Cleveland Clinic', 'Johns Hopkins', 'Mount Sinai', 'Memorial Sloan.Kettering',
            'Massachusetts General', 'Brigham and Women', 'National Institutes of Health', 'National Cancer Institute',
            'Centers for Disease Control', 'Scripps Research', 'Broad Institute', 'Walter Reed', 'Virginia Tech')
INSTITUTION = re.compile(
    rf"(?:\b(?:{'|'.join(ACRONYMS)})\b(?:['’]s Hospital)?(?:[ ]+(?:{_W}[ ]+){{0,2}}(?:Cancer Center|Hospital|Institute|Center))?"
    rf"|\b{_HEAD}[ ]+(?:of|de|del)[ ]+(?:the[ ]+)?{_W}(?:(?:[ \-–]+|[ ]*&[ ]*){_W}){{0,4}}{_TAIL}"
    rf"|\b(?:{_WORDS}[ \-–]+)?{_HEAD}\b(?:(?:['’]s)?[ ]+(?:School|College)[ ]+of[ ]+{_W})?{_TAIL})")
# Societies, awards and funders that look like institutions.
NOT_PLACE = re.compile(r'\b(american|royal) (college|board) of\b|\b(society|association|foundation|academy|board) of\b|^(the )?(university|college|institute|hospital|clinic|medical school|school of medicine|college of medicine|medical center)( (in|at) [\w .]+)?$', re.I)

CUES = (  # kind, cue: the kind of the nearest cue before the institution in the sentence wins
    ('degree', re.compile(r'\b(ph\.?d|m\.?d|m\.?b\.?b\.?s|m\.?p\.?h|m\.?s\.?n?|b\.?s\.?n?|b\.?a|d\.?v\.?m|j\.?d|pharm\.?d|sc\.?d|ed\.?d|d\.?o)\b\.?[ ,]|'
                          r'\b(doctorate|doctoral|master[’\']?s?|bachelor[’\']?s?|degrees?|graduated|graduate of|alumn\w+|medical school|'
                          r'(attended|studied)\b|(his|her|their) education)\b', re.I)),
    ('training', re.compile(r'\b(residency|resident|fellowship|post-?doc(toral)?|internship|intern\b|trained|training)', re.I)),
    ('job', re.compile(r'\b(prior to (joining|coming|emory|arriving|moving)|before (joining|coming|arriving|moving)|previously|formerly|'
                       r'(came|moved|arrived|recruited)\b[^.]{0,40}?\bfrom\b|served (as|on)|held (a )?(faculty )?(position|appointment)s?|'
                       r'was (a|an|the|on|previously)\b|transitioned\b[^.]{0,60}?\bfrom\b|held (these|this|the|several) (positions?|appointments?|posts?|roles?)\b|'
                       r'(positions?|appointments?) (in|at)\b|began (his|her|their) [a-z ]{0,20}career|spent [a-z0-9 ]{1,20}years at|'
                       r'worked (at|as|for)|joined the faculty (at|of)|former(ly)? )', re.I)),
)
# Mentions that are not the person being there.
SKIP_CONTEXT = re.compile(r'\b(collaborat\w*|in partnership|partners? with|funded by|grants? from|award(ed)? (from|by)|published|journal|grants|trainings|study section|honoris causa|honorary)\b', re.I)
# "an F32 award from the National Institutes of Health": the funder, not a post.
FUNDING_BEFORE = re.compile(r'\b(NRSA|[FKRT]\d\d|[Aa]ward|[Gg]rant)\b[^.;]{0,60}?\bfrom (the )?$')
# Scraped lists glue entries together: "Maine Medical CenterEmory University".
GLUED = re.compile(r'(?<=Center|sicine|dicine|spital|ersity|ollege)(?=[A-Z])')
# Printed right after a name, these make it a grant or prize, not a place the person was.
FUNDING_AFTER = re.compile(r'^[^,.;()]{0,30}?\b([A-Z]\d\d\b|[Gg]rant\b|[Aa]ward\b|[Ss]cholarship\b|[Ff]unded\b)')
LABELS = {'medical school': 'degree', 'graduate school': 'degree', 'undergraduate': 'degree', 'doctoral degree program': 'degree',
          'masters degree program': 'degree', "master's degree program": 'degree', 'residency': 'training', 'fellowship': 'training',
          'internship': 'training', 'postdoctoral fellowship': 'training', 'clinical fellowship': 'training', 'chief residency': 'training'}
LABEL = re.compile('(' + '|'.join(sorted(map(re.escape, LABELS), key=len, reverse=True)) + r')[ ]*:', re.I)
OTHER_LABEL = re.compile(r'(Gender|Languages?|Board Certifications?|Specialt(y|ies)|Clinical Interests?)[ ]*:?', re.I)
_ABBREV = r'(?<!\bDr)(?<!\bSt)(?<!\bMt)(?<!\bPh\.D)(?<!\bM\.D)(?<!\b[A-Z])(?<!\bDrs)'
SPLIT = re.compile(rf'{_ABBREV}(?<=[.!?])[ \n]+(?=[A-Z"“(])|[\n;•]+')
CURRENT = re.compile(r'\b(currently|is (a|an|the)\b[^.]{0,60}?\bat)\b', re.I)


def _years(sentence, start, end):
    """A year, or year range, printed right after the institution."""
    match = re.match(r'[^.;A-Z]{0,20}?\(?\b((?:19|20)\d\d)\b(?:\s*[-–]\s*((?:19|20)\d\d))?', sentence[end:])
    if not match:
        return None, None
    return (int(match.group(1)), int(match.group(2))) if match.group(2) else (None, int(match.group(1)))


def _labelled(text, source):
    """Flattened "Residency:Medical College of GeorgiaFellowship:..." lists."""
    out, marks = [], list(LABEL.finditer(text))
    for index, mark in enumerate(marks):
        stop = marks[index + 1].start() if index + 1 < len(marks) else len(text)
        value = text[mark.end():stop]
        value = re.split(r'\n', value.strip())[0]
        value = OTHER_LABEL.split(value)[0].strip(' .,;')
        if not 3 < len(value) <= 90:   # longer means prose follows; leave it to the sentence rules
            continue
        kind = LABELS[mark.group(1).lower()]
        item = record(value, kind, source, f'{mark.group(1)}: {value}', detail=mark.group(1))
        if item and INSTITUTION.search(item['institution']):
            out.append(item)
    return out


def from_text(text, source):
    """Records from free profile text: an institution counts only after a degree, training or past-job cue."""
    text = (text or '').replace('&amp;', '&').replace('\xa0', ' ')
    text = GLUED.sub('\n', text)
    out = _labelled(text, source)
    for sentence in SPLIT.split(LABEL.sub(';', text) if LABEL.search(text) else text):
        sentence = ' '.join(sentence.split())
        cues = sorted((m.start(), m.end(), kind) for kind, pattern in CUES for m in pattern.finditer(sentence))
        if not cues or SKIP_CONTEXT.search(sentence):
            continue
        for found in INSTITUTION.finditer(sentence):
            name = found.group(0).strip(' .,')
            if NOT_PLACE.search(name) or FUNDING_AFTER.match(sentence[found.end():]):
                continue
            if FUNDING_BEFORE.search(sentence[:found.start()]):
                continue
            before = [cue for cue in cues if cue[0] < found.start()]
            if before:
                kind = before[-1][2]
            else:   # "At Duke University, she completed her residency"
                after = [cue for cue in cues if 0 <= cue[0] - found.end() <= 40]
                if not after or not re.search(r'\b(at|from)[ ]+(the[ ]+)?$', sentence[:found.start()], re.I):
                    continue
                kind = after[0][2]
            # "After residency at X, she is a professor at Y": Y is the present post.
            between = sentence[before[-1][1] if before else 0:found.start()]
            if CURRENT.search(between):
                continue
            start, end = _years(sentence, found.start(), found.end())
            item = record(name, kind, source, sentence[:400], start, end)
            if item:
                out.append(item)
    return out


KIND_ORDER = {'degree': 0, 'training': 1, 'job': 2}
SOURCE_ORDER = ('som_api.degrees', 'som_api.postgraduateTrainings', 'som_api.academicAppointments',
                'som_api.nonAcademicEmployments', 'som_api.professional_activities', 'profile_text')


def merge(records):
    """One row per (institution, kind); structured sources win, other sources are listed.

    A row also stated outside the Internal entries is not internal: it takes its sentence
    from that public source, and internal_fields names any value only an Internal entry gave.
    private and private_fields work the same way for Private entries.
    """
    rows = {}
    def rank(item):
        source = item['source']
        return next((i for i, name in enumerate(SOURCE_ORDER) if source.startswith(name)), len(SOURCE_ORDER))
    for item in sorted(records, key=lambda r: (r.get('private', False), r.get('internal', False), rank(r))):
        slot = (key(item['institution']), item['kind'])
        if slot not in rows:
            rows[slot] = dict(item, sources=[item['source']], internal_fields=[], private_fields=[])
            continue
        row = rows[slot]
        if item['source'] not in row['sources']:
            row['sources'].append(item['source'])
        for field in ('start_year', 'end_year', 'detail'):
            if not row[field] and item[field]:
                row[field] = item[field]
                if item.get('internal') and not row.get('internal'):
                    row['internal_fields'].append(field)
                if item.get('private') and not row.get('private'):
                    row['private_fields'].append(field)
    return sorted(rows.values(), key=lambda r: (KIND_ORDER[r['kind']], r['end_year'] or r['start_year'] or 9999, r['institution']))


def _strip(rows, tag):
    out = []
    for row in rows:
        if row.get(tag):
            continue
        clean = dict(row, sources=list(row['sources']), **{f'{tag}_fields': []})
        for field in row.get(f'{tag}_fields') or []:
            clean[field] = '' if field == 'detail' else None
        out.append(clean)
    return out


def shown(rows):
    """Merged rows fit to show a user: nothing that rests only on a Private entry."""
    return _strip(rows, 'private')


def strip_internal(rows):
    """shown(), also without anything that rests only on Internal entries."""
    return _strip(shown(rows), 'internal')
