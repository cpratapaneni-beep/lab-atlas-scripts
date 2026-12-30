"""NIH RePORTER fetch and identity matching for the grants source (stdlib only).

Adapted from a teammate's nih_reporter_verify.py (fetch_all, check_schema, Matcher,
and the latest-budget-year activity rule of build). Page patching and money
totals are not part of this collector.

Identity: a PI is confirmed for an Atlas record only when the gates of
lib/nih_auto_approve.py hold (name-compatible PI, the NIH profile holds an Emory
grant, one Emory profile per person, one person per profile) and the name agrees
strictly (exact surname, first name or initial, no contradicting middle name).
Looser matches (nickname, shortened first name, part of a double surname) only
widen the ambiguity check and produce review rows.
"""
from __future__ import annotations

import collections
import datetime as dt
import hashlib
import http.client
import json
import re
import time
import unicodedata
import urllib.error
import urllib.request

from lib.master_io import write_json, write_rows
from lib.namesakes import displays, tokens

API = 'https://api.reporter.nih.gov/v2/projects/search'
USER_AGENT = 'LabAtlas'  # no contact address
MIN_INTERVAL = 1.05      # seconds between request starts
PAGE = 500               # the API's largest page
MAX_RECORDS = 15000      # the API refuses offsets of 15,000 and above
FISCAL_YEARS = 6         # a still-active award's latest record can be years old
MIN_ACTIVE_PROJECTS = 300  # Emory holds far more; fewer means the search went wrong
ORG_QUERIES = ['EMORY', "CHILDREN'S HEALTHCARE OF ATLANTA"]
ORG_KEEP = re.compile(r"EMORY|CHILDREN'?S HEALTHCARE OF ATLANTA", re.I)
REQUIRED = ['appl_id', 'fiscal_year', 'core_project_num', 'project_title', 'award_amount',
            'principal_investigators', 'project_end_date', 'organization', 'subproject_id']
FIELDS = REQUIRED + ['project_num', 'activity_code', 'project_detail_url']
SUFFIX = {'jr', 'sr', 'ii', 'iii', 'iv', 'md', 'phd', 'mph', 'dr'}
NICK = {'bill': 'william', 'will': 'william', 'bob': 'robert', 'rob': 'robert', 'jim': 'james',
        'jimmy': 'james', 'mike': 'michael', 'tom': 'thomas', 'dan': 'daniel', 'dave': 'david',
        'chris': 'christopher', 'kate': 'katherine', 'katie': 'katherine', 'liz': 'elizabeth',
        'beth': 'elizabeth', 'joe': 'joseph', 'steve': 'stephen', 'greg': 'gregory',
        'tony': 'anthony', 'andy': 'andrew', 'rick': 'richard', 'dick': 'richard',
        'ted': 'edward', 'ed': 'edward', 'jeff': 'jeffrey', 'matt': 'matthew', 'nick': 'nicholas',
        'sam': 'samuel', 'ben': 'benjamin', 'alex': 'alexander', 'jen': 'jennifer',
        'jenny': 'jennifer', 'sue': 'susan', 'pat': 'patricia', 'peggy': 'margaret',
        'meg': 'margaret', 'jon': 'jonathan', 'nate': 'nathan', 'zeke': 'ezequiel'}
REVIEW_FIELDS = ['record_id', 'name', 'pi_name', 'profile_id', 'appl_id', 'project', 'title', 'why']


class StopRun(RuntimeError):
    """Anything that would make the output wrong: the run ends and says why."""


# ------------------------------------------------------------------ fetching
def post(body, tries=6):
    data = json.dumps(body).encode('utf-8')
    wait = 2.0
    for attempt in range(tries):
        request = urllib.request.Request(API, data=data, method='POST', headers={
            'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                return json.loads(response.read().decode('utf-8'))
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == tries - 1:
                raise StopRun(f'RePORTER answered HTTP {error.code}: {error.read()[:300]}') from error
        except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError) as error:
            if attempt == tries - 1:
                raise StopRun(f'could not read RePORTER: {error}') from error
        time.sleep(wait)  # always longer than MIN_INTERVAL
        wait *= 2


def check_schema(record):
    missing = [key for key in REQUIRED if key not in record]
    if missing:
        raise StopRun(f'RePORTER records are missing {missing}; fields present: {sorted(record)}. '
                      'The API has changed shape.')
    for pi in record.get('principal_investigators') or []:
        absent = [key for key in ('first_name', 'last_name') if key not in pi]
        if absent:
            raise StopRun(f'PI records are missing {absent}; fields present: {sorted(pi)}')


def fetch_all(fiscal_years, poster=None, interval=MIN_INTERVAL, cache=None, log=print):
    """Every record of each organisation query and fiscal year, reconciled with the API's own total.

    cache: a folder of page responses, so a resumed run repeats no request. A query
    that fails reconciliation drops its own pages, so a retry asks again.
    """
    poster = poster or post
    interval = max(interval, MIN_INTERVAL)
    options = {'fields': True, 'sort': True}
    last = [None]
    out = {}

    def ask(body, used):
        path = None
        if cache:
            path = cache / (hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest() + '.json')
            used.append(path)
            if path.is_file():
                return json.loads(path.read_text(encoding='utf-8'))
        if last[0] is not None:
            time.sleep(max(0, last[0] + interval - time.monotonic()))
        last[0] = time.monotonic()
        answer = poster(body)
        if path:
            write_json(path, answer)
        return answer

    def query(organisation, year, used):
        offset, total, found = 0, None, {}
        while True:
            body = {'criteria': {'org_names': [organisation], 'fiscal_years': [year]},
                    'offset': offset, 'limit': PAGE}
            if options['fields']:
                body['include_fields'] = [''.join(word.capitalize() for word in name.split('_')) for name in FIELDS]
            if options['sort']:
                body.update(sort_field='appl_id', sort_order='asc')
            try:
                answer = ask(body, used)
            except StopRun as error:
                # An API that refuses the sort key or a field name is asked for less.
                option = next((name for name in ('sort', 'fields') if options[name]), None)
                if offset or option is None or 'HTTP 400' not in str(error):
                    raise
                options[option] = False
                continue
            count = (answer.get('meta') or {}).get('total')
            rows = answer.get('results')
            if not isinstance(count, int) or count < 0 or not isinstance(rows, list):
                raise StopRun(f'{organisation} FY{year}: response lacks a result total or result list')
            if total is None:
                total = count
                if total > MAX_RECORDS:
                    raise StopRun(f'{organisation} FY{year} holds {total} records, past what RePORTER '
                                  'will page through; the query needs splitting')
            elif count != total:
                raise StopRun(f'{organisation} FY{year}: the total changed during paging ({total} to {count})')
            try:
                for record in rows:
                    check_schema(record)
            except StopRun:
                if not options['fields']:
                    raise
                # The trimmed field list did not bring back what is needed: start again with everything.
                options['fields'] = False
                offset, total, found = 0, None, {}
                continue
            found.update((record['appl_id'], record) for record in rows)
            offset += PAGE
            if not rows or offset >= total:
                break
        if len(found) != total:
            raise StopRun(f'{organisation} FY{year}: RePORTER reported {total} records but {len(found)} '
                          'distinct ones came back (a page was short or repeated)')
        return found

    for year in fiscal_years:
        for organisation in ORG_QUERIES:
            used = []
            try:
                found = query(organisation, year, used)
            except StopRun:
                for path in used:
                    path.unlink(missing_ok=True)
                raise
            out.update(found)
            log(f'grants: FY{year} {organisation}: {len(found)} records')
    return list(out.values())


# ------------------------------------------------------------------ names
def fold(value):
    decomposed = unicodedata.normalize('NFKD', value or '')
    return ''.join(char for char in decomposed if not unicodedata.combining(char)).lower()


def split_atlas_name(name):
    """'Mary-Ann O'Neil Jr.' -> ('mary-ann', 'oneil'); None without both parts."""
    name = re.sub(r'^\(no\s*first\s*name\)\s*', '', name or '', flags=re.I)
    name = re.sub(r'\([^)]*\)', ' ', name)
    words = [word for word in re.split(r'[\s,]+', fold(name).replace('.', ' ')) if word and word not in SUFFIX]
    words = [word for word in (re.sub(r'[^a-z\-]', '', word) for word in words) if word]
    return (words[0], words[-1]) if len(words) >= 2 else None


def canon_first(first):
    first = re.sub(r'[^a-z]', '', first)
    return NICK.get(first, first)


def compatible(left, right):
    """Loose first-name agreement (nickname or prefix): used to find candidates only."""
    a, b = canon_first(left), canon_first(right)
    return bool(a and b) and (a.startswith(b) or b.startswith(a))


def strict_match(display, pi_name):
    """The collector's confirmation rule: exact surname, first name or initial, middles not contradicting."""
    a = tokens(re.sub(r'\([^)]*\)', ' ', display or ''))
    b = tokens(pi_name)
    if len(a) < 2 or len(b) < 2 or a[-1] != b[-1]:
        return False

    def part(x, y):
        return x == y or (min(len(x), len(y)) == 1 and x[0] == y[0])

    return part(a[0], b[0]) and all(part(x, y) for x, y in zip(a[1:-1], b[1:-1]))


def pi_name(pi):
    return ' '.join(filter(None, [pi.get('first_name'), pi.get('middle_name'), pi.get('last_name')]))


class Matcher:
    """Atlas people a RePORTER PI name could be. Identity is the record_id."""
    def __init__(self, roster):
        self.names = {str(person['record_id']): displays(person) for person in roster}
        # Whole surnames and fragments of hyphenated ones are kept apart: a fragment
        # is consulted only when no whole surname fits.
        self.full = collections.defaultdict(set)
        self.initial = collections.defaultdict(set)
        self.part = collections.defaultdict(set)
        self.surnames = collections.defaultdict(set)
        self.firsts = collections.defaultdict(set)
        for rid, names in self.names.items():
            for name in names:
                split = split_atlas_name(name)
                if not split:
                    continue
                first, last = split
                self.firsts[rid].add(first)
                words = tokens(re.sub(r'\([^)]*\)', ' ', name))
                if words:
                    self.surnames[words[-1]].add(rid)
                for surname in {last, last.replace('-', '')}:
                    self.full[surname, canon_first(first)].add(rid)
                    self.initial[surname, first[:1]].add(rid)
                if '-' in last:
                    for fragment in last.split('-'):
                        if len(fragment) >= 3:
                            self.part[fragment, canon_first(first)].add(rid)

    def loose(self, pi):
        """Best tier that hits: whole name, initial, part of a double surname."""
        first = canon_first((fold(pi.get('first_name')).split() or [''])[0])
        last = re.sub(r'[^a-z\-]', '', fold(pi.get('last_name')).strip().replace(' ', '-'))
        if not first or not last:
            return set()
        for surname in (last, last.replace('-', '')):
            if self.full.get((surname, first)):
                return set(self.full[surname, first])
        found = {rid for rid in self.initial.get((last, first[:1]), ())
                 if any(compatible(own, first) for own in self.firsts[rid])}
        if found:
            return found
        if self.part.get((last, first)):
            return set(self.part[last, first])
        return set().union(*(self.full.get((piece, first), set()) for piece in last.split('-')))

    def candidates(self, pi):
        """(everyone this PI could be, the subset whose name agrees strictly)."""
        name = pi_name(pi)
        words = tokens(name)
        strict = {rid for rid in self.surnames.get(words[-1], ()) if words and
                  any(strict_match(own, name) for own in self.names[rid])} if words else set()
        return self.loose(pi) | strict, strict


# ------------------------------------------------------------------ the model
def family(record):
    """Project key, as the collector's export groups it: contracts and unknown mechanisms stay per application."""
    core = record.get('core_project_num') or ''
    if (record.get('activity_code') or '').startswith('N') or not re.fullmatch(r'[A-Z][A-Z0-9]{2}[A-Z]{2}\d{6}', core):
        return f'record:{record["appl_id"]}'
    return f'grant:{core}'


def organisation(record):
    return (record.get('organization') or {}).get('org_name') or ''


def match(records, roster, today):
    """Pure decision step: (confirmed relationship rows for grant_rows, rows for human review)."""
    kept = [record for record in records if ORG_KEEP.search(organisation(record))]
    projects = collections.defaultdict(list)
    for record in kept:
        projects[family(record)].append(record)

    # Activity: the latest budget year's project end date is today or later.
    active = {}
    for key, rows in projects.items():
        year = max(row['fiscal_year'] for row in rows)
        end = max((row.get('project_end_date') or '')[:10] for row in rows if row['fiscal_year'] == year)
        active[key] = bool(end) and end >= today

    matcher = Matcher(roster)
    names = {str(person['record_id']): person.get('n', '') for person in roster}
    seen, profiles_of, people_of, emory = [], collections.defaultdict(set), collections.defaultdict(set), set()
    for record in kept:
        for pi in record.get('principal_investigators') or []:
            profile = str(pi.get('profile_id') or '')
            linked, strict = matcher.candidates(pi)
            seen.append((record, pi, profile, linked, strict))
            if not profile:
                continue
            people_of[profile] |= linked
            for rid in linked:
                profiles_of[rid].add(profile)
            if 'EMORY' in organisation(record).upper():
                emory.add(profile)

    accepted, review = collections.defaultdict(list), {}
    for record, pi, profile, linked, strict in seen:
        everyone = people_of.get(profile) or linked
        rid = next(iter(everyone)) if len(everyone) == 1 else ''
        if not everyone:
            why = 'no Atlas person by that name'
        elif not profile:
            why = 'RePORTER gives no profile id'
        elif len(everyone) > 1:
            why = f'name or NIH profile fits {len(everyone)} Atlas people'
        elif profile not in emory:
            why = 'NIH profile holds no Emory grant'
        elif len(profiles_of[rid] & emory) > 1:
            why = 'several Emory NIH profiles fit this person'
        elif rid not in strict:
            why = 'nickname, shortened or partial name only'
        else:
            accepted[rid, family(record)].append((record, profile))
            continue
        key = family(record)
        review[profile or pi_name(pi), key] = {
            'record_id': ';'.join(sorted(everyone)), 'name': '; '.join(sorted(names[item] for item in everyone)),
            'pi_name': pi_name(pi), 'profile_id': profile, 'appl_id': str(record['appl_id']),
            'project': key, 'title': (record.get('project_title') or '').strip(), 'why': why}

    confirmed = []
    for (rid, key), found in sorted(accepted.items()):
        # A PI of the whole award is listed under it; component titles count only for component leads.
        parents = [item for item in found if not item[0].get('subproject_id')]
        for record, profile in parents or found:
            appl = str(record['appl_id'])
            confirmed.append({
                'faculty_id': rid, 'appl_id': appl, 'project_family': key,
                'title': (record.get('project_title') or '').strip(), 'is_active': str(active[key]),
                'fiscal_year': str(record['fiscal_year']),
                'url': record.get('project_detail_url') or f'https://reporter.nih.gov/project-details/{appl}',
                'reason': 'NIH RePORTER: name-compatible PI, unique Emory NIH profile',
                'evidence_ids': f'reporter:appl_id={appl};profile_id={profile}'})
    return confirmed, [review[key] for key in sorted(review)]


def keep_page_entries(rows, baseline, application_id):
    """Add every shipped grant the fetch did not reproduce: a narrower search never proposes a removal.

    Entries without an application ID are left out here; normalize() already keeps them.
    """
    keys = {(str(row['record_id']), str(row['item_id'])) for row in rows}
    applications = {(str(row['record_id']), appl) for row in rows for appl in row.get('nih_appl_ids', [])}
    return rows + [dict(row) for row in baseline
                   if application_id(row)
                   and (str(row['record_id']), str(row['item_id'])) not in keys
                   and (str(row['record_id']), application_id(row)) not in applications]


def current_fiscal_year(today):
    date = dt.date.fromisoformat(today)
    return date.year + 1 if date.month >= 10 else date.year


def collect(request, roster, directory, poster=None, today=None):
    """Fetch, match and write grants_review.csv; returns the confirmed relationship rows."""
    config = request['config']
    today = today or dt.date.today().isoformat()
    year = current_fiscal_year(today)
    records = fetch_all(range(year - FISCAL_YEARS + 1, year + 1), poster=poster,
                        interval=config['request_interval'], cache=directory / 'reporter_cache')
    confirmed, review = match(records, roster, today)
    projects = collections.defaultdict(str)
    for record in records:
        if ORG_KEEP.search(organisation(record)):
            key = family(record)
            projects[key] = max(projects[key], (record.get('project_end_date') or '')[:10])
    active = sum(end >= today for end in projects.values())
    minimum = config.get('min_active_projects', MIN_ACTIVE_PROJECTS)
    if active < minimum:
        raise StopRun(f'only {active} active projects came back; expected at least {minimum}')
    write_rows(directory / 'grants_review.csv', review, REVIEW_FIELDS)
    print(f'grants: {len(records)} records, {active} active projects, {len(confirmed)} confirmed '
          f'person-applications, {len(review)} rows in grants_review.csv', flush=True)
    return confirmed
