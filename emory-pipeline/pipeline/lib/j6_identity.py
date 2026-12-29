"""Bind positional J6 verdicts to their recorded input, never current position alone."""
from pathlib import Path

from lib.master_io import hash_file


def verify_row(verdict, entry, input_path, verdict_path, normalize_title):
    claims = []
    for field in ('title', 'source_title', 'original_title'):
        if verdict.get(field):
            claims.append(normalize_title(verdict[field]) == normalize_title(entry.get('title', '')))
    for field in ('doi', 'pmid'):
        if verdict.get(field):
            claims.append(str(verdict[field]).strip().casefold() == str(entry.get(field, '')).strip().casefold())
    if claims:
        if not all(claims):
            raise ValueError(f'J6 input identity mismatch: {verdict["row_id"]}')
        return
    if verdict.get('matched_title') and normalize_title(verdict['matched_title']) == normalize_title(entry.get('title', '')):
        return
    # matched_title/doi_or_url describe the discovered work, not the indexed
    # source row. If the title differs, require the recorded input snapshot;
    # a similar discovered title alone cannot bind a positional source row.
    receipt = Path(str(verdict_path) + '.input.sha256')
    expected = receipt.read_text(encoding='utf-8').strip() if receipt.is_file() else ''
    if len(expected) != 64 or expected != hash_file(input_path):
        raise ValueError(f'J6 unindexed input SHA256 missing or mismatched: {verdict["row_id"]}')
