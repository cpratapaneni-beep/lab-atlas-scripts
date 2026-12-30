#!/usr/bin/env python3
"""Run the master refresh for Oxford College faculty only, then write one review file.

    python pipeline/tools/oxford_scope.py prepare --page <current Atlas page>
    python pipeline/atlas.py run --page out/oxford/page.html --out out/oxford --no-gdbbs
    python pipeline/tools/oxford_scope.py report --run pipeline/out/oxford/master/<run>

(atlas.py runs from pipeline/, so its --page and --out are relative to pipeline/.)

`prepare` scrapes Oxford, marks who the page already lists (by email) and writes a roster-only page so
that live requests are limited to Oxford people. `report` never changes the Atlas page.
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.dont_write_bytecode = True
BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))

from lib import oxford
from lib.atlas_page import people, read_page
from lib.identity import emails, name_key
from lib.master_io import read_rows, write_json, write_rows

OUT = BASE / 'out' / 'oxford'
DIVISION_NAMES = {'History and Social Science': 'History and Social Sciences'}


def compare(found, roster):
    """Label each Oxford person: already listed (email), possible match (name only) or new."""
    by_email, by_name = defaultdict(list), defaultdict(list)
    for person in roster:
        for address in emails([person.get('email'), person.get('emails')]):
            by_email[address].append(person)
        if name_key(person.get('n')):
            by_name[name_key(person.get('n'))].append(person)
    for person in found:
        hits = by_email.get(person['email'], [])
        named = by_name.get(name_key(person['name']), [])
        if len(hits) == 1:
            person.update(status='already_listed', atlas_id=hits[0]['record_id'], atlas_name=hits[0]['n'])
        elif hits or named:
            person.update(status='possible_existing', atlas_id=';'.join(p['record_id'] for p in hits or named),
                          atlas_name=';'.join(p['n'] for p in hits or named))
        else:
            person.update(status='new', atlas_id='', atlas_name='')


def in_scope(person):
    return bool(person['email']) and (person['role'] != 'non_faculty_title' or oxford.has_research(person))


def scoped_page(blocks, roster, found):
    """A page holding only in-scope Oxford people; existing records are copied unchanged."""
    atlas = blocks['atlasdata']
    known = {person['record_id']: person['slot'] for person in roster}
    insts = [*atlas['insts'], {'k': 'Oxford', 'label': 'Oxford College'}]
    depts = list(atlas.get('depts', []))
    added = {}
    pis = []
    for person in filter(in_scope, found):
        if person['status'] == 'already_listed':
            record = dict(atlas['pis'][known[person['atlas_id']]], id=person['atlas_id'])
        else:
            indices = []
            for name in person['departments']:
                name = DIVISION_NAMES.get(name, name)
                if name not in added:
                    added[name] = len(depts)
                    depts.append({'n': name})
                indices.append(added[name])
            record = {'id': 'ox-' + person['source_id'], 'n': person['name'], 'e': person['email'],
                      'i': [len(insts) - 1], 'd': indices, 'g': '', 'p': [], 'designation': person['title'],
                      'u': person['profile_url']}
        pis.append(record)
    scoped = dict(atlas, insts=insts, depts=depts, pis=pis)
    history = blocks.get('surehist', {})
    payload = {'atlasdata': scoped, 'surehist': history}
    return ''.join(f'<script type="application/json" id="{name}">'
                   + json.dumps(value, ensure_ascii=False).replace('</', '<\\/') + '</script>\n'
                   for name, value in payload.items())


def prepare(args):
    blocks = read_page(args.page)
    roster = people(blocks)
    found = oxford.scrape(BASE / 'cache' / 'oxford', args.user_agent)
    compare(found, roster)
    OUT.mkdir(parents=True, exist_ok=True)
    write_json(OUT / 'people.json', {'page': str(Path(args.page).resolve()), 'people': found})
    (OUT / 'page.html').write_text(scoped_page(blocks, roster, found), encoding='utf-8')
    faculty = [p for p in found if p['role'] != 'non_faculty_title']
    print(f'oxford: {len(found)} listed, {len(faculty)} faculty, '
          f'{sum(map(oxford.has_research, faculty))} with profile research evidence, '
          f'{sum(map(in_scope, found))} in the scoped page -> {OUT / "page.html"}')


def grouped(path, field='record_id'):
    rows = defaultdict(list)
    for row in read_rows(path) if path.is_file() else []:
        rows[str(row[field])].append(row)
    return rows


def report(args):
    run = Path(args.run).resolve()
    saved = json.loads((OUT / 'people.json').read_text(encoding='utf-8'))
    found = saved['people']
    papers_run = Path(args.publications_run or run)
    proven, grants = grouped(papers_run / 'snapshot/publications.jsonl'), grouped(run / 'snapshot/grants.jsonl')
    mentors = grouped(Path(args.mentors_run or run) / 'snapshot/mentors.jsonl')
    review = grouped(papers_run / 'publications_review.csv')
    nih_review = defaultdict(list)
    for path in run.glob('raw/grants/*/export/review_candidates.csv'):
        for key, rows in grouped(path, 'faculty_id').items():
            # Person-targeted queries return every namesake nationwide; only Emory awards are worth a look.
            nih_review[key] += sorted({row['project_family'] for row in rows if row['organization'] == 'EMORY UNIVERSITY'})
    table = []
    for person in found:
        rid = person['atlas_id'] if person['status'] == 'already_listed' else 'ox-' + person['source_id']
        papers = [row for row in proven.get(rid, []) if str(row.get('reason', '')).startswith('PubMed ')]
        awards = grants.get(rid, [])
        evidence = list(person['evidence'])
        evidence += [{'kind': 'pubmed_email_proven', 'url': f'https://pubmed.ncbi.nlm.nih.gov/{row["pmid"]}/',
                      'quote': row.get('title', '')} for row in papers]
        evidence += [{'kind': 'nih_grant_confirmed', 'url': row.get('url', ''), 'quote': row.get('title', '')}
                     for row in awards]
        caveats = []
        if person['status'] == 'possible_existing':
            caveats.append(f'name matches page record(s) {person["atlas_id"]} with a different email')
        if person['role'] == 'non_faculty_title':
            caveats.append('directory title is not a faculty title')
        if person['role'] == 'faculty_title_blank':
            caveats.append('directory shows no title')
        if not person['profile_url']:
            caveats.append('no Oxford profile page')
        if evidence and all(item['kind'] in ('research_statement', 'grant', 'publication')
                            and len(item['quote']) <= 300 for item in evidence) \
                and not any('research' in heading.casefold() or 'publication' in heading.casefold()
                            for heading in person['sections']):
            caveats.append('evidence is a biography sentence matched by keyword; read the quote')
        if not person['email']:
            caveats.append('no email, cannot be keyed')
        held = review.get(rid, [])
        emailed = [row for row in held if row['why'].startswith('own email')]
        pending = [row for row in held if not row['why'].startswith('own email')]
        if emailed:
            caveats.append(f'own email is on {len(emailed)} PubMed paper(s) under a differently spelled name '
                           f'(PMID {", ".join(row["pmid"] for row in emailed)}): likely theirs, confirm')
        if pending:
            caveats.append(f'{len(pending)} name-only PubMed matches, not accepted')
        if nih_review.get(rid):
            caveats.append(f'possible Emory NIH award(s), name only, not accepted: {", ".join(nih_review[rid])}')
        if mentors.get(rid):
            caveats.append(f'{len(mentors[rid])} mentor records matched by name only')
        table.append({
            'name': person['name'], 'title': person['title'], 'division': '; '.join(person['departments']),
            'email': person['email'], 'status': person['status'], 'atlas_id': person['atlas_id'],
            'role': person['role'], 'has_research': 'yes' if evidence else 'no',
            'evidence_kinds': '; '.join(sorted({item['kind'] for item in evidence})),
            'evidence_urls': ' '.join(dict.fromkeys(item['url'] for item in evidence if item['url'])),
            'evidence_quote': evidence[0]['quote'] if evidence else '',
            'pubmed_proven': len(papers), 'pubmed_name_only': len(pending),
            'pubmed_email_other_spelling': len(emailed), 'nih_confirmed': len(awards),
            'nih_name_only': len(nih_review.get(rid, [])), 'mentor_name_matches': len(mentors.get(rid, [])),
            'profile_url': person['profile_url'] or person['listed_on'], 'caveats': '; '.join(caveats)})
    faculty = [row for row in table if row['role'] != 'non_faculty_title']
    groups = {
        'proposed_new': [r for r in table if r['has_research'] == 'yes' and r['status'] != 'already_listed'],
        'already_listed': [r for r in table if r['status'] == 'already_listed'],
        'faculty_without_evidence': [r for r in faculty
                                     if r['has_research'] == 'no' and r['status'] != 'already_listed'],
        'non_faculty_without_evidence': [r for r in table if r['role'] == 'non_faculty_title'
                                         and r['has_research'] == 'no' and r['status'] != 'already_listed'],
    }
    if sum(map(len, groups.values())) != len(table):
        raise ValueError('Review groups do not cover every Oxford person exactly once')
    columns = list(table[0])
    for name, rows in groups.items():
        write_rows(OUT / f'{name}.csv', rows, columns)
    counts = {'listed': len(table), 'faculty': len(faculty),
              'faculty_with_research': sum(r['has_research'] == 'yes' for r in faculty),
              **{name: len(rows) for name, rows in groups.items()}}
    text = ['# Oxford College: proposed additions (review only, no page changed)', '',
            f'Compared against: {saved["page"]}', f'Run: {run}', f'Counts: {counts}', '',
            'Before accepting anything:',
            '- "New" means not on the compared page by email. A newer page may already list some of these people.',
            '- Research evidence is what the Oxford profile says, plus email-proven PubMed papers',
            '  and confirmed NIH awards. Name-only matches are listed as caveats and are not accepted.',
            '- The directory source also proposes shorter titles and an "Oxford College" department from the Emory',
            '  API; the Oxford titles in the CSV files are the ones to use.', '', '## sources', '']
    statuses = json.loads((run / 'changes.json').read_text(encoding='utf-8'))['sources']
    if args.mentors_run:
        other = Path(args.mentors_run) / 'changes.json'
        statuses['mentors'] = json.loads(other.read_text(encoding='utf-8'))['sources']['mentors']
    text += [f'- {name}: {status["status"]}' for name, status in statuses.items()] + ['']
    for name, rows in groups.items():
        text += [f'## {name.replace("_", " ")} ({len(rows)})', '']
        for row in sorted(rows, key=lambda r: (r['division'], r['name'])):
            line = f'- **{row["name"]}**, {row["title"] or "no title"} ({row["division"]})'
            if row['has_research'] == 'yes':
                line += f' - {row["evidence_kinds"]} - [profile]({row["profile_url"]})'
            if row['caveats']:
                line += f' - caveat: {row["caveats"]}'
            text.append(line)
        text.append('')
    (OUT / 'REVIEW.md').write_text('\n'.join(text), encoding='utf-8')
    print(counts)
    print(f'Review file: {OUT / "REVIEW.md"}')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    first = commands.add_parser('prepare')
    first.add_argument('--page', default=str(BASE / 'inputs' / 'page.html'))
    first.add_argument('--user-agent', default='LabAtlas-refresh/1.0')
    second = commands.add_parser('report')
    second.add_argument('--run', required=True)
    second.add_argument('--publications-run', help='Take PubMed results from this run instead')
    second.add_argument('--mentors-run', help='Take mentor matches from this run instead')
    args = parser.parse_args()
    {'prepare': prepare, 'report': report}[args.command](args)


if __name__ == '__main__':
    main()
