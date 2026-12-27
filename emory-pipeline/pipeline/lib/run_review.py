"""Run-local evidence sidecars; no record mutation and no network access."""
from datetime import datetime, timezone

from lib import namesakes
from lib.identity import emails
from lib.item_review import application_id, supplement_reason
from lib.master_io import read_rows, write_rows
from lib.paper_tiers import author_rows, grade, person_name


def review_rows(ctx, source):
    rows = list(ctx.baseline[source])
    snapshot = ctx.out / 'snapshot' / f'{source}.jsonl'
    if snapshot.is_file():
        rows.extend(read_rows(snapshot))
    if source in ctx.collected:
        for raw in read_rows(ctx.collected[source]):
            person, _ = ctx.identity.join(raw, source)
            if person:
                rows.append({**raw, 'record_id': person['record_id']})
    return rows


def write_review(ctx):
    namesakes.setup(ctx)
    date = datetime.now(timezone.utc).isoformat()
    pairs = {}
    supplements = {}
    for row in review_rows(ctx, 'publications'):
        rid = str(row['record_id'])
        pmid, doi = namesakes.publication_identifiers(row)
        reason = supplement_reason(row)
        if reason:
            supplements[rid, pmid, doi, row.get('title', '')] = {
                'record_id': rid, 'entry': row, 'reason': reason, 'date': date,
                'review_required': True}
        if not pmid or not pmid.isdigit():
            continue
        pairs.setdefault((rid, pmid), []).extend(namesakes.publication_authors(ctx, row))
    graded = []
    for (rid, pmid), authors in sorted(pairs.items()):
        person = ctx.identity.people[rid]
        first, last = person_name(person.get('n') or person.get('name', ''))
        if authors:
            addresses = emails([person.get('email'), person.get('e'), person.get('emails')])
            results = [grade(address, first, last, author_rows(authors)) for address in sorted(addresses) or ['']]
            result = next((value for value in results if value.startswith('verified:')), results[0])
        else:
            result = 'unverified: no cached or provided author evidence'
        tier, reason = result.split(': ', 1)
        graded.append({'record_id': rid, 'pmid': pmid, 'grade': tier, 'reason': reason,
                       'date': date, 'review_required': tier == 'conflict'})
    write_rows(ctx.out / 'paper_evidence.jsonl', graded)
    write_rows(ctx.out / 'publication_review.jsonl', list(supplements.values()))
    grants = {}
    for row in review_rows(ctx, 'grants'):
        if not application_id(row):
            grants[str(row['record_id']), str(row.get('item_id', '')), str(row.get('title', ''))] = {
                'record_id': row['record_id'], 'entry': row,
                'reason': 'unverified: no application ID', 'date': date,
                'review_required': True}
    write_rows(ctx.out / 'grant_review.jsonl', list(grants.values()))
    return {'paper_grades': len(graded), 'supplements': len(supplements), 'grants_without_id': len(grants)}
