"""Names, roster input and output paths shared by the optional humanities tools.

Name handling is a teammate's (scripts/ecas_humanities/common.py), adapted to read the Atlas roster.
Nothing here writes a page or a data block.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path

PIPELINE = Path(__file__).resolve().parents[2]
if str(PIPELINE) not in sys.path:
    sys.path.append(str(PIPELINE))

from lib.atlas_page import people, read_page  # noqa: E402

CRED = r'(?:Ph\.?\s?D\.?|M\.?F\.?A\.?|D\.?M\.?A\.?|M\.?D\.?|J\.?D\.?|M\.?A\.?|Ed\.?D\.?|MM|Jr\.?|Sr\.?|II|III)'


def ascii_fold(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text) if not unicodedata.combining(c))


def clean_name(text):
    text = re.sub(r'\(.*?\)|["“”].*?["“”]', ' ', text)  # allow-pattern: raw-re-sub name cleaning, not a page patch
    text = re.sub(r'^\s*(?:Dr|Prof|Rabbi|Rev)\.?\s+', '', text)  # allow-pattern: raw-re-sub name cleaning, not a page patch
    text = re.sub(rf'(?:,\s*|\s+){CRED}(?=$|[\s,])', ' ', text)  # allow-pattern: raw-re-sub name cleaning, not a page patch
    text = re.sub(r'\s+', ' ', text).strip(' ,.')  # allow-pattern: raw-re-sub name cleaning, not a page patch
    if ',' in text:
        last, first = text.split(',', 1)
        text = f'{first.strip()} {last.strip()}'
    return text


def name_key(text):
    """First and last name, folded: middle names and initials are ignored."""
    folded = ascii_fold(clean_name(text)).lower()
    words = re.findall(r'[a-z]+', re.sub(r"['’]", '', folded))
    return (words[0], words[-1]) if len(words) > 1 else (text.lower(), '')


def add_roster_arguments(parser):
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--page', help='built Atlas page (read only)')
    source.add_argument('--roster', help='JSON list of people, or {"pis": [...], "depts": [...]}')
    parser.add_argument('--out', required=True, help='folder for results and cache')
    parser.add_argument('--department', action='append', default=[],
                        help='humanities department name to include (substring, repeatable)')
    parser.add_argument('--record', action='append', default=[], help='record id to include (repeatable)')


def load_roster(page=None, roster=None):
    """Every current person as {record_id, n, departments, emeritus}."""
    if page:
        blocks = read_page(page)
        rows, depts = people(blocks), blocks['atlasdata'].get('depts', [])
    else:
        data = json.loads(Path(roster).read_text(encoding='utf-8-sig'))
        rows, depts = (data, []) if isinstance(data, list) else (data['pis'], data.get('depts', []))
    result = []
    for index, row in enumerate(rows):
        if row.get('mg') is not None:
            continue
        listed = row.get('department') or [depts[number]['n'] for number in row.get('d', [])]
        status = f'{row.get("status", "")} {row.get("designation", "")} {row.get("title", "")}'
        result.append({'record_id': str(row.get('record_id', row.get('id', index))),
                       'n': row.get('n') or row.get('name') or '',
                       'departments': [listed] if isinstance(listed, str) else listed,
                       'emeritus': bool(re.search('emerit', status, re.I))})
    return result


def selected(person, departments, records):
    """True when the caller named this person, by department or record id."""
    return person['record_id'] in records or any(
        wanted.casefold() in name.casefold() for wanted in departments for name in person['departments'])


def write_result(out, name, value, inputs):
    target = Path(out) / name
    if any(path and Path(path).resolve() == target.resolve() for path in inputs):
        raise ValueError(f'Refusing to overwrite an input: {target}')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding='utf-8')
    return target
