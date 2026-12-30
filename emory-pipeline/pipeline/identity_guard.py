"""Check a built Atlas page for records that hold more than one person. Exit 1 fails the build.

    python identity_guard.py --page PAGE.html --evidence ../data/links/cache [--roster roster.csv]
                             [--reviewed reviewed.csv] [--out findings.csv]

roster.csv: columns name,emails - the identities as they were before any merge.
reviewed.csv: columns record,code,evidence - a finding is cleared only with written evidence.
"""
from __future__ import annotations

import argparse
import csv
import sys
from collections import Counter
from pathlib import Path

from lib.atlas_page import read_page
from lib.identity_guard import Evidence, run, write_findings


def rows(path):
    if not path:
        return []
    with open(path, newline='', encoding='utf-8-sig') as handle:
        return list(csv.DictReader(handle))


def gate(master, page, out, base=Path(__file__).resolve().parent):
    """Build step: False fails the run. Uses [master] identity_evidence / identity_roster / identity_reviewed."""
    resolve = lambda value: Path(value) if Path(value).is_absolute() else base / value
    wanted = [resolve(value) for value in master.get('identity_evidence', [])]
    for path in wanted:
        if not path.exists():
            print(f'identity guard warning: evidence missing: {path}', file=sys.stderr)
    roster = rows(resolve(master['identity_roster'])) if master.get('identity_roster') else []
    reviewed = [(r['record'], r['code'], r['evidence'])
                for r in (rows(resolve(master['identity_reviewed'])) if master.get('identity_reviewed') else [])]
    findings = run(read_page(page), Evidence.load([p for p in wanted if p.exists()]), roster, reviewed)
    out.mkdir(parents=True, exist_ok=True)
    write_findings(out / 'identity_findings.csv', findings)
    print(f'identity guard: {"FAIL" if findings else "PASS"}, {len(findings)} findings; see identity_findings.csv')
    return not findings


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--page', required=True)
    parser.add_argument('--evidence', action='append', default=[], help='fetch-cache folder or zip; repeatable')
    parser.add_argument('--roster')
    parser.add_argument('--reviewed')
    parser.add_argument('--out', default='identity_findings.csv')
    args = parser.parse_args(argv)
    if not args.evidence:
        print('warning: no --evidence; profile emails and directory aliases are not checked', file=sys.stderr)
    reviewed = [(r['record'], r['code'], r['evidence']) for r in rows(args.reviewed)]
    findings = run(read_page(args.page), Evidence.load(args.evidence), rows(args.roster), reviewed)
    write_findings(args.out, findings)
    print(f'identity guard: {len(findings)} findings on {len({f["record"] for f in findings})} records; '
          f'{dict(Counter(f["code"] for f in findings))}; list: {args.out}')
    return 1 if findings else 0


if __name__ == '__main__':
    sys.exit(main())
