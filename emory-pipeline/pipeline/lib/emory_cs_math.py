"""Emory Computer Science and Mathematics faculty from the two public department sites.

Public pages only, robots.txt respected, at most one request per interval, receipts cached, no
contact address in the User-Agent. Emeriti and lecturers are kept; students and postdocs are not.
Identity is a personal email. A name match only produces a review candidate.
"""
from __future__ import annotations

import re
import urllib.error
import urllib.parse
import urllib.robotparser
from html.parser import HTMLParser

from lib.etd import PublicCache
from lib.identity import emails, name_key
from lib.oxford import BLOCK, evidence, has_research, lines, profile_text, squash

USER_AGENT = 'LabAtlas-refresh/1.0'
CS = 'Computer Science'
MATH = 'Mathematics'
# (department, listing, affiliated). math.emory.edu fails TLS verification, so it is not used.
LISTINGS = (
    (CS, 'https://computerscience.emory.edu/people/index.html', False),
    (CS, 'https://computerscience.emory.edu/people/affiliated-faculty.html', True),
    (MATH, 'https://mathematics.emory.edu/people/faculty-math.html', False),
)
# Mailbox names that belong to an office, never to a person.
OFFICE_MAILBOXES = {'cs', 'math', 'mathcs', 'computerscience', 'mathematics', 'qtm', 'info', 'contact', 'dept', 'admin'}
POSTDOC = re.compile(r'post[- ]?doc', re.I)
STUDENT = re.compile(r'\bstudent\b', re.I)
FACULTY_WORD = re.compile(r'professor|lecturer|instructor|faculty', re.I)
EMERITUS = re.compile(r'\bemerit', re.I)
HEADINGS = {'h2', 'h3', 'h4', 'h5', 'h6'}


class Directory(HTMLParser):
    """Person cards plus the biography pop-up each card links to."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.cards, self.bios = [], {}
        self.divs = []  # one label per open <div>: 'card', 'column', 'sidebar', 'bio:<id>' or ''
        self.field, self.heading, self.body = None, '', []

    def bio(self):
        ids = [label[4:] for label in self.divs if label.startswith('bio:')]
        return self.bios[ids[-1]] if ids else None

    def flush(self):
        """Close the biography section being collected."""
        bio, text = self.bio(), lines(''.join(self.body))
        if bio is not None and text:
            heading = squash(self.heading) or 'Untitled'
            bio['sections'][heading] = '\n'.join(filter(None, [bio['sections'].get(heading), text]))
        self.heading, self.body = '', []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        classes = (attributes.get('class') or '').split()
        identity, href = attributes.get('id') or '', attributes.get('href') or ''
        if tag == 'div':
            label = ''
            if 'card-contact' in classes:
                label = 'card'
                self.cards.append({'name': '', 'title': '', 'email': '', 'anchor': '',
                                   'tags': re.findall(r'[\w-]+', attributes.get('data-tags') or '')})
            elif 'modal' in classes and identity:
                label = 'bio:' + identity
                self.bios[identity] = {'sections': {}, 'links': [], 'email': ''}
            elif identity == 'modal-column':
                label = 'column'
            elif identity == 'modal-sidebar':
                label = 'sidebar'
            self.divs.append(label)
        in_card, mailto = 'card' in self.divs, href[7:].strip().lower() if href.startswith('mailto:') else ''
        if in_card:
            card = self.cards[-1]
            if tag == 'h5' and 'card-title' in classes:
                self.field = 'name'
            elif tag == 'h6' and 'card-subtitle' in classes:
                self.field = 'title'
            elif tag == 'a' and attributes.get('data-toggle') == 'modal':
                card['anchor'] = href.lstrip('#')
            elif tag == 'a' and mailto:
                card['email'] = card['email'] or mailto
        elif 'column' in self.divs:
            if tag in HEADINGS:
                self.flush()
                self.field = 'heading'
            elif tag in BLOCK:
                self.body.append('\n')
            if tag == 'a' and href.startswith('http') and self.bio() is not None:
                self.bio()['links'].append(href)
        elif 'sidebar' in self.divs and tag == 'a' and mailto and self.bio() is not None:
            self.bio()['email'] = self.bio()['email'] or mailto

    def handle_endtag(self, tag):
        if tag in HEADINGS:
            self.field = None
        if tag in BLOCK and 'column' in self.divs:
            self.body.append('\n')
        if tag == 'div' and self.divs:
            if self.divs[-1] == 'column':
                self.flush()
            self.divs.pop()

    def handle_data(self, data):
        if self.field in ('name', 'title') and 'card' in self.divs:
            self.cards[-1][self.field] += data
        elif self.field == 'heading':
            self.heading += data
        elif 'column' in self.divs:
            self.body.append(data)


def excluded(title):
    """Postdocs, and students unless the title is a faculty title."""
    return bool(POSTDOC.search(title) or (STUDENT.search(title) and not FACULTY_WORD.search(title)))


def parse_listing(body, department, url, affiliated):
    parser = Directory()
    parser.feed(body)
    parser.close()
    people = []
    for card in parser.cards:
        name, title = squash(card['name']), squash(card['title'])
        bio = parser.bios.get(card['anchor'], {'sections': {}, 'links': [], 'email': ''})
        if not name:
            raise ValueError(f'Department directory layout changed (card without a name): {url}')
        if excluded(title):
            continue
        page = f'{url}#{card["anchor"]}' if card['anchor'] else url
        people.append({'name': name, 'title': title, 'email': card['email'] or bio['email'], 'profile_url': page,
                       'emeritus': bool(EMERITUS.search(title)) or 'emeritus' in card['tags'],
                       'listings': [{'department': department, 'url': page, 'title': title, 'affiliated': affiliated}],
                       'sections': bio['sections'], 'links': bio['links'],
                       'evidence': evidence(bio['sections'], page)})
    if not parser.cards:
        raise ValueError(f'Department directory parsed to zero people; page layout changed: {url}')
    return people


def drop_shared_emails(people):
    """Blank office addresses: known office mailboxes, or one address listed under different names."""
    names = {}
    for person in people:
        if person['email']:
            names.setdefault(person['email'], set()).add(name_key(person['name']) or person['name'])
    for person in people:
        address = person['email']
        if address and (address.split('@')[0] in OFFICE_MAILBOXES or len(names[address]) > 1):
            person.update(email='', shared_email_removed=True)


def merge(people):
    """One entry per personal email; entries without one stay separate."""
    merged, by_email = [], {}
    for person in people:
        first = by_email.get(person['email']) if person['email'] else None
        if first is None:
            merged.append(person)
            if person['email']:
                by_email[person['email']] = person
            continue
        # A home listing supplies the title and page ahead of an affiliated one.
        if first['listings'][0]['affiliated'] and not person['listings'][0]['affiliated']:
            first.update(title=person['title'], profile_url=person['profile_url'])
        first['listings'] += person['listings']
        first['emeritus'] = first['emeritus'] or person['emeritus']
        for heading, text in person['sections'].items():
            first['sections'].setdefault(heading, text)
        first['links'] = list(dict.fromkeys(first['links'] + person['links']))
        first['evidence'] += [item for item in person['evidence']
                              if item['quote'] not in {kept['quote'] for kept in first['evidence']}]
    return merged


def scrape(cache, interval=1.0, offline=False, client=None):
    """Return every listed faculty member of both departments, one entry per person."""
    client = client or PublicCache(cache, USER_AGENT, interval, offline)
    rules, people = {}, []
    for department, url, affiliated in LISTINGS:
        host = urllib.parse.urlsplit(url).netloc
        if host not in rules:
            rules[host] = urllib.robotparser.RobotFileParser()
            try:
                rules[host].parse(client.get(f'https://{host}/robots.txt').splitlines())
            except urllib.error.HTTPError as error:
                if error.code != 404:  # no robots.txt means nothing is disallowed
                    raise
                rules[host].parse([])
        if not rules[host].can_fetch(USER_AGENT, url):
            raise ValueError(f'Disallowed by robots.txt: {url}')
        people += parse_listing(client.get(url), department, url, affiliated)
    drop_shared_emails(people)
    return sorted(merge(people), key=lambda person: (person['name'].split()[-1].casefold(), person['name']))


def atlas_rows(people, rows, roster):
    """Fold department faculty into the directory rows without duplicating anyone.

    Email match: annotate that row. No email match but a name match: hold with the candidate ids.
    Otherwise propose a new person who has a personal email and stated research; hold the rest.
    """
    by_email, by_name = {}, {}
    known = [(person['record_id'], [person.get('n'), *person.get('name_aliases', [])],
              [person.get('email'), person.get('emails'), person.get('email_aliases')]) for person in roster]
    known += [(row.get('record_id') or row.get('source_id'), [row.get('name')], [row.get('email')]) for row in rows]
    for identity, names, addresses in known:
        for address in emails(addresses):
            by_email.setdefault(address, set()).add(identity)
        for name in names:
            if name_key(name):
                by_name.setdefault(name_key(name), set()).add(identity)
    by_id = {row.get('record_id') or row.get('source_id'): row for row in rows}
    held = []
    for person in people:
        extra = {'department_listings': person['listings'], 'research_evidence': person['evidence']}
        hits = by_email.get(person['email'], set())
        named = by_name.get(name_key(person['name']), set())
        if len(hits) == 1:
            row = by_id[next(iter(hits))]
            row['department_listings'] = row.get('department_listings', []) + extra['department_listings']
            row['research_evidence'] = row.get('research_evidence', []) + extra['research_evidence']
            if person['emeritus']:
                row['emeritus'] = True
        elif hits or named:
            held.append({**person, 'held': 'possible existing person; review',
                         'candidate_ids': sorted(map(str, hits or named))})
        elif not person['email']:
            held.append({**person, 'held': 'no personal email'})
        elif not has_research(person):
            held.append({**person, 'held': 'no research stated on the department page'})
        else:
            departments = list(dict.fromkeys(item['department'] for item in person['listings']
                                             if not item['affiliated']))
            rows.append({'source_id': 'emory-dept:' + person['email'], 'name': person['name'],
                         'email': person['email'], 'title': person['title'], 'department': departments,
                         'url': person['profile_url'], 'bio': profile_text(person), 'emeritus': person['emeritus'],
                         'new_person': True, **extra,
                         'reason': 'Emory CS/Math public directory with stated research; new person, human review'})
    return rows, held
