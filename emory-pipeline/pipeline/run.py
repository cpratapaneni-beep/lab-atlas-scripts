#!/usr/bin/env python3
"""One-command publication cleanup. Python 3.11+; writes only under pipeline/."""
from __future__ import annotations

import argparse
import csv
import importlib.util
import json
import os
import random
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

sys.dont_write_bytecode = True
from lib.master_io import default_settings_path
from runtime import BASE, Context, digest, file_hash, load_settings, read, write
from stage_impl import STAGES


def counts(data):
    rows = [p for pubs in data.values() for p in pubs]
    unlinked = Counter('no_identifier' if not p.get('pmid') else 'linked' for p in rows)
    return {'papers': len(rows), 'abstracts': sum(p.get('flag') == 'a' for p in rows),
            'linked': unlinked['linked'], 'unlinked': {'no_identifier': unlinked['no_identifier']}}


def effective(ctx, data):
    """A publication patch inherits unmentioned lists from the page input."""
    if not hasattr(ctx, 'page_lists'):
        ctx.page_lists = {str(p['id']): p['pubs'] for p in read(ctx.settings['paths']['page'])}
    return {**ctx.page_lists, **data}


def signature(row):
    return json.dumps(row, ensure_ascii=False, sort_keys=True)


def changes(before, after):
    removed, added = [], []
    for key in sorted(set(before) | set(after)):
        old = Counter(signature(p) for p in before.get(key, []))
        new = Counter(signature(p) for p in after.get(key, []))
        removed.extend({'record_id': key, 'entry': json.loads(s)} for s, n in (old - new).items() for _ in range(n))
        added.extend({'record_id': key, 'entry': json.loads(s)} for s, n in (new - old).items() for _ in range(n))
    return removed, added


def fingerprint(ctx, stage, input_path):
    # All source inputs, cache contents and code participate: changing review files,
    # cache receipts, an algorithm or a threshold invalidates affected checkpoints.
    if hasattr(ctx, 'dependencies_hash'):
        return {'input_sha256': file_hash(input_path), 'settings_section_hash': digest(ctx.settings),
                'dependencies_hash': ctx.dependencies_hash}
    sources = {}
    for name, value in ctx.settings['paths'].items():
        if name in ('output', 'cache', 'cache_sources'):
            continue
        target = Path(value)
        if target.is_file():
            sources[name] = file_hash(target)
        elif target.is_dir():
            sources[name] = {p.name: file_hash(p) for p in sorted(target.iterdir()) if p.is_file() and not p.name.startswith('~$')}
    caches = []
    for root in [ctx.http.cache, *map(Path, ctx.settings['paths']['cache_sources'])]:
        caches.append([(p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in sorted(root.glob('*.json'))])
    code = {str(p.relative_to(BASE)): file_hash(p) for folder in (BASE, BASE / 'legacy', BASE / 'stages', BASE / 'lib') for p in sorted(folder.glob('*.py'))}
    ctx.dependencies_hash = digest({'sources': sources, 'caches': caches, 'code': code, 'offline': ctx.offline})
    return {'input_sha256': file_hash(input_path), 'settings_section_hash': digest(ctx.settings),
            'dependencies_hash': ctx.dependencies_hash}


def can_skip(output, marker, expected):
    if not output.is_file() or not marker.is_file():
        return False
    try:
        done = read(marker)
        return all(done.get(k) == v for k, v in expected.items()) and done.get('output_sha256') == file_hash(output)
    except (ValueError, OSError):
        return False


def invoke(ctx, stage):
    request = ctx.out / 'worker_request.json'
    source, target = ctx.out / 'worker_input.json', ctx.out / 'worker_output.json'
    write(source, ctx.data)
    target.unlink(missing_ok=True)
    write(request, {'settings': ctx.settings, 'offline': ctx.offline, 'stage': stage,
                    'input': str(source), 'output': str(target)})
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', PYTHONIOENCODING='utf-8', PYTHONUTF8='1')
    with (ctx.out / 'run.log').open('a', encoding='utf-8') as log:
        process = subprocess.Popen([sys.executable, '-B', str(BASE / 'worker.py'), str(request)], stdout=log, stderr=subprocess.STDOUT, env=env, cwd=BASE)
        last = time.monotonic()
        try:
            while process.poll() is None:
                time.sleep(.2)
                if time.monotonic() - last >= 30:
                    ctx.log(f'HEARTBEAT {stage} running')
                    last = time.monotonic()
        except BaseException:
            process.terminate()
            process.wait()
            raise
    if process.returncode:
        raise RuntimeError(f'{stage} failed (exit {process.returncode}); see {ctx.out / "run.log"}')
    ctx.data = read(target)


def compare(actual, reference):
    classes = Counter()
    details = []
    for key in sorted(set(actual) | set(reference)):
        if actual.get(key) == reference.get(key):
            continue
        old, new = reference.get(key, []), actual.get(key, [])
        old_by = {p['title']: p for p in old}
        new_by = {p['title']: p for p in new}
        for title in sorted(set(old_by) | set(new_by)):
            a, b = old_by.get(title), new_by.get(title)
            if a == b:
                continue
            kind = 'extra_entry' if a is None else 'missing_entry' if b is None else '+'.join(sorted(k for k in set(a) | set(b) if a.get(k) != b.get(k)))
            classes[kind] += 1
            details.append({'record_id': key, 'title': title, 'class': kind, 'reference': a, 'actual': b})
        if old_by == new_by and old != new:
            classes['order_or_multiplicity'] += 1
            details.append({'record_id': key, 'class': 'order_or_multiplicity'})
        if (key in actual) != (key in reference):
            classes['record_presence'] += 1
    return {'equal': actual == reference, 'classes': dict(classes), 'details': details}


def explain_differences(ctx, differences):
    """Classify replay gaps from values and real review receipts, never repair them."""
    known_removals = {}
    for name in ('removed_preprints.csv', 'removed_preprints_arxiv.csv'):
        path = Path(ctx.settings['paths']['review117']) / name
        if path.is_file():
            with path.open(encoding='utf-8-sig', newline='') as handle:
                for row in csv.DictReader(handle):
                    known_removals[row['record_id'], row['title']] = row.get('reason') or 'arXiv DataCite exact-title removal'
    counts = Counter()
    for difference in differences['details']:
        old, new = difference.get('reference') or {}, difference.get('actual') or {}
        if difference['class'] == 'extra_entry':
            evidence = known_removals.get((difference['record_id'], difference['title']))
            reason = ('missing HTTP evidence for historical ' + evidence) if evidence else 'extra entry: source evidence requires review'
        elif 'pmid' in difference['class'] and old.get('pmid') and not new.get('pmid'):
            reason = 'missing exact/fuzzy link receipts' + (' and recovered year' if 'tail' in difference['class'] else '')
        elif 'pmid' in difference['class'] and new.get('pmid') and not old.get('pmid'):
            reason = 'inherited identifier cleared outside supplied scripted chain'
        else:
            reason = 'requires source review: ' + difference['class']
        counts[reason] += 1
    return dict(counts)


def final_report(ctx, stages, started, complete):
    from validation import checks
    checks_result = checks(ctx, stages, complete)
    reference = read(ctx.settings['paths']['reference'])
    differences = compare(ctx.data, reference)
    write(ctx.out / 'diffs.json', differences)
    report = {'checks': checks_result, 'stages': stages, 'runtime_seconds': round(time.monotonic() - started, 3),
              'reference_comparison': {'equal': differences['equal'], 'classes': differences['classes'],
                                       'explanations': explain_differences(ctx, differences)},
              'final_counts': counts(effective(ctx, ctx.data)), 'partial_run': not complete}
    write(ctx.out / 'report.json', report)
    lines = ['# Publication cleanup report', '', f'Runtime: {report["runtime_seconds"]} seconds.',
             f'Reference semantic equality: {differences["equal"]}; diff classes: {differences["classes"]}.',
             'Missing HTTP receipts leave entries unresolved; they never authorize a removal.',
             'Full diff details: diffs.json. Changes and removal evidence: review/.', '', '## Checks', '']
    lines[5:5] = ['Replay difference explanations: ' + json.dumps(report['reference_comparison']['explanations'], ensure_ascii=False)]
    lines.extend(f'- {name}: {"PASS" if value else "FAIL"}' for name, value in checks_result.items())
    lines += ['', '## Stages', '']
    for row in stages:
        lines += [f'### {row["stage"]}', '', f'Input: {row["in"]}; output: {row["out"]}.',
                  f'Removed by reason: {row["removed_by_reason"]}; unresolved HTTP lookups: {row["cache_misses"]}; runtime: {row["seconds"]} s; skipped: {row["skipped"]}.',
                  'Five random changes (or all when fewer than five):', '', '```json', json.dumps(row['samples'], ensure_ascii=False, indent=2), '```', '']
    (ctx.out / 'REPORT.md').write_text('\n'.join(lines), encoding='utf-8')
    return all(checks_result.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--settings', default=str(default_settings_path()),
                        help='Settings file (default: pipeline/settings.local.toml if it exists, else pipeline/settings.toml)')
    parser.add_argument('--from', dest='first', choices=STAGES)
    parser.add_argument('--to', dest='last', choices=STAGES)
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--example', action='store_true')
    args = parser.parse_args()
    ctx = Context(load_settings(args.settings, args.example), args.offline)
    started = time.monotonic()
    results = []
    exit_code = 1
    try:
        first = args.first or (ctx.settings['example']['start'] if args.example else STAGES[0])
        a, b = STAGES.index(first), STAGES.index(args.last or STAGES[-1])
        if a > b:
            raise ValueError('--from must precede --to')
        start_input = ctx.settings['paths']['page'] if a == 0 else ctx.settings['paths']['checkpoint'] if a == 11 else None
        if start_input and not Path(start_input).is_file():
            hint = 'see pipeline/example/README.md for what to download' if args.example else 'restore the data with atlas setup'
            raise FileNotFoundError(f'Publication input missing: {start_input}; {hint}')
        ctx.setup()
        if a == 0:
            ctx.data = {str(p['id']): p['pubs'] for p in read(ctx.settings['paths']['page'])}
        elif a == 11:
            ctx.data = read(ctx.settings['paths']['checkpoint'])
        else:
            prior = ctx.out / f'{STAGES[a - 1]}.json'
            if not prior.is_file():
                raise ValueError(f'Missing preceding stage: {prior}; start from an earlier stage')
            ctx.data = read(prior)
        write(ctx.out / 'start.json', ctx.data)
        previous = ctx.out / 'start.json'
        for stage in STAGES[a:b + 1]:
            output, marker = ctx.out / f'{stage}.json', ctx.out / f'{stage}.done'
            expected = fingerprint(ctx, stage, previous)
            before = effective(ctx, ctx.data)
            step_started = time.monotonic()
            if can_skip(output, marker, expected) and (ctx.out / f'{stage}.metrics.json').is_file():
                ctx.data = read(output)
                row = read(ctx.out / f'{stage}.metrics.json')
                row['skipped'] = True
                ctx.log(f'SKIP {stage}')
            else:
                ctx.log(f'START {stage}')
                spec = importlib.util.spec_from_file_location(stage, BASE / 'stages' / f'{stage}.py')
                module = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(module)
                module.run(ctx)
                after = effective(ctx, ctx.data)
                removed, added = changes(before, after)
                review = ctx.out / 'review'
                review.mkdir(exist_ok=True)
                from validation import removal_audit
                removals = removal_audit(ctx, stage, before, after)
                write(output, ctx.data)
                write(review / f'{stage}_changes.json', {'old_entries': removed, 'new_entries': added, 'removals': removals})
                with (review / f'{stage}_removals.csv').open('w', encoding='utf-8', newline='') as handle:
                    writer = csv.DictWriter(handle, fieldnames=['record_id', 'title', 'identifier', 'reason'])
                    writer.writeheader()
                    writer.writerows({'record_id': r['record_id'], 'title': r['entry']['title'],
                                      'identifier': r['entry'].get('pmid') or '', 'reason': r['reason']} for r in removals)
                http = read(ctx.out / 'http_state.json')
                write(review / f'{stage}_unresolved.json', http['misses'])
                row = {'stage': stage, 'in': counts(before), 'out': counts(after),
                       'removed_by_reason': dict(Counter(r['reason'] for r in removals)),
                       'cache_misses': http['counts'].get('misses', 0),
                       'samples': random.Random(117).sample(removed + added, min(5, len(removed) + len(added))),
                       'seconds': round(time.monotonic() - step_started, 3), 'skipped': False}
                write(ctx.out / f'{stage}.metrics.json', row)
                # Account for cache additions made by this stage before recording completion.
                write(marker, {**fingerprint(ctx, stage, previous), 'output_sha256': file_hash(output)})
            results.append(row)
            previous = output
        write(ctx.out / 'pubs_final.json', ctx.data)
        exit_code = 0 if final_report(ctx, results, started, b == len(STAGES) - 1) else 1
    except Exception as exc:
        ctx.log(f'ERROR {type(exc).__name__}: {exc}')
        error = f'{type(exc).__name__}: {exc}'
        write(ctx.out / 'report.json', {'checks': {'stage_execution': False}, 'error': error, 'stages': results,
                                       'runtime_seconds': round(time.monotonic() - started, 3)})
        (ctx.out / 'REPORT.md').write_text('# Publication cleanup failed\n\nstage_execution: FAIL\n\n' + error + '\nSee run.log.\n', encoding='utf-8')
    finally:
        ctx.log(f'EXIT {exit_code}')
    return exit_code


if __name__ == '__main__':
    raise SystemExit(main())
