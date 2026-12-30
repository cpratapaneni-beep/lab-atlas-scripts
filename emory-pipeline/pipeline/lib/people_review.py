"""Persistent duplicate and degree review. This module never merges people."""
from __future__ import annotations

import re
from collections import defaultdict
from itertools import combinations
from pathlib import Path

from lib.identity import SUFFIXES, emails, strip_glued_degrees
from lib.master_io import read_rows, write_rows

DUPLICATE_FIELDS = ['my_verdict', 'your_decision (merge/keep separate)', 'id_a', 'name_a', 'email_a', 'pubs_a',
                    'id_b', 'name_b', 'email_b', 'pubs_b', 'your_decision']
DEGREE_FIELDS = ['id_a', 'id_b', 'degree', 'profile_a', 'profile_b', 'reason', 'your_check']


def pair_key(row):
    return tuple(sorted((str(row['id_a']), str(row['id_b']))))


def degree_tokens(value):
    if isinstance(value, list):
        return set(value)
    return {part.strip().upper().replace('.', '') for part in re.split(r'[,;/|\s]+', value or '') if part.strip()}


def display_degrees(value):
    degrees = degree_tokens(value)
    advanced = degrees - {'BA', 'BS'}
    return sorted(advanced or degrees)


def name_tokens(value):
    """Name words without the degree tail: 'John Public, MD, PhD' -> ['john', 'public']; 'Smith, Jane' -> ['jane', 'smith']."""
    text = strip_glued_degrees(value).casefold()
    if ',' in text:
        head, tail = text.split(',', 1)
        # Same rule as identity.name_key: a one-word head is "Surname, Given".
        text = head if len(head.split()) >= 2 else f'{tail} {head}'
    words = re.findall(r"[^\W\d_]+", text)
    while len(words) > 1 and words[-1] in SUFFIXES:
        words.pop()
    return words


def candidate_names(left, right, nicknames):
    a, b = name_tokens(left), name_tokens(right)
    if len(a) < 2 or len(b) < 2 or a[-1] != b[-1]:
        return False
    prefixes = {'md', 'mohammad', 'muhammad', 'mohammed', 'muhammed'}
    given_a, given_b = set(a[:-1]), set(b[:-1])
    def expand(words):
        return words | {nicknames.get(word, word) for word in words}
    return bool(expand(given_a - prefixes) & expand(given_b - prefixes)) or bool((given_a | given_b) & prefixes)


def read_optional(path):
    return read_rows(path) if path and Path(path).is_file() else []


def review_people(ctx, rows):
    config = ctx.settings['source']['directories']
    decision_root = Path(ctx.settings['master']['decisions'])
    prior = {}
    for path in [*config.get('duplicate_decision_files', []), str(decision_root / 'duplicate_people_candidates.csv'),
                 str(decision_root / 'known_separate.csv')]:
        for row in read_optional(path):
            key = pair_key(row)
            decision = row.get('your_decision') or row.get('your_decision (merge/keep separate)', '')
            previous = prior.get(key, {})
            old_decision = previous.get('your_decision') or previous.get('your_decision (merge/keep separate)', '')
            if decision and old_decision and decision != old_decision:
                raise ValueError(f'Conflicting duplicate decisions for {key}; reconcile review files')
            prior[key] = {**previous, **row, 'your_decision': decision or old_decision}
    roster = {person['record_id']: person for person in ctx.roster}
    current = {row['record_id']: row for row in rows}
    # Include absent people: their decided pairs remain auditable across refreshes.
    # Refreshed fields win, roster-only fields (publication list 'p', 'g') stay;
    # proposed new people exist only in the refreshed rows.
    persons = {key: {**roster.get(key, {}), 'name': roster.get(key, {}).get('n', ''), **current.get(key, {})}
               for key in [*roster, *(key for key in current if key not in roster)]}
    surname_groups = defaultdict(list)
    for identity, person in persons.items():
        words = name_tokens(person.get('name', ''))
        if words:
            surname_groups[words[-1]].append(identity)
    candidate_pairs = set(prior)
    for group in surname_groups.values():
        for a, b in combinations(sorted(group), 2):
            if candidate_names(persons[a].get('name'), persons[b].get('name'), config['nicknames']):
                candidate_pairs.add((a, b))
    email_groups = defaultdict(set)
    for identity, person in persons.items():
        for email in emails([person.get('email'), person.get('emails')]):
            email_groups[email].add(identity)
        for evidence in person.get('email_equivalence', []):
            if not evidence.get('url') or not evidence.get('verified_page'):
                raise ValueError('Email equivalence requires an archived verified public profile')
            for address in emails(evidence.get('emails')):
                email_groups[address].add(identity)
    for ids in email_groups.values():
        candidate_pairs.update(combinations(sorted(ids), 2))
    candidates, separate, degree_checks, degree_plan = [], [], [], []
    prior_degrees = {}
    for path in [*config.get('degree_decision_files', []), str(decision_root / 'degree_eye_check.csv')]:
        for row in read_optional(path):
            key = (*pair_key(row), row['degree'])
            old = prior_degrees.get(key)
            if old and old.get('your_check') and row.get('your_check') and old['your_check'] != row['your_check']:
                raise ValueError(f'Conflicting degree decisions for {key}')
            if row.get('your_check') or key not in prior_degrees:
                prior_degrees[key] = row
    for a, b in sorted(candidate_pairs):
        old = prior.get((a, b), {})
        left, right = persons.get(a, {}), persons.get(b, {})
        row = {field: old.get(field, '') for field in DUPLICATE_FIELDS}
        row.update(id_a=a, id_b=b)
        for suffix, person in [('a', left), ('b', right)]:
            if person:
                row.update({f'name_{suffix}': person.get('name', ''), f'email_{suffix}': person.get('email', ''),
                            f'pubs_{suffix}': len(person.get('p', []))})
        row['my_verdict'] = old.get('my_verdict') or 'candidate only: email evidence or surname/given-name rule; review profiles'
        decision = row['your_decision'].strip().casefold()
        if decision not in ('', 'merge', 'keep separate'):
            raise ValueError(f'Unknown duplicate decision: {row["your_decision"]}')
        if decision == 'keep separate':
            separate.append(row)
            continue
        candidates.append(row)
        if decision == 'merge' and left and right:
            da, db = degree_tokens(left.get('degrees', left.get('g', ''))), degree_tokens(right.get('degrees', right.get('g', '')))
            kept = set(da & db)
            for degree in sorted(da ^ db):
                check = {**{field: '' for field in DEGREE_FIELDS}, 'id_a': a, 'id_b': b, 'degree': degree,
                         'profile_a': left.get('url', left.get('u', '')), 'profile_b': right.get('url', right.get('u', '')),
                         'reason': 'degree on one record only'}
                check['your_check'] = prior_degrees.get((a, b, degree), {}).get('your_check', '')
                if check['your_check'] not in ('', 'keep', 'drop'):
                    raise ValueError('Degree your_check must be keep/drop or blank')
                if check['your_check'] == 'keep':
                    kept.add(degree)
                degree_checks.append(check)
            degree_plan.append({'id_a': a, 'id_b': b, 'automatically_kept': sorted(da & db), 'display_degrees': display_degrees(list(kept)),
                                'reason': 'proposal only; no people merged'})
    for identity, person in persons.items():
        words = person.get('name', '').casefold().split()
        if words and words[0].rstrip('.') == 'md' and 'MD' in degree_tokens(person.get('degrees', person.get('g', ''))):
            key = (identity, identity, 'MD')
            degree_checks.append({'id_a': identity, 'id_b': identity, 'degree': 'MD',
                                  'profile_a': person.get('url', person.get('u', '')), 'profile_b': '',
                                  'reason': 'Md name prefix may have been parsed as MD degree',
                                  'your_check': prior_degrees.get(key, {}).get('your_check', '')})
    # Preserve historical eye checks even when a record or degree disappears.
    present = {(*pair_key(row), row['degree']) for row in degree_checks}
    degree_checks.extend(row for key, row in prior_degrees.items() if key not in present)
    for directory in (ctx.out / 'review', decision_root):
        write_rows(directory / 'duplicate_people_candidates.csv', candidates, DUPLICATE_FIELDS)
        write_rows(directory / 'known_separate.csv', separate, DUPLICATE_FIELDS)
        write_rows(directory / 'degree_eye_check.csv', degree_checks, DEGREE_FIELDS)
        write_rows(directory / 'degree_merge_proposals.csv', degree_plan)
    return {'duplicate_candidates': len(candidates), 'known_separate': len(separate), 'degree_eye_checks': len(degree_checks)}
