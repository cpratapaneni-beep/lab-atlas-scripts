"""Public symposium history, published honors lists and review-only honors ETD advisor records."""
import json
from pathlib import Path

from lib.etd import is_etd_row
from lib.honors_lists import advisor_key, honors_rows
from lib.identity import normalize_rows
from lib.master_diff import assign_item_ids
from lib.master_io import read_rows
from sources import common


def plan(ctx):
    return common.plan(ctx, 'mentors')


def run(ctx):
    return common.run(ctx, 'mentors')


def collect(ctx):
    return common.collect(ctx, 'mentors')


def etd_skipped(ctx):
    status_path = Path(ctx.collected['mentors']).with_name('etd_status.json')
    # Historical offline exports predate coverage receipts. New live workers must supply one.
    if not status_path.is_file() and (ctx.offline or ctx.example):
        return False
    status = json.loads(status_path.read_text(encoding='utf-8'))
    if not isinstance(status, dict) or set(status) != {'etd_skipped'} or type(status['etd_skipped']) is not bool:
        raise ValueError('Invalid mentors ETD coverage receipt: etd_status.json')
    return status['etd_skipped']


def advisor(ctx, row):
    """The Atlas person a row is about (baseline and joined rows say so), else its name."""
    if row.get('record_id'):
        return str(row['record_id'])
    person, _ = ctx.identity.join(dict(row), 'mentors')
    return str(person['record_id']) if person else advisor_key(row)


def normalize(ctx):
    skipped = etd_skipped(ctx)
    baseline_etd = [row for row in ctx.baseline['mentors'] if is_etd_row(row)] if skipped else []
    collected = read_rows(ctx.collected['mentors'])
    # The synthetic example stays self-contained. A thesis held by a baseline ETD row that is about
    # to be carried over counts as collected, so the lists neither repeat nor replace it.
    if not ctx.example:
        collected += honors_rows(collected + baseline_etd, lambda row: advisor(ctx, row))
    assign_item_ids('mentors', collected)
    rows = normalize_rows(ctx, 'mentors', collected)
    common.add_note(ctx, 'mentors', 'ETD: new collector, results need human review before use. Name-only symposium/advisor matches remain quarantined.')
    if skipped:
        keys = {(str(row['record_id']), str(row['item_id'])) for row in rows}
        carried = [dict(row) for row in baseline_etd if (str(row['record_id']), str(row['item_id'])) not in keys]
        rows.extend(carried)
        ctx.partial['mentors'] = {'etd_skipped': True, 'carried_rows': len(carried)}
        ctx.notes['mentors'] += f' ETD skipped: theses not refreshed; {len(carried)} baseline ETD rows carried over.'
    return rows
