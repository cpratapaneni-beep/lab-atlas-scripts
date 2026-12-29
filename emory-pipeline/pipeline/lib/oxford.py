"""Oxford College of Emory faculty from the public Oxford directory (all divisions).

Public pages only, robots.txt respected, at most one request per interval, receipts cached.
Every listed person is returned: non-faculty roles and people without research evidence are labelled,
never dropped. Research evidence is what the person's own profile states.
"""
from __future__ import annotations

import re
import urllib.parse
import urllib.robotparser
from html.parser import HTMLParser

from lib.etd import PublicCache
from lib.identity import emails

HOST = 'app.oxford.emory.edu'
ROOT = f'https://{HOST}/WebApps/Directory/index.cfm'
FACULTY_LIST = ROOT + '/search/%20/usertype/faculty'
# Division pages catch faculty the usertype filter misses. Both spellings are used by the directory.
DIVISIONS = ('Humanities', 'Natural Science and Mathematics', 'History and Social Science',
             'History and Social Sciences')
FACULTY_TITLE = re.compile(r'professor|instructor|lecturer|post[ -]?doc|faculty|chair\b', re.I)
RESEARCH_SENTENCE = re.compile(
    r'\b(?:my|his|her|their|current|ongoing)\s+(?:\w+\s+){0,2}(?:research|scholarship)\b'
    r'|\bresearch (?:interests?|focus(?:es)?|explores?|examines?|investigates?)\b'
    r'|\b(?:I|he|she|they) (?:study|studies|investigates?|researche?s)\b'
    r'|\bresearch (?:agenda|projects?)\b'
    r'|\b(?:academic|scholarly|current) interests (?:include|are|lie|have)\b'
    r'|\b(?:particularly|primarily) interested in\b', re.I)
PUBLISHED_SENTENCE = re.compile(r'\b(?:published|(?:co-)?authored|publications? (?:include|appear)|(?:is|am) the author of)\b', re.I)
GRANT_SENTENCE = re.compile(r'\b(?:NIH|NSF|NEH|National Science Foundation|National Institutes of Health)\b'
                            r'|\b(?:awarded|received|funded by)\b[^.]{0,80}\bgrant', re.I)
VOID = {'br', 'img', 'input', 'meta', 'link', 'hr', 'source', 'area', 'base', 'col', 'embed', 'wbr'}
BLOCK = {'p', 'li', 'div', 'h1', 'h2', 'h3', 'h4', 'br', 'tr', 'ul', 'ol'}


def squash(text):
    return ' '.join(str(text or '').split())


def lines(text):
    return '\n'.join(filter(None, (squash(line) for line in text.split('\n'))))


class Listing(HTMLParser):
    """One entry per <div class="one-person ..." data-userid="N">."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.people, self.field, self.depth = [], None, 0

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        classes = (attributes.get('class') or '').split()
        if tag == 'div' and 'one-person' in classes:
            self.people.append({'source_id': attributes.get('data-userid', ''), 'name': '', 'title': '',
                                'departments': [], 'email': '', 'profile_url': ''})
        if not self.people:
            return
        person, href = self.people[-1], attributes.get('href') or ''
        if tag == 'h3':
            self.field = 'name'
        elif tag == 'p' and 'title' in classes:
            self.field = 'title'
        elif tag == 'a' and '/index.cfm/view/' in href:
            person['profile_url'] = urllib.parse.urljoin(ROOT, href)
        elif tag == 'a' and '/index.cfm/search/' in href:
            self.field = 'department'
            person['departments'].append('')
        elif tag == 'a' and 'email' in classes and href.startswith('mailto:'):
            person['email'] = href[7:].strip().lower()

    def handle_endtag(self, tag):
        if (self.field, tag) in (('name', 'h3'), ('title', 'p'), ('department', 'a')):
            self.field = None

    def handle_data(self, data):
        if not self.people or not self.field:
            return
        person = self.people[-1]
        if self.field == 'department':
            person['departments'][-1] += data
        else:
            person[self.field] += data


class Profile(HTMLParser):
    """Sections of a profile page: {heading: text} for each <div class="... profile-section">."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.name, self.title, self.sections, self.links = '', '', {}, []
        self.field, self.stack, self.heading, self.body = None, 0, '', []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        classes = (attributes.get('class') or '').split()
        if tag == 'h1' and 'profile-name' in classes:
            self.field = 'name'
        elif 'profile-jobtitle' in classes:
            self.field = 'title'
        if self.stack:
            if tag not in VOID:
                self.stack += 1
            if tag in BLOCK:
                self.body.append('\n')
            if tag == 'h2':
                self.field = 'heading'
            if tag == 'a' and (attributes.get('href') or '').startswith('http'):
                self.links.append(attributes['href'])
        elif tag == 'div' and 'profile-section' in classes and 'profile-contact' not in classes:
            self.stack, self.heading, self.body = 1, '', []

    def handle_endtag(self, tag):
        if tag in ('h1', 'h2', 'h3'):
            self.field = None
        if self.stack and tag not in VOID:
            self.stack -= 1
            if tag in BLOCK:
                self.body.append('\n')
            if not self.stack:
                text = lines(''.join(self.body))
                if text:
                    self.sections[squash(self.heading) or 'Untitled'] = text

    def handle_data(self, data):
        if self.field == 'name':
            self.name += data
        elif self.field == 'title':
            self.title += data
        elif self.field == 'heading':
            self.heading += data
        elif self.stack:
            self.body.append(data)


def parse_listing(body):
    parser = Listing()
    parser.feed(body)
    for person in parser.people:
        person['name'], person['title'] = squash(person['name']), squash(person['title'])
        person['departments'] = [squash(value) for value in person['departments']]
    return parser.people


def parse_profile(body):
    parser = Profile()
    parser.feed(body)
    parser.close()
    return {'name': squash(parser.name), 'title': squash(parser.title),
            'sections': parser.sections, 'links': parser.links}


def evidence(sections, url):
    """Research evidence stated on the profile, each with the page it came from and a quote."""
    found = []
    for heading, text in sections.items():
        label = heading.casefold()
        if 'course' in label or 'education' in label:
            continue
        if 'research' in label:
            found.append({'kind': 'research_interests', 'url': url, 'quote': text[:300]})
        elif 'publication' in label:
            found.append({'kind': 'publication', 'url': url, 'quote': text[:300]})
        elif 'grant' in label:
            found.append({'kind': 'grant', 'url': url, 'quote': text[:300]})
        else:
            for sentence in re.split(r'(?<=[.!?])\s+|\n', text):
                for kind, pattern in (('grant', GRANT_SENTENCE), ('publication', PUBLISHED_SENTENCE),
                                      ('research_statement', RESEARCH_SENTENCE)):
                    if pattern.search(sentence) and not any(item['kind'] == kind for item in found):
                        found.append({'kind': kind, 'url': url, 'quote': sentence[:300]})
    return found


def role(person):
    """'faculty' by title, or by division when the directory leaves the title blank."""
    if person['title']:
        return 'faculty' if FACULTY_TITLE.search(person['title']) else 'non_faculty_title'
    academic = any(value.startswith(DIVISIONS) for value in person['departments'])
    return 'faculty_title_blank' if academic else 'non_faculty_title'


def scrape(cache, user_agent, interval=1.0, offline=False):
    """Return every person on the Oxford faculty list and division pages, with profile evidence."""
    client = PublicCache(cache, user_agent, interval, offline)
    robots = urllib.robotparser.RobotFileParser()
    robots.parse(client.get(f'https://{HOST}/robots.txt').splitlines())

    def get(url):
        if urllib.parse.urlsplit(url).netloc != HOST or not robots.can_fetch(user_agent, url):
            raise ValueError(f'Off-host or disallowed by robots.txt: {url}')
        return client.get(url)

    people = {}
    listings = [(FACULTY_LIST, True)] + [(f'{ROOT}/search/{urllib.parse.quote(name)}', False) for name in DIVISIONS]
    for url, on_faculty_list in listings:
        rows = parse_listing(get(url))
        if on_faculty_list and not rows:
            raise ValueError('Oxford faculty list parsed to zero people; page layout changed')
        for person in rows:
            # Division searches also return staff; only faculty-titled extras are added from them.
            if on_faculty_list or role(person) == 'faculty':
                people.setdefault(person['source_id'], {**person, 'listed_on': url,
                                                        'on_faculty_list': on_faculty_list})
    for person in people.values():
        person.update(role=role(person), sections={}, links=[], evidence=[])
        if person['profile_url']:
            profile = parse_profile(get(person['profile_url']))
            if not profile['name']:
                raise ValueError(f'Oxford profile layout changed: {person["profile_url"]}')
            person.update(sections=profile['sections'], links=profile['links'],
                          evidence=evidence(profile['sections'], person['profile_url']))
    return sorted(people.values(), key=lambda person: (person['name'].split()[-1].casefold(), person['name']))


def has_research(person):
    return bool(person['evidence'])


def atlas_rows(people, rows):
    """Fold Oxford people into the directory rows: annotate email matches, propose the rest with research.

    Returns (rows, held): `held` are faculty not proposed (no research evidence, or no email to key on).
    """
    by_email = {}
    for row in rows:
        for address in emails(row.get('email')):
            by_email.setdefault(address, []).append(row)
    held = []
    for person in people:
        if person['role'] == 'non_faculty_title' and not has_research(person):
            continue
        source_url = person['profile_url'] or person['listed_on']
        extra = {'oxford_profile': source_url, 'research_evidence': person['evidence']}
        hits = by_email.get(person['email'], [])
        if len(hits) == 1:
            hits[0].update(extra)
        elif has_research(person) and person['email'] and not hits:
            rows.append({'source_id': 'oxford:' + person['source_id'], 'name': person['name'],
                         'email': person['email'], 'title': person['title'], 'department': person['departments'],
                         'url': source_url, 'bio': profile_text(person), 'emeritus': False, 'new_person': True,
                         **extra, 'reason': 'Oxford College public directory profile with stated research; new person, human review'})
        else:
            held.append(person)
    return rows, held


def profile_text(person):
    """Research-related profile sections, else the biography."""
    chosen = [text for heading, text in person['sections'].items() if 'research' in heading.casefold()]
    return '\n'.join(chosen) or person['sections'].get('Untitled', '')
