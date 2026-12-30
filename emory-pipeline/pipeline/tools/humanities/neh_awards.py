"""National Endowment for the Humanities awards made to Emory, matched to Atlas people.

Written by a teammate (scripts/ecas_humanities/neh_awards.py); adapted to read the Atlas roster and write
only under --out.

Source: NEH's public CSV files, one per decade (https://catalog.data.gov, "NEH grant data"), CC0. An
award counts only when NEH lists Emory as the institution and a participant's first and last name fit
exactly one person in the roster. People named by --department/--record (the humanities faculty) win
a tie; anyone else matches only awards of NEH's Research division.
Writes {record id: [[title, application number, year, program, dollars, end date]]}, newest first.
"""
from __future__ import annotations

import argparse
import collections
import csv
import re
import urllib.request
from pathlib import Path

from hum_common import add_roster_arguments, load_roster, name_key, selected, write_result

BASE = 'https://nehopendatastorage.blob.core.windows.net/nehopendata/NEH_Grants{}.csv'
DECADES = ('1990s', '2000s', '2010s', '2020s')


def read_awards(folder, download=True):
    """Emory rows of the decade files in folder, downloading a missing file unless told not to."""
    csv.field_size_limit(10 ** 9)
    folder = Path(folder)
    rows = []
    for decade in DECADES:
        path = folder / f'{decade}.csv'
        if not path.exists():
            if not download:
                continue
            folder.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen(BASE.format(decade), timeout=120) as response:
                path.write_bytes(response.read())
        with path.open(encoding='utf-8-sig', errors='replace', newline='') as handle:
            rows += [row for row in csv.DictReader(handle) if 'emory university' in row['Institution'].lower()]
    return rows


def end_date(value):
    """'8/31/2019 0:00' -> '2019-08-31'; blank stays blank."""
    match = re.match(r'(\d{1,2})/(\d{1,2})/(\d{4})', value or '')
    return f'{match[3]}-{match[1]:0>2}-{match[2]:0>2}' if match else ''


def match_awards(rows, roster, departments=(), records=()):
    """(awards by record id, unmatched participants as (name, year, candidates))."""
    by_name = collections.defaultdict(list)
    preferred = {person['record_id'] for person in roster if selected(person, departments, records)}
    for person in roster:
        by_name[name_key(person['n'])].append(person['record_id'])
    got, missed = collections.defaultdict(list), []
    for row in rows:
        for part in row['Participants'].split(';'):
            match = re.match(r'\s*(.+?)\s*\[(.+?)\]', part)
            if not match:
                continue
            ids = sorted(set(by_name.get(name_key(match[1]), [])))
            if len(ids) > 1:
                ids = [i for i in ids if i in preferred]
            if len(ids) != 1 or (ids[0] not in preferred and row['Division'] != 'Research'):
                missed.append((match[1], row['YearAwarded'], len(ids)))
                continue
            dollars = int(float(row['AwardOutright'] or 0) + float(row['AwardMatching'] or 0))
            got[ids[0]].append([re.sub(r'\s+', ' ', row['ProjectTitle']).strip(), row['AppNumber'],
                                int(row['YearAwarded']), row['Program'], dollars, end_date(row['EndGrant'])])
    return {rid: sorted(awards, key=lambda a: -a[2]) for rid, awards in got.items()}, missed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    add_roster_arguments(parser)
    parser.add_argument('--csv-dir', help='folder holding the decade CSVs (default: <out>/cache/neh)')
    parser.add_argument('--no-download', action='store_true', help='use only the CSVs already there')
    args = parser.parse_args(argv)
    roster = load_roster(args.page, args.roster)
    rows = read_awards(args.csv_dir or Path(args.out) / 'cache' / 'neh', not args.no_download)
    got, missed = match_awards(rows, roster, args.department, set(args.record))
    target = write_result(args.out, 'neh_awards.json', got, [args.page, args.roster])
    print(f'Emory awards {len(rows)} | matched people {len(got)} | awards matched {sum(map(len, got.values()))} | '
          f'participants not matched {len(missed)}')
    print(target)


if __name__ == '__main__':
    main()
