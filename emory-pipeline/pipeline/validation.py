"""Independent publication/removal accounting and final invariants."""
import csv
import json
import re
from collections import Counter

from runtime import read
from matching import clean_publication_title, normalize

PREFIXES = ('10.1101/', '10.21203/', '10.2139/ssrn', '10.20944/', '10.31234/',
            '10.31219/', '10.31235/', '10.48550/', '10.22541/', '10.1002/essoar',
            '10.26434/', '10.36227/', '10.35542/')
PREPRINT_LABEL = re.compile(r'\b(biorxiv|medrxiv|arxiv|research square|ssrn|chemrxiv|preprints?)\b', re.I)


def preprint_reason(entry):
    identifier = str(entry.get('pmid') or '').lower()
    label = entry.get('label') or ''
    if identifier.startswith(PREFIXES):
        return 'preprint DOI'
    if 'arxiv.org/' in identifier or '/journals/corr/' in identifier:
        return 'arXiv/CoRR link'
    if PREPRINT_LABEL.search(label) and 'PubMed' not in label:
        return 'preprint server label'
    return None


def removal_audit(ctx, stage, before, after):
    """Separate actual deletions from edited rows using stable identifiers/title.

    Every row disappearing without a corresponding retained work needs evidence.
    Unknown reasons are explicit failures, never silently called duplicates.
    """
    evidence = {}
    metadata_path = ctx.v116 / 'out_final/pubmeta.json'
    metadata = read(metadata_path) if stage == '07_add_dois' and metadata_path.is_file() else {}
    for root in (ctx.v116 / 'out', ctx.v117 / 'review'):
        for name in ('removed.csv', 'removed_preprints.csv', 'removed_preprints_arxiv.csv', 'build_duplicate_merges.csv', 't2_preprints.csv'):
            path = root / name
            if path.is_file():
                with path.open(encoding='utf-8-sig', newline='') as handle:
                    for row in csv.DictReader(handle):
                        key = str(row.get('record_id') or row.get('id') or '')
                        title = row.get('title') or row.get('preprint_title') or ''
                        reason = row.get('reason') or row.get('reason/class') or ('arxiv exact DataCite title' if name == 'removed_preprints_arxiv.csv' else 'proven preprint duplicate' if name == 't2_preprints.csv' else '')
                        evidence[key, title] = reason
    result = []
    for key, rows in before.items():
        actual = after.get(key, [])
        serialized = lambda entry: json.dumps(entry, sort_keys=True, ensure_ascii=False)
        remaining_counts = Counter(serialized(p) for p in actual)
        pending = []
        for entry in rows:
            signature = serialized(entry)
            if remaining_counts[signature]:
                remaining_counts[signature] -= 1
            else:
                pending.append(entry)
        remaining = [json.loads(signature) for signature, count in remaining_counts.items() for _ in range(count)]
        deletions = []
        for entry in pending:
            transformed = entry['title']
            if stage == '07_add_dois':
                transformed = clean_publication_title(transformed)
            if stage == '13_fix_truncated_titles' and len(transformed) >= ctx.settings['matching']['truncated_minimum']:
                match = re.match(r'^(?P<title>.+?\.)\s*\((?P<journal>[^()]*)$', transformed)
                if match:
                    transformed = match.group('title').strip()
            if stage == '16_fix_title_glitches':
                transformed = re.sub(r'\s*\[\d{1,3}\]\s*$', '', transformed).strip()
                match = re.match(r'^(?P<title>.*?)\s*\((?P<journal>[^()]+?)\s\+\s(?P<year>\d{4})\)\s*$', transformed)
                if match and len(match.group('title').strip()) >= ctx.settings['policy']['empty_glued_title_minimum']:
                    transformed = match.group('title').strip()
            identified = [p for p in remaining if entry.get('pmid') and p.get('pmid') == entry['pmid']]
            same_title = [p for p in remaining if p['title'] == entry['title']]
            edited_title = [p for p in remaining if p['title'] == transformed]
            matches = identified or same_title or edited_title
            if len(matches) == 1:
                remaining.remove(matches[0])
            else:
                deletions.append(entry)
        for entry in deletions:
            reason = evidence.get((key, entry['title']), '')
            if stage == '06_apply_j5' and entry.get('flag') == 'u':
                reason = 'unindexed item excluded by user rule'
            if stage == '16_fix_title_glitches':
                datafile = re.match(r'^(?:(?:supplementary\s+)?(?:figure|fig\.?|table|movie|video|data|dataset|file|material|appendix)\s*s?\d*[a-z]?\s+from\s+|data\s+from\s+|supplementary\s+data\s+from\s+|additional\s+file\s+\d+\s+of\s+)', entry['title'], re.I)
                if datafile:
                    reason = 'supplementary data file'
                elif re.match(r'^\s*\([^()]+\s\+\s\d{4}\)\s*$', entry['title']):
                    reason = 'empty glued journal title'
            if stage == '07_add_dois':
                for retained in after.get(key, []):
                    if normalize(clean_publication_title(retained['title'])) != normalize(transformed):
                        continue
                    original_id = str(entry.get('pmid') or '').lower()
                    retained_id = str(retained.get('pmid') or '').lower()
                    if not original_id:
                        # add_dois assigns the first valid DOI for this exact
                        # cleaned normalized title before testing duplicates.
                        for work in metadata.get(key, []):
                            doi = str(work.get('doi') or '').strip().lower()
                            if normalize(clean_publication_title(work['title'])) == normalize(transformed) and doi.startswith('10.') and ' ' not in doi:
                                original_id = doi
                                break
                    original_year, retained_year = entry.get('tail'), retained.get('tail')
                    same_year = not isinstance(original_year, int) or not isinstance(retained_year, int) or abs(original_year - retained_year) <= ctx.settings['policy']['duplicate_year_window']
                    if original_id and retained_id == original_id:
                        reason = 'duplicate: identical identifier and cleaned normalized title'
                    elif (not original_id or not retained_id) and same_year:
                        reason = 'duplicate: cleaned normalized title, compatible year, one identifier absent'
                    elif original_id.startswith(PREFIXES) and retained_id and not preprint_reason(retained):
                        reason = 'preprint superseded by identified published work with same normalized title'
            if stage == '18_apply_manual_links':
                # The adapter writes a separate receipt for every manual operation.
                manual = ctx.out / 'manual_receipts.json'
                if manual.is_file():
                    for receipt in read(manual):
                        if receipt['record_id'] == key and receipt['title'] == entry['title']:
                            reason = receipt['reason']
            result.append({'record_id': key, 'entry': entry, 'reason': reason or 'UNRESOLVED_REMOVAL_EVIDENCE'})
    return result


def checks(ctx, stages, complete):
    original = {str(p['id']): p['pubs'] for p in read(ctx.settings['paths']['page'])}
    effective = {**original, **ctx.data}
    rows = [p for pubs in effective.values() for p in pubs]
    no_hosts = all(not preprint_reason(p) and not re.search(r'(?:biorxiv|medrxiv|arxiv|ssrn|researchsquare|preprints\.org)', str(p.get('pmid') or ''), re.I) for p in rows)
    audit_ok = True
    for stage in stages:
        path = ctx.out / 'review' / f'{stage["stage"]}_changes.json'
        if not path.is_file():
            audit_ok = False
            continue
        audit = read(path)
        audit_ok &= all(r['reason'] != 'UNRESOLVED_REMOVAL_EVIDENCE' for r in audit['removals'])
        # Each drop in total count must have a logged removal; additions may offset drops.
        audit_ok &= len(audit['removals']) >= max(0, stage['in']['papers'] - stage['out']['papers'])
    monotonic = all(s['out']['papers'] <= s['in']['papers'] for s in stages if s['stage'] in
                    ('10_kili_t2', '16_fix_title_glitches', '18_apply_manual_links', '19_remove_preprints', '20_find_arxiv_preprints'))
    secret_safe = True
    # Key files are read even offline: an offline rerun must still catch a key an earlier online run leaked.
    secrets = [s.encode() for s in map(ctx.http.secret_on_disk, ('ncbi_key_file', 'openalex_key_file')) if s]
    # Scan every generated text/cache artifact, including prior logs, not the key files.
    for root in (ctx.out, ctx.http.cache):
        for path in root.rglob('*'):
            if path.is_file() and path.suffix in ('.json', '.done', '.log', '.md', '.csv', '.txt') and secrets:
                with path.open('rb') as handle:
                    tail = b''
                    for chunk in iter(lambda: handle.read(1024 * 1024), b''):
                        content = tail + chunk
                        if any(s in content for s in secrets):
                            secret_safe = False
                        tail = content[-max(map(len, secrets)):]
    manual = ctx.out / 'manual_status.json'
    manual_ok = read(manual)['unresolved'] == 0 if manual.exists() else not any(s['stage'] == '18_apply_manual_links' for s in stages)
    receipts = ctx.out / 'manual_receipts.json'
    if receipts.exists():
        for receipt in read(receipts):
            current = ctx.data.get(receipt['record_id'], [])
            if receipt['reason'] == 'explicit human remove instruction':
                manual_ok &= all(p['title'] != receipt['title'] for p in current)
            elif receipt['reason'] == 'human link override':
                manual_ok &= any(str(p.get('pmid') or '') == receipt['identifier'] for p in current)
    return {'no_preprint_hosts': no_hosts if complete else True,
            'every_removal_logged_with_evidence': audit_ok, 'manual_links_applied': manual_ok,
            'no_empty_titles': all(str(p.get('title') or '').strip() for p in rows),
            'counts_monotonic_where_expected': monotonic, 'no_api_key_in_outputs': secret_safe}
