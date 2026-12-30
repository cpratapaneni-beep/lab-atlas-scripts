#!/usr/bin/env python3
"""One entry point for the Lab Atlas data refresh: setup checks, the offline demo, runs and status.

Every subcommand runs an existing script (master.py, tools/check_setup.py,
tools/setup_data.py, pytest) with this same Python interpreter; this file adds
no refresh logic of its own. Nothing here rebuilds or publishes a page.

    python pipeline/atlas.py doctor         what is still missing on this computer
    python pipeline/atlas.py demo           offline example run, no network
    python pipeline/atlas.py setup ...      restore downloaded data (tools/setup_data.py)
    python pipeline/atlas.py plan           what each source would do (master.py --dry-run)
    python pipeline/atlas.py run SOURCE     refresh one source (master.py --only SOURCE)
    python pipeline/atlas.py status         past runs, newest first, with their CHANGES.md
    python pipeline/atlas.py test           the pipeline's own test suite
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

PIPELINE = Path(__file__).resolve().parent
LOCAL_SETTINGS = PIPELINE / 'settings.local.toml'
DEFAULT_SETTINGS = PIPELINE / 'settings.toml'
EXAMPLE_SETTINGS = PIPELINE / 'settings.example.toml'
EXAMPLE_FIXTURES = PIPELINE / 'example' / 'master'
# master.py --example always writes here, whatever the settings say.
EXAMPLE_OUTPUT = PIPELINE / 'out' / 'master'
# Same order master.py uses (lib/master_io.SOURCE_NAMES); test_atlas_cli checks they agree.
SOURCE_NAMES = ('directories', 'grants', 'publications', 'mentors', 'links')
MINIMUM_PYTHON = (3, 11)
PASSTHROUGH = ('setup', 'test')
INPUTS = PIPELINE / 'inputs'
VENV = PIPELINE / '.venv'
PYTHON = VENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
FILES = [
    ('page.html', True, 'current Atlas page; copy it here and rename it'),
    ('contact.txt', False, 'your public API contact address; written by setup'),
    ('links_v97/sitemap_urls.txt', False, 'link discovery seeds; required with identity_review.csv'),
    ('links_v97/identity_review.csv', False, 'reviewed link identity decisions'),
    ('author_evidence.jsonl', False, 'saved author evidence for namesake checks'),
    ('namesake_registry.csv', False, 'reviewed namesake pairs'),
    ('duplicate_people_candidates.csv', False, 'reviewed duplicate-person decisions'),
    ('spring_2026_symposium_abstracts.pdf', False, 'Spring 2026 symposium mentors'),
]


class UserError(Exception):
    """An expected problem the user can fix; printed as one line, never as a traceback."""


def check():
    """List portable inputs; doctor additionally checks settings and each enabled source."""
    print(f'Inputs folder: {INPUTS}')
    ready = PYTHON.is_file()
    print(('ok      ' if ready else 'MISSING ') + 'environment (python pipeline/atlas.py setup)')
    for name, required, purpose in FILES:
        found = (INPUTS / name).is_file()
        ready = ready and (found or not required)
        label = 'ok      ' if found else 'MISSING ' if required else 'absent  '
        print(f'{label}{name}: {purpose}')
    return ready


def setup():
    """Create the portable environment; archive restoration remains setup with arguments."""
    INPUTS.mkdir(exist_ok=True)
    if not PYTHON.is_file():
        subprocess.run([sys.executable, '-m', 'venv', str(VENV)], check=True)
    subprocess.run([str(PYTHON), '-m', 'pip', 'install', '-q', '-r', str(PIPELINE / 'requirements.txt')], check=True)
    contact = INPUTS / 'contact.txt'
    if not contact.is_file() and sys.stdin.isatty():
        address = input('Your email for public API requests (Enter to skip): ').strip()
        if address:
            contact.write_text(address + '\n', encoding='utf-8')
    check()
    return 0


def resolve_settings(flag, fallback=DEFAULT_SETTINGS):
    """--settings wins; else settings.local.toml if present; else the fallback file."""
    if flag:
        path = Path(flag).expanduser().resolve()
    elif LOCAL_SETTINGS.is_file():
        path = LOCAL_SETTINGS
    else:
        path = fallback
    if not path.is_file():
        raise UserError(f'settings file not found: {path}. '
                        'Copy pipeline/settings.example.toml to pipeline/settings.local.toml and edit it.')
    return path


def script(name):
    return str(PIPELINE / name)


def build_command(args):
    """Return (argv, cwd) for a subcommand that runs another script; cwd None keeps the caller's folder."""
    python = sys.executable
    if args.command == 'doctor':
        settings = resolve_settings(args.settings)
        return [python, script('tools/check_setup.py'), '--settings', str(settings)], None
    if args.command == 'demo':
        # The demo must work on a fresh copy, so without local settings it uses
        # the shipped example settings rather than the maintainer's settings.toml.
        settings = resolve_settings(args.settings, fallback=EXAMPLE_SETTINGS)
        if not EXAMPLE_FIXTURES.is_dir():
            raise UserError(f'example fixtures are missing: {EXAMPLE_FIXTURES}. '
                            'They ship in the downloaded Pipeline folder (pipeline/example/).')
        return [python, script('master.py'), '--settings', str(settings), '--example', '--offline'], None
    if args.command == 'setup':
        # Pass everything through; setup_data.py validates its own arguments.
        return [python, script('tools/setup_data.py'), *args.passthrough], None
    if args.command == 'plan':
        settings = resolve_settings(args.settings)
        return [python, script('master.py'), '--settings', str(settings), '--dry-run'], None
    if args.command == 'run':
        settings = resolve_settings(args.settings)
        runner = str(PYTHON) if PYTHON.is_file() else python
        command = [runner, script('master.py'), '--settings', str(settings)]
        if args.source:
            command += ['--only', args.source]
        if args.resume:
            command += ['--resume', args.resume]
        if args.offline:
            command.append('--offline')
        command += args.master_arguments
        return command, PIPELINE
    if args.command == 'test':
        # pytest.ini (testpaths, basetemp) is read from the pipeline folder.
        return [python, '-m', 'pytest', *args.passthrough], PIPELINE
    raise UserError(f'unknown command: {args.command}')


def output_roots(settings_path):
    """Folders that hold run directories: master.output from settings, then the example output."""
    import tomllib

    try:
        # utf-8-sig: Windows PowerShell/Notepad may save settings with a byte-order mark.
        settings = tomllib.loads(Path(settings_path).read_text(encoding='utf-8-sig'))
    except (OSError, ValueError) as error:
        raise UserError(f'cannot read settings {settings_path}: {error}') from error
    configured = settings.get('master', {}).get('output')
    if not configured:
        raise UserError(f'{settings_path} has no master.output setting.')
    roots = [(Path(settings_path).parent / Path(configured).expanduser()).resolve(), EXAMPLE_OUTPUT]
    unique = []
    for root in roots:
        if root not in unique:
            unique.append(root)
    return unique


def source_status(run_dir, changes):
    """Per-source status: changes.json when the run finished, else the *.done / *.error.log markers."""
    statuses = {}
    for name in SOURCE_NAMES:
        if changes is not None:
            entry = changes.get('sources', {}).get(name, {})
            status = entry.get('status', 'unknown')
            sanity = changes.get('diffs', {}).get(name, {}).get('sanity', {}).get('status')
            statuses[name] = f'{status} ({sanity})' if sanity else status
        elif (run_dir / f'{name}.error.log').is_file():
            statuses[name] = 'failed'
        elif (run_dir / f'{name}.done').is_file():
            statuses[name] = 'done'
        else:
            statuses[name] = 'not run'
    return statuses


def read_run(run_dir):
    """Summarise one run folder. Overall is PASS/FAIL from changes.json, else running/unfinished."""
    changes = None
    changes_file = run_dir / 'changes.json'
    if changes_file.is_file():
        try:
            changes = json.loads(changes_file.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            changes = None
    if changes is not None:
        overall = changes.get('status', 'unknown')
    elif (run_dir / 'active.lock').is_file():
        # The lock is removed when master.py exits normally; after a hard stop it stays.
        overall = 'running (or stopped hard: check no worker is running before removing active.lock)'
    else:
        overall = 'unfinished (no changes.json)'
    report = next((run_dir / name for name in ('CHANGES.md', 'NAMESAKES.md') if (run_dir / name).is_file()), None)
    return {'run_id': run_dir.name, 'path': run_dir, 'overall': overall,
            'sources': source_status(run_dir, changes), 'report': report,
            'modified': run_dir.stat().st_mtime}


def collect_runs(roots):
    """All run folders under the given roots, newest first (by folder time, then name)."""
    runs = []
    for root in roots:
        if not root.is_dir():
            continue
        for child in root.iterdir():
            if child.is_dir():
                runs.append(read_run(child))
    runs.sort(key=lambda run: (run['modified'], run['run_id']), reverse=True)
    return runs


def format_runs(runs, roots):
    if not runs:
        searched = ', '.join(str(root) for root in roots)
        return [f'No runs yet (looked in {searched}). Try: atlas demo']
    lines = []
    for run in runs:
        lines.append(f'{run["run_id"]}: {run["overall"]}')
        ran = [f'{name} {status}' for name, status in run['sources'].items() if status not in ('skipped', 'not run')]
        lines.append('  sources: ' + ('; '.join(ran) if ran else 'none ran'))
        lines.append(f'  report: {run["report"] or "none yet"}')
    return lines


def status(args):
    roots = output_roots(resolve_settings(args.settings))
    for line in format_runs(collect_runs(roots), roots):
        print(line)
    return 0


def parser():
    top = argparse.ArgumentParser(prog='atlas', description='Lab Atlas data refresh. Start with: atlas doctor, then atlas demo.')
    commands = top.add_subparsers(dest='command', required=True, metavar='COMMAND')

    def add(name, help_text, settings=True):
        sub = commands.add_parser(name, help=help_text, description=help_text)
        if settings:
            sub.add_argument('--settings', help='settings file (default: pipeline/settings.local.toml if present, else pipeline/settings.toml)')
        return sub

    add('doctor', 'Check Python, packages, data paths and contact email for the enabled sources.')
    add('check', 'List portable environment and inputs (use doctor for full source checks).', settings=False)
    add('demo', 'Run the offline example (no network); prints where its CHANGES.md is.')
    # setup and test forward their arguments untouched (see parse); listed here for --help.
    add('setup', 'Create portable environment; with arguments, restore downloaded data (atlas setup --help).', settings=False)
    add('plan', 'Show what each source would do, without network or writes (master.py --dry-run).')
    run = add('run', 'Refresh all enabled sources or one SOURCE; additional options go to master.py.')
    run.add_argument('source', nargs='?', choices=SOURCE_NAMES)
    run.add_argument('--resume', metavar='RUN_ID', help='continue the run folder with this name (see: atlas status)')
    run.add_argument('--offline', action='store_true', help='use cached raw data only; no network')
    add('status', 'List runs, newest first, with per-source status and the CHANGES.md path.')
    add('test', 'Run the pipeline test suite (extra arguments go to pytest).', settings=False)
    return top


def parse(argv):
    """Parse argv; for passthrough commands every later argument (even --help) belongs to the wrapped script."""
    if argv and argv[0] in PASSTHROUGH:
        return argparse.Namespace(command=argv[0], passthrough=list(argv[1:]), settings=None)
    if argv and argv[0] == 'run':
        # Validate source names here; master.py owns its remaining option grammar.
        parsed, remaining = parser().parse_known_args(argv[:1])
        rest = list(argv[1:])
        if rest and not rest[0].startswith('-'):
            source = rest.pop(0)
            if source not in SOURCE_NAMES:
                parser().error(f'unknown source: {source}')
            parsed.source = source
        settings = argparse.ArgumentParser(add_help=False)
        settings.add_argument('--settings')
        settings.add_argument('--resume')
        settings.add_argument('--offline', action='store_true')
        options, remaining = settings.parse_known_args(rest)
        parsed.settings = options.settings
        parsed.resume = options.resume
        parsed.offline = options.offline
        parsed.master_arguments = remaining
        return parsed
    return parser().parse_args(argv)


def main(argv=None):
    if sys.version_info < MINIMUM_PYTHON:
        print(f'atlas: Python 3.11 or newer is required (this is {sys.version.split()[0]}). '
              'Install it from https://www.python.org/downloads/', file=sys.stderr)
        return 1
    args = parse(sys.argv[1:] if argv is None else list(argv))
    try:
        if args.command == 'setup' and not args.passthrough:
            return setup()
        if args.command == 'check':
            return 0 if check() else 1
        if args.command == 'status':
            return status(args)
        command, cwd = build_command(args)
        if '--settings' in command:
            print(f'atlas: using settings {command[command.index("--settings") + 1]}', file=sys.stderr, flush=True)
        code = subprocess.call(command, cwd=cwd)
        if args.command == 'demo' and code == 0:
            print(f'atlas: demo finished. Open the newest CHANGES.md under {EXAMPLE_OUTPUT} (run: atlas status).')
        return code
    except UserError as error:
        print(f'atlas: {error}', file=sys.stderr)
        return 2
    except (OSError, subprocess.CalledProcessError) as error:
        print(f'atlas: {error}', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print('atlas: stopped. Rerun the same command with --resume RUN_ID to continue a run.', file=sys.stderr)
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
