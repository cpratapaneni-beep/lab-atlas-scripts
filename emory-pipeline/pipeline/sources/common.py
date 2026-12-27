"""Adapter execution boundary: plan, run, collect, normalize."""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

from lib.identity import normalize_rows
from lib.master_diff import assign_item_ids
from lib.master_io import BASE, read_rows, write_json
from lib.remote import collect_remote, run_remote
from lib.source_preflight import preflight

DESCRIPTIONS = {
    'directories': 'Descriptions + SOM current staff/emeritus + GDBBS feeds + duplicate/degree review',
    'grants': 'NIH collect -> expand-profiles -> collect -> export; NIH_RUN_NOW window; >=1.05 s',
    'publications': 'Raw PubMed sweep -> attribution audits -> existing run.py -> optional relink_unlinked',
    'mentors': 'v90 data-only PDF extraction + new public ETD honors advisor collector (human review)',
    'links': 'scrape_v97 fetch -> parse (identity_review.csv) -> scrape_nonsom; roster from current page',
}


def local_interpreter(config):
    """Return (python, note) for a local worker.

    A configured "python" that exists on this machine (absolute path or a command on PATH) is used
    as written. A configured one that is missing here (another person's machine) falls back to the
    Python running the pipeline, and note says so; with nothing configured, note is empty.
    """
    configured = config.get('python', '')
    if not configured:
        return sys.executable, ''
    if shutil.which(configured):
        return configured, ''
    return sys.executable, f'configured python {configured} not found on this machine; used {sys.executable} instead'


def add_note(ctx, name, text):
    """Append text to the source's report note without dropping an earlier note."""
    earlier = ctx.notes.get(name)
    ctx.notes[name] = f'{earlier} {text}' if earlier else text


def plan(ctx, name):
    config = ctx.settings['source'][name]
    if config['host'] == 'local':
        root = str(BASE)
        python, note = local_interpreter(config)
    else:
        root = config.get('remote_pipeline', str(BASE))
        python, note = config.get('python', sys.executable), ''
    readiness = preflight(name, {**config, 'python': python})
    return {**readiness, 'source': name, 'host': config['host'], 'enabled': config['enabled'],
            'description': DESCRIPTIONS[name], 'command': [python, '-B', root + '/master_worker.py', '<run>/request.json'],
            'interpreter_note': note,
            'collector_root': config.get('collector_root', ''), 'recipes': config.get('recipes', []),
            'estimated_requests': config['estimated_requests'], 'estimated_runtime': config['estimated_runtime'],
            'request_interval_seconds': config['request_interval'], 'raw_output': config['raw'],
            'snapshot': str(Path(ctx.settings['master']['output']) / '<run_id>' / 'snapshot' / f'{name}.jsonl')}


def run(ctx, name):
    config = ctx.settings['source'][name]
    if ctx.offline or ctx.example:
        target = Path(config['raw'])
        if not target.is_file():
            raise FileNotFoundError(f'{name}: cached raw output missing: {target}')
        return target
    python, note = local_interpreter(config) if config['host'] == 'local' else (config.get('python', sys.executable), '')
    readiness = preflight(name, {**config, 'python': python})
    if readiness['readiness'] in ('missing inputs', 'blocked'):
        raise FileNotFoundError(readiness['detail'])
    if config['host'] != 'local':
        return run_remote(ctx, name)
    request = ctx.out / 'raw' / name / 'request.json'
    payload = ctx.job_request(name)
    write_json(request, payload)
    log = ctx.out / f'{name}.local.log'
    if note:
        add_note(ctx, name, note + '.')
        print(f'{name}: {note}', file=sys.stderr, flush=True)
    with log.open('a', encoding='utf-8') as handle:
        if note:
            handle.write(f'NOTE: {note}\n')
            handle.flush()
        result = subprocess.run([python, '-B', str(BASE / 'master_worker.py'), str(request)],
                                cwd=BASE, stdout=handle, stderr=subprocess.STDOUT, timeout=config['timeout_seconds'])
    if result.returncode:
        raise RuntimeError(f'{name}: local EXIT {result.returncode}; see {log.name}')
    return Path(payload['directory']) / 'result.jsonl'


def collect(ctx, name):
    location = ctx.locations[name]
    if ctx.settings['source'][name]['host'] != 'local' and not ctx.offline:
        return collect_remote(ctx, name, location)
    return Path(location)


def normalize(ctx, name):
    rows = read_rows(ctx.collected[name])
    if name == 'grants':
        from lib.item_review import application_id
        identified, missing = [], []
        for row in rows:
            (identified if application_id(row) else missing).append(row)
        assign_item_ids(name, identified)
        normalized = normalize_rows(ctx, name, identified)
        ctx.quarantine[name].extend({**row, 'reason': 'unverified: no application ID'} for row in missing)
        # A title is never an application join. Keep shipped entries unchanged
        # while the fresh missing-ID rows await review.
        retained = [dict(row) for row in getattr(ctx, 'baseline', {}).get(name, [])
                    if not application_id(row)]
        return normalized + retained
    assign_item_ids(name, rows)
    return normalize_rows(ctx, name, rows)
