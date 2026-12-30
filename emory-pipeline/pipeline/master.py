#!/usr/bin/env python3
"""Refresh Atlas datasets and report proposed changes; never rebuild a page.

Run order of a refresh (the default mode, also used by --resume):
  1. lock the run folder (`active.lock`), then run the safety canary;
     if any guard misses its planted mistake, no source runs.
  2. for each selected source, in SOURCE_NAMES order with grants last (run_source):
       preflight checks -> resume from a verified marker, or run + collect
       -> proposal guards -> diff against the page -> diff gates -> status line.
     A failing source is recorded and the loop continues with the next one.
  3. report: changes.json, CHANGES.md, <source>_changes.csv, identity_quarantine.csv.

Other modes, each a separate function below:
  --dry-run                 print each source's plan and the canary; no reads or writes
  --namesake-audit          audit the page and cached identity evidence; no collectors
  --build-author-evidence   plan (--plan) or build the author evidence cache
"""
from __future__ import annotations

import argparse
import importlib
import json
import stat
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True

from lib.atlas_page import people, read_page
from lib.identity import IdentityIndex
from lib import safety, namesakes, author_evidence
from lib.master_diff import baseline_sources, diff_source
from lib.master_io import BASE, SOURCE_NAMES, default_settings_path, digest, hash_file, load_master, read_rows, safe_run_id, writable, write_json, write_rows

# Safety results ordered from best to worst; a source's status is its worst result.
SEVERITY = ('PASS', 'WARN', 'FAIL')
# Credential markers; an error log containing one is replaced by a fixed notice.
CREDENTIAL_MARKERS = ('api_key=', 'api-key=', 'authorization', 'bearer ')
# Collector folders whose .py files are tool caches or virtualenvs, not collector code.
IGNORED_COLLECTOR_PARTS = ('__pycache__', '.cache', 'cache')
# A file hash is reused only for files untouched for this long before hashing
# began (the "racy git" rule), so a same-size rewrite within the filesystem's
# timestamp resolution can never be served a stale hash.
HASH_REUSE_MIN_AGE_NS = 5_000_000_000


class MasterContext:
    """Everything one refresh run shares: settings, page baseline, identities and per-source results."""

    def __init__(self, settings, run_id, offline=False, example=False):
        master = settings['master']
        self.settings = settings
        self.run_id = safe_run_id(run_id)
        self.offline = offline
        self.example = example
        self.out = writable(Path(master['output']) / run_id)
        self.baseline_path = Path(master['page'])
        self.blocks = read_page(self.baseline_path, master.get('sidecars'))
        self.roster = people(self.blocks)
        crosswalk = master.get('identity_map', '')
        self.identity = IdentityIndex(self.roster, read_rows(crosswalk) if crosswalk else [])
        self.baseline = baseline_sources(self.blocks, self.roster)
        self.locations = {}
        self.collected = {}
        self.quarantine = {}
        self.notes = {}
        self.partial = {}
        self.source_fingerprints = {}
        self.safety = {name: [] for name in SOURCE_NAMES}
        self.canary = []
        # File hashes reused across dependency_fingerprint calls; see cached_file_hash.
        self.file_hashes = {}

    def job_request(self, source, remote_directory=None):
        """Request handed to a source job; a remote request carries its own baseline copy and no sidecars."""
        config = self.settings['source'][source]
        master = self.settings['master']
        directory = remote_directory or str(self.out / 'raw' / source / self.source_fingerprints[source][:16])
        return {'source': source,
                'config': config,
                'directory': directory,
                'baseline': directory + '/baseline.json' if remote_directory else str(self.baseline_path),
                'sidecars': {} if remote_directory else master.get('sidecars', {}),
                'publication_settings': master.get('publication_settings', str(BASE / 'settings.toml')),
                'matching': self.settings['matching'],
                'http': self.settings['http']}


def utc_stamp():
    """Current UTC time as a sortable run-ID stamp, e.g. 20261017T120000123456Z."""
    return datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')


def resolve(path):
    """A settings path taken relative to pipeline/ unless it is absolute."""
    path = Path(path)
    return path if path.is_absolute() else BASE / path


def cached_file_hash(cache, path):
    """sha256 of a regular file ('MISSING' otherwise), reusing an earlier hash while its stat is unchanged.

    The cache key holds size, mtime, ctime and inode, so any rewrite changes the
    key; files modified shortly before hashing are never cached (see
    HASH_REUSE_MIN_AGE_NS), so coarse timestamps cannot hide a rewrite either.
    """
    try:
        info = path.stat()
    except OSError:
        return 'MISSING'
    if not stat.S_ISREG(info.st_mode):
        return 'MISSING'
    key = (str(path), info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    if key in cache:
        return cache[key]
    started = time.time_ns()
    value = hash_file(path)
    last_touched = max(info.st_mtime_ns, info.st_ctime_ns)
    if last_touched < started - HASH_REUSE_MIN_AGE_NS:
        cache[key] = value
    return value


def source_input_paths(ctx, source):
    """Page, sidecars, decision files and settings-named inputs this source's proposal reads."""
    config = ctx.settings['source'][source]
    master = ctx.settings['master']
    paths = [ctx.baseline_path, *map(Path, master.get('sidecars', {}).values())]
    if ctx.offline or ctx.example:
        paths.append(Path(config['raw']))
        if source == 'mentors':
            paths.append(Path(config['raw']).with_name('etd_status.json'))
    for field in ('duplicate_decision_files', 'degree_decision_files'):
        paths.extend(Path(value) for value in config.get(field, []))
    decision_root = Path(master['decisions'])
    if source == 'directories' and decision_root.exists():
        paths.extend(decision_root.glob('*.csv'))
    for field in ('identity_map', 'publication_settings'):
        if master.get(field):
            paths.append(Path(master[field]))
    for field in ('namesake_registry', 'alias_evidence', 'namesake_author_evidence'):
        if master.get(field):
            paths.append(resolve(master[field]))
    return paths


def cache_paths(ctx):
    """Every .xml/.json evidence file under the cache folders; evidence changes invalidate resumed proposals."""
    if ctx.example:
        return []
    settings_paths = ctx.settings.get('paths', {})
    roots = [settings_paths.get('cache', 'cache'), *settings_paths.get('cache_sources', [])]
    paths = []
    for root in roots:
        paths.extend(path for path in resolve(root).rglob('*') if path.is_file() and path.suffix in ('.xml', '.json'))
    return paths


def code_paths(config):
    """Implementation and mirror code plus collector code; not generated files or unrelated UI."""
    paths = []
    for folder in (BASE, BASE / 'lib', BASE / 'sources', BASE / 'stages', BASE / 'legacy'):
        paths.extend(folder.glob('*.py'))
    paths.extend((BASE / '_kili_src').rglob('*.py'))
    collector_roots = [BASE / 'local_collectors']
    if config.get('host') == 'local' and config.get('collector_root'):
        collector_roots.append(Path(config['collector_root']).expanduser())
    for root in collector_roots:
        for path in root.rglob('*.py'):
            parts = path.relative_to(root).parts
            if not any(part in IGNORED_COLLECTOR_PARTS or part.startswith('.venv') for part in parts):
                paths.append(path)
    return paths


def dependency_fingerprint(ctx, source):
    """Digest of the settings, input files, caches and code a source's proposal depends on.

    Equal fingerprints mean a stored snapshot may be resumed; any content
    change to a listed file changes the fingerprint.
    """
    config = ctx.settings['source'][source]
    paths = source_input_paths(ctx, source) + cache_paths(ctx) + code_paths(config)
    # digest() sorts keys, so the manifest needs no sorting here.
    manifest = {str(path): cached_file_hash(ctx.file_hashes, path) for path in set(paths)}
    return digest({'config': config,
                   'master': ctx.settings['master'],
                   'nicknames': ctx.settings['source']['directories'].get('nicknames', {}),
                   'matching': ctx.settings['matching'],
                   'http': ctx.settings['http'],
                   'inputs': manifest,
                   'offline': ctx.offline,
                   'example': ctx.example})


def can_resume(marker, snapshot, fingerprint):
    """True when the marker matches this fingerprint and the snapshot is byte-identical to when it was written."""
    if not marker.is_file() or not snapshot.is_file():
        return False
    try:
        record = json.loads(marker.read_text(encoding='utf-8'))
        return record['fingerprint'] == fingerprint and record['snapshot_sha256'] == hash_file(snapshot)
    except (ValueError, KeyError, OSError):
        return False


def unavailable(name, settings):
    """Why a source cannot run on this computer, or '' when it can."""
    config = settings['source'][name]
    if name == 'publications' and config.get('collector') != 'pubmed' and not config.get('audit_commands'):
        return 'not set up: audit_commands is empty, so no publications were collected'
    if name == 'links' and config['host'] == 'local' and config.get('collector_root') \
            and not all((BASE / Path(config['collector_root']).expanduser() / needed).is_file()
                        for needed in ('sitemap_urls.txt', 'identity_review.csv')):
        return f'not set up: put the link collector data in {config["collector_root"]} (sitemap_urls.txt, identity_review.csv)'
    return ''


def selected_sources(args, settings):
    """Enabled sources in run order after applying --only, --skip and --from."""
    def parse(value):
        names = value.split(',') if value else []
        unknown = set(names) - set(SOURCE_NAMES)
        if unknown:
            raise ValueError(f'Unknown sources: {sorted(unknown)}')
        return set(names)
    only = parse(args.only)
    skip = parse(args.skip)
    if only & skip:
        raise ValueError('--only and --skip overlap')
    disabled = sorted(name for name in only if not settings['source'][name]['enabled'])
    if disabled:
        # Naming a disabled source must not end as an empty PASS run.
        raise ValueError('Disabled in settings: ' + ', '.join(f'source.{name}.enabled = false' for name in disabled)
                         + '; enable it there once its inputs are configured')
    lower = SOURCE_NAMES.index(args.first) if args.first else 0
    return [name for index, name in enumerate(SOURCE_NAMES)
            if index >= lower and (not only or name in only) and name not in skip and settings['source'][name]['enabled']]


def report(ctx, statuses, diffs):
    """Write changes.json, CHANGES.md and the per-source CSVs; True when the run passed."""
    if hasattr(ctx, 'namesakes'):
        namesakes.write_tables(ctx)
    from lib.run_review import write_review
    review_counts = write_review(ctx)
    quarantine = [dict(source=name, **row) if 'source' not in row else row for name, rows in ctx.quarantine.items() for row in rows]
    columns = sorted({'record_id', 'reason', 'reason_code'} | {key for row in quarantine for key in row})
    write_rows(ctx.out / 'identity_quarantine.csv', quarantine, columns)
    summary = {status: [name for name in SOURCE_NAMES if statuses[name]['status'] == status]
               for status in ('ran', 'resumed', 'skipped', 'failed')}
    fail = bool(summary['failed']) or any(value['sanity']['status'] == 'FAIL' for value in diffs.values())
    result = {'run_id': ctx.run_id, 'summary': summary, 'sources': statuses, 'diffs': diffs,
              'identity_quarantine_count': len(quarantine), 'notes': ctx.notes, 'review': review_counts,
              'status': 'FAIL' if fail else 'WARN' if ctx.partial else 'PASS',
              'baseline': {'path': str(ctx.baseline_path), 'sha256': hash_file(ctx.baseline_path)},
              'example': ctx.example, 'page_rebuilt': False,
              'safety': {'canary': ctx.canary, 'sources': ctx.safety}}
    write_json(ctx.out / 'changes.json', result)
    lines = ['# Atlas data refresh: proposed changes', '',
             'Refresh finished. Review every proposed change before a separate page rebuild. No page was changed.',
             f'Overall: {result["status"]}. Identity quarantine: {len(quarantine)}.',
             f'Ran: {summary["ran"]}; resumed: {summary["resumed"]}; skipped: {summary["skipped"]}; failed: {summary["failed"]}.',
             'ETD: new collector, results need human review before use.',
             f'Evidence review: {review_counts}. See paper_evidence.jsonl, publication_review.jsonl, grant_review.jsonl.',
             'Safety canary: ' + '; '.join(f'{item["status"]} ({item["detail"]})' for item in ctx.canary) + '.', '']
    if ctx.example:
        lines += ['EXAMPLE: synthetic change scenarios using public faculty identities; not fresh evidence or an approved update.', '']
    for name in SOURCE_NAMES:
        status = statuses[name]
        lines += [f'## {name}', '', f'Execution: {status["status"]}.']
        if ctx.safety.get(name):
            lines += ['Safety checks:'] + [f'- {item["status"]} {item["stage"]}/{item["check"]}: {item["detail"]}.' for item in ctx.safety[name]]
        if status.get('error'):
            lines += [f'FAIL: {status["error"]}. Counts: not evaluated.']
            write_rows(ctx.out / f'{name}_changes.csv', [], ['record_id', 'item_id', 'change', 'reason'])
        elif name not in diffs:
            lines += ['WARN: source skipped; coverage not assessed. Counts: not evaluated.']
            write_rows(ctx.out / f'{name}_changes.csv', [], ['record_id', 'item_id', 'change', 'reason'])
        else:
            changes = diffs[name]
            write_rows(ctx.out / f'{name}_changes.csv', changes['changes'])
            lines += [f'Counts: {changes["counts"]}.', f'Sanity: {changes["sanity"]["status"]}; {changes["sanity"]}.',
                      f'Identity quarantine: {len(ctx.quarantine.get(name, []))}.',
                      'Examples (at most 10; full evidence in the source CSV and changes.json):', '']
            for row in changes['changes'][:10]:
                lines += [f'- {row["change"]}: person {row["record_id"]}, item {row["item_id"]}; fields {row["fields"]}; {row["reason"]}.']
        if name in ctx.notes:
            lines += [f'Notes: {ctx.notes[name]}']
        lines.append('')
    writable(ctx.out / 'CHANGES.md').write_text('\n'.join(lines), encoding='utf-8')
    return not fail


def run_author_evidence(args, settings):
    """--build-author-evidence: canary, then print the request plan and (without --plan) build the cache."""
    if args.namesake_audit or args.dry_run or args.resume or args.example or args.offline:
        raise ValueError('--build-author-evidence cannot combine with audit/dry-run/resume/example/offline')
    safety.run('canary', SimpleNamespace(settings=settings))
    ctx = MasterContext(settings, 'author-evidence-plan', offline=True)
    selection = author_evidence.plan(ctx, args.scope, args.limit)
    print(json.dumps({key: value for key, value in selection.items() if key not in ('pmids', 'dois')}), flush=True)
    if args.plan:
        return 0
    result = author_evidence.build(ctx, selection)
    print(json.dumps(result), flush=True)
    return 1 if result['failures'] else 0


def run_namesake_audit(args, settings):
    """--namesake-audit: canary, then audit the page and cached identity evidence into a new run folder."""
    if args.dry_run or args.resume or args.example:
        raise ValueError('--namesake-audit cannot combine with --dry-run, --resume, or --example')
    # Canary precedes page/cache reads, not merely output generation.
    _, canary = safety.run('canary', SimpleNamespace(settings=settings))
    ctx = MasterContext(settings, 'namesake-audit-' + utc_stamp(), offline=True)
    ctx.canary = canary
    namesakes.setup(ctx)
    status, detail = namesakes.preflight(ctx)
    author_status, author_detail = namesakes.author_preflight(ctx)
    ctx.out.mkdir(parents=True, exist_ok=False)
    summary = namesakes.write_audit(ctx)
    print(json.dumps({'canary': canary,
                      'preflight': {'status': status, 'detail': detail},
                      'author_preflight': {'status': author_status, 'detail': author_detail},
                      **summary,
                      'output': str(ctx.out)}))
    return 1 if 'FAIL' in (status, author_status) else 0


def run_dry_plan(settings, selected):
    """--dry-run: print every source's plan, then the canary on stderr.

    No baseline reads, writes, key reads, subprocesses or network in plan mode.
    """
    ctx = SimpleNamespace(settings=settings)
    for name in SOURCE_NAMES:
        module = importlib.import_module('sources.' + name)
        print(json.dumps({**module.plan(ctx), 'selected': name in selected}, ensure_ascii=False))
    # Pure in-memory self-test; raises (exit 1) if any guard misses a planted mistake.
    print(json.dumps({'safety_canary': safety.run('canary', ctx)[1]}, ensure_ascii=False), file=sys.stderr)
    return 0


def resume_rows(ctx, name, marker, snapshot):
    """Reload a verified snapshot and the quarantine, notes and safety results stored with it."""
    done = json.loads(marker.read_text(encoding='utf-8'))
    rows = read_rows(snapshot)
    ctx.quarantine[name] = done['quarantine']
    ctx.safety[name] += done.get('safety', [])
    if 'notes' in done:
        ctx.notes[name] = done['notes']
    if done.get('partial'):
        ctx.partial[name] = done['partial']
    return rows


def collect_rows(ctx, name, module, marker, snapshot):
    """Run and collect the source, apply proposal guards, then store the snapshot and its resume marker."""
    (ctx.out / 'raw' / name).mkdir(parents=True, exist_ok=True)
    ctx.locations[name] = module.run(ctx)
    ctx.collected[name] = module.collect(ctx)
    rows, proposal = safety.run('proposal', ctx, name, rows=module.normalize(ctx))
    rows = namesakes.preserve_existing_items(ctx, name, rows)
    ctx.safety[name] += proposal
    write_rows(snapshot, rows)
    # Fingerprint again after the run: the collector may have added cache evidence.
    write_json(marker, {'fingerprint': dependency_fingerprint(ctx, name),
                        'snapshot_sha256': hash_file(snapshot),
                        'quarantine': ctx.quarantine[name],
                        'notes': ctx.notes.get(name),
                        'safety': proposal,
                        'partial': ctx.partial.get(name)})
    return rows


def refresh_source(ctx, name, module, diffs):
    """Preflight, resume or collect, diff and gate one source; stores diffs[name] and returns its status."""
    snapshot = ctx.out / 'snapshot' / f'{name}.jsonl'
    marker = ctx.out / f'{name}.done'
    _, ctx.safety[name] = safety.run('preflight', ctx, name)
    fingerprint = dependency_fingerprint(ctx, name)
    ctx.source_fingerprints[name] = fingerprint
    if can_resume(marker, snapshot, fingerprint):
        rows = resume_rows(ctx, name, marker, snapshot)
        status = {'status': 'resumed'}
    else:
        rows = collect_rows(ctx, name, module, marker, snapshot)
        status = {'status': 'ran'}
    if name in ctx.partial:
        status['partial'] = ctx.partial[name]
    master = ctx.settings['master']
    diffs[name] = diff_source(name, ctx.baseline[name], rows, master['warn_drop_fraction'], master['fail_drop_fraction'])
    _, gates = safety.run('diff', ctx, name, diff=diffs[name])
    ctx.safety[name] += gates
    # The source's status is its worst safety result.
    worst = max((result['status'] for result in ctx.safety[name]), key=SEVERITY.index, default='PASS')
    if name in ctx.partial and worst == 'PASS':
        worst = 'WARN'
    sanity = diffs[name]['sanity']
    sanity['status'] = max(sanity['status'], worst, key=SEVERITY.index)
    print(f'{name}: {status["status"]}; {diffs[name]["counts"]}; sanity {sanity["status"]}', flush=True)
    return status


def run_source(ctx, name, diffs):
    """refresh_source with failures recorded instead of raised; returns the source's status.

    An import error of the source module is not caught and stops the whole run.
    """
    module = importlib.import_module('sources.' + name)
    try:
        return refresh_source(ctx, name, module, diffs)
    except safety.SafetyFailure as exc:
        # Safety details are built from page data only, never request text.
        writable(ctx.out / f'{name}.error.log').write_text(str(exc), encoding='utf-8')
        print(f'{name}: stopped by safety check; see CHANGES.md', flush=True)
        return {'status': 'failed', 'error': f'safety check stopped this source before collection: {exc}'}
    except Exception as exc:
        # Never include arbitrary collector exception text: urllib errors
        # can contain secret-bearing requests. Local logs retain diagnostics.
        error_text = str(exc)
        if any(token in error_text.casefold() for token in CREDENTIAL_MARKERS):
            error_text = 'Credential-bearing diagnostic suppressed'
        writable(ctx.out / f'{name}.error.log').write_text(error_text, encoding='utf-8')
        print(f'{name}: failed ({type(exc).__name__}); see source error log', flush=True)
        return {'status': 'failed', 'error': f'{type(exc).__name__}: see {name}.error.log'}


def run_refresh(args, settings, selected):
    """Normal or --resume run: lock, canary, every selected source, then the report; 0 when it passed."""
    run_id = args.resume or ('example-' if args.example else '') + utc_stamp()
    ctx = MasterContext(settings, run_id, args.offline, args.example)
    if args.resume and not ctx.out.is_dir():
        raise ValueError(f'Resume run does not exist: {ctx.run_id}')
    ctx.out.mkdir(parents=True, exist_ok=True)
    statuses = {name: {'status': 'skipped'} for name in SOURCE_NAMES}
    diffs = {}
    # Exclusive lock prevents overlapping writers, including duplicate resumes.
    lock = writable(ctx.out / 'active.lock')
    with lock.open('x', encoding='utf-8') as handle:
        handle.write(ctx.run_id)
    try:
        # Canary first: if any guard no longer catches its planted mistake, nothing runs.
        _, ctx.canary = safety.run('canary', ctx)
        if settings['master'].get('author_evidence_note'):
            print(settings['master']['author_evidence_note'], file=sys.stderr, flush=True)
    except safety.SafetyFailure:
        lock.unlink()
        raise
    try:
        # NIH may wait for its overnight window; finish the other sources first.
        for name in sorted(selected, key=lambda item: item == 'grants'):
            reason = unavailable(name, settings) if not (args.offline or args.example) else ''
            if reason and not args.only:
                ctx.notes[name] = reason
                print(f'{name}: skipped; {reason}', flush=True)
                continue
            statuses[name] = run_source(ctx, name, diffs)
        success = report(ctx, statuses, diffs)
        if ctx.settings['master'].get('identity_guard', True) and not args.example:
            from identity_guard import gate
            success = gate(ctx.settings['master'], ctx.baseline_path, ctx.out) and success
        print(f'Report: {ctx.out / "CHANGES.md"}', flush=True)
        if args.lab_links:
            from lab_links.step import run_step
            success = run_step(ctx) and success
        if args.physician_profiles:
            from physician_profiles.step import run_step as physician_step
            success = physician_step(ctx) and success
        return 0 if success else 1
    finally:
        lock.unlink()


def build_parser():
    """Command-line options; see the module docstring for the modes."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--settings', default=str(default_settings_path()),
                        help='Settings file (default: pipeline/settings.local.toml if it exists, else pipeline/settings.toml)')
    parser.add_argument('--only')
    parser.add_argument('--skip')
    parser.add_argument('--page', help='Use this page instead of master.page (e.g. a scoped roster)')
    parser.add_argument('--out', help='Write runs and review decisions under this folder')
    parser.add_argument('--no-gdbbs', action='store_true', help='Scoped runs: do not add GDBBS faculty outside the roster')
    parser.add_argument('--from', dest='first', choices=SOURCE_NAMES)
    parser.add_argument('--no-etd', action='store_true', help='Mentors from local symposium sources only (ETD site unavailable)')
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--namesake-audit', action='store_true', help='Audit current page and cached identity evidence only; no collectors/network')
    parser.add_argument('--build-author-evidence', action='store_true')
    parser.add_argument('--scope', choices=('namesakes', 'surname', 'all'), default='surname')
    parser.add_argument('--limit', type=int)
    parser.add_argument('--plan', action='store_true', help='Print author evidence request counts without HTTP or writes')
    parser.add_argument('--example', action='store_true')
    parser.add_argument('--lab-links', action='store_true', help='After the report, run the lab-link finder (lab_links/) into <run>/lab_links')
    parser.add_argument('--physician-profiles', action='store_true', help='After the report, fill physicians without a profile (physician_profiles/) into <run>/physician_profiles')
    parser.add_argument('--resume', metavar='RUN_ID', help='Resume the dated run; verified source markers skip work')
    return parser


def main(argv=None):
    """Parse arguments and dispatch to one mode; any error prints one line and exits 1."""
    args = build_parser().parse_args(argv)
    try:
        settings = load_master(args.settings, args.example)
        if args.page:
            settings['master']['page'] = str(Path(args.page).resolve())
        if args.out:
            settings['master']['output'] = str(writable(Path(args.out).resolve() / 'master'))
            settings['master']['decisions'] = str(writable(Path(args.out).resolve() / 'decisions'))
        if args.no_gdbbs:
            settings['source']['directories']['gdbbs'] = False
        if args.no_etd:
            settings['source']['mentors']['etd'] = False
        saved = settings['master'].get('namesake_author_evidence', '')
        if saved.startswith('inputs/') and not (BASE / saved).is_file():
            # Printed once a run really starts, so dry-run JSON and one-line errors stay clean.
            settings['master']['author_evidence_note'] = f'note: {saved} not supplied; running without saved author evidence'
            settings['master']['namesake_author_evidence'] = ''
        selected = selected_sources(args, settings)
        if args.plan and not args.build_author_evidence:
            raise ValueError('--plan requires --build-author-evidence')
        if args.build_author_evidence:
            return run_author_evidence(args, settings)
        if args.namesake_audit:
            return run_namesake_audit(args, settings)
        if args.dry_run:
            return run_dry_plan(settings, selected)
        return run_refresh(args, settings, selected)
    except Exception as exc:
        print(f'Master refresh failed: {type(exc).__name__}: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
