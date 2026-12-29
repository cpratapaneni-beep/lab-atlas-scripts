"""Append-only removal receipts and exact-entry restoration."""
from copy import deepcopy
from datetime import datetime, timezone
import json

from lib.master_io import writable

POSITIVE_REASONS = {
    'weak_author_mismatch', 'weak_author_orcid_conflict', 'weak_bad_type',
    'preprint DOI', 'arXiv/CoRR link', 'preprint server label',
    'arxiv exact DataCite title', 'proven preprint duplicate',
    'empty glued journal title', 'explicit human remove instruction',
    'manual link proves duplicate identifier',
    'duplicate: identical identifier and cleaned normalized title',
    'duplicate: cleaned normalized title, compatible year, one identifier absent',
    'preprint superseded by identified published work with same normalized title',
}


def enforce_transition(ctx, stage, before, baseline=None):
    """Missing verification preserves the exact original; positive deletions get receipts."""
    from lib.item_review import supplement_reason
    from runtime import write
    from validation import removal_audit
    inherited = before if baseline is None else baseline
    after = {**inherited, **ctx.data}
    removals = removal_audit(ctx, stage, before, after)
    applied = []
    held = []
    for removal in removals:
        rid, entry = removal['record_id'], removal['entry']
        reasons = set(removal['reason'].split(';'))
        positive = bool(reasons & POSITIVE_REASONS)
        if reasons & {'duplicate/merge', 'same_identifier_alternate_title'}:
            identifier = str(entry.get('pmid') or '').strip()
            positive = bool(identifier) and any(str(row.get('pmid') or '').strip() == identifier
                                               for row in after.get(rid, []))
        supplement = supplement_reason(entry)
        human = removal['reason'] == 'explicit human remove instruction'
        if not positive or (supplement and not human):
            # No guessed replacement values; retain the full original entry.
            rows = ctx.data.setdefault(rid, list(after.get(rid, [])))
            rows.append(deepcopy(entry))
            held.append({**removal, 'reason': supplement or 'unverified: removal lacks positive evidence'})
        else:
            applied.append(removal)
    write(ctx.out / 'review' / f'{stage}_held_removals.json', held)
    from lib.master_io import write_rows
    flagged = []
    for rid, rows in {**inherited, **ctx.data}.items():
        for entry in rows:
            reason = supplement_reason(entry)
            if reason:
                flagged.append({'record_id': rid, 'entry': entry, 'reason': reason,
                                'date': datetime.now(timezone.utc).isoformat(), 'review_required': True})
    write_rows(ctx.out / 'publication_review.jsonl', flagged)
    append_removals(ctx.out / 'removals.jsonl', applied, stage,
                    {'stage': stage, 'review_roots': [str(ctx.v116 / 'out'), str(ctx.v117 / 'review')],
                     'decisions': applied})


def append_removals(path, removals, decided_by, evidence):
    records = []
    for removal in removals:
        if not removal.get('reason') or not evidence or not decided_by:
            raise ValueError('Removal requires reason, evidence and decided_by')
        records.append({'record_id': str(removal['record_id']), 'entry': removal['entry'],
                        'reason': removal['reason'], 'evidence': evidence,
                        'decided_by': decided_by,
                        'date': datetime.now(timezone.utc).isoformat()})
    if not records:
        return
    target = writable(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('a', encoding='utf-8', newline='\n') as handle:
        for record in records:
            handle.write(json.dumps(record, ensure_ascii=False) + '\n')
        handle.flush()


def restore(data, receipts):
    result = deepcopy(data)
    if not isinstance(result, (dict, list)):
        raise ValueError('Restore input must be a record list or publication mapping')
    for record in receipts:
        rid = str(record['record_id'])
        entry = deepcopy(record['entry'])
        if isinstance(result, dict):
            result.setdefault(rid, []).append(entry)
        else:
            if str(entry.get('record_id')) != rid:
                raise ValueError(f'Restore record ID mismatch: {rid}')
            result.append(entry)
    return result
