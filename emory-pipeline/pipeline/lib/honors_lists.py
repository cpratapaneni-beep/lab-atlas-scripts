"""Honors-thesis advisors that departments and faculty publish themselves.

The list (data_static/honors_lists.json) and the de-duplication rules are a teammate's work
(scripts/honors_lists.py in his lab-atlas-scripts): the Anthropology and German Studies honors lists,
and honors theses faculty list on their own CVs. No student names. The thesis repository no longer
answers scripts, so this is what is openly posted elsewhere.

Rows are name-only identity candidates in the mentors row shape: they carry no email or record_id and
go through the same identity join and review flags as symposium and ETD advisor names.
"""
from __future__ import annotations

import json
import re
import unicodedata
from collections import defaultdict

from lib.identity import name_key
from lib.master_io import BASE

DATA = BASE / 'data_static' / 'honors_lists.json'


def title_key(title):
    """A teammate's normalised title: accents, case and punctuation folded, first 38 characters."""
    folded = unicodedata.normalize('NFKD', str(title or '')).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]', '', folded)[:38]


def advisor_key(row):
    return name_key(row.get('name')) or str(row.get('name') or '').casefold()


def honors_rows(existing=(), person=advisor_key, path=DATA):
    """Listed theses that `existing` rows do not already hold, as mentors rows.

    A titled thesis is a repeat when the same advisor has an Honors row with that title within a year.
    An untitled one is a repeat when the advisor has an unclaimed Honors row of that year from another
    source; each such row absorbs only one. `person` maps a row to its advisor.
    """
    held = defaultdict(list)

    def hold(row, via):
        year = str(row.get('year') or '')
        if row.get('program') == 'Honors' and year.isdigit():
            held[person(row)].append({'title': title_key(row.get('title')), 'year': int(year),
                                      'via': via, 'used': False})

    for row in existing:
        hold(row, None)
    output = []
    listed = json.loads(path.read_text(encoding='utf-8'))
    for entry in sorted(listed, key=lambda item: not item['title']):  # titled first, so blanks can be compared
        via, year, department = entry['via'], int(entry['year']), entry['dept']
        row = {'name': entry['advisor'], 'email': '', 'title': entry['title'], 'program': 'Honors',
               'year': str(year), 'term': '', 'url': entry['url'],
               'source_file': 'Honors thesis' + (f', {department}' if department else '') + f' ({via})',
               # 'evidence' is ignored by the change diff; the published page does not store "via" on its own.
               'evidence': {'via': via}, 'review_required': True,
               'reason': f'honors list ({via}): name-only identity candidate'}
        theses = held.get(person(row), [])
        if entry['title']:
            key = title_key(entry['title'])
            if any(old['title'] == key and abs(old['year'] - year) <= 1 for old in theses):
                continue
        else:
            match = next((old for old in theses
                          if old['year'] == year and old['via'] != via and not old['used']), None)
            if match:
                match['used'] = True
                continue
        output.append(row)
        hold(row, via)
    return output
