"""Explain, source by source, what a local pipeline installation still needs; never read credentials.

Usage: python pipeline/tools/check_setup.py [--settings FILE]
Without --settings, pipeline/settings.local.toml is checked when present, else pipeline/settings.toml.
Exit status is 1 when any enabled source is not runnable, else 0.
"""
from __future__ import annotations

import argparse
import importlib
import re
import shutil
import sys
from pathlib import Path

# tomllib is unavailable before 3.11; the Python check still explains the fix.
try:
    import tomllib
except ImportError:
    tomllib = None

PIPELINE = Path(__file__).resolve().parents[1]
IMPORTS = {'pypdf': 'pypdf', 'requests': 'requests', 'beautifulsoup4': 'bs4',
           'lxml': 'lxml', 'openpyxl': 'openpyxl', 'zstandard': 'zstandard', 'pytest': 'pytest'}
# Generated on demand, not required inputs.
OUTPUT_FIELDS = ('raw', 'etd_cache')
# Inputs that must exist before a local source can run.
PATH_FIELDS = {'collector_root', 'audit_root', 'names', 'roster', 'identity_map'}
SETUP_ACTION = 'Run pipeline/tools/setup_data.py with your downloaded archive and inputs_pack folders; correct this path in local settings if needed.'
EMAIL = re.compile(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}')


def master_io():
    """lib.master_io (needs Python 3.11+ for tomllib), or None when it cannot import."""
    if str(PIPELINE) not in sys.path:
        sys.path.insert(0, str(PIPELINE))
    try:
        return importlib.import_module('lib.master_io')
    except ImportError:
        return None


def real_email(value):
    """True when value holds an email address that is not the template placeholder."""
    return bool(EMAIL.search(value)) and 'YOUR_EMAIL' not in value and '@example.' not in value


def check(settings_file=None):
    failures = []

    def item(ok, message, action, indent=''):
        print(f'{indent}{"OK" if ok else "MISSING"}: {message}' + ('' if ok else f' -> {action}'))
        if not ok:
            failures.append(message)

    item(sys.version_info >= (3, 11), 'Python 3.11 or newer', 'Install Python 3.11+ from https://www.python.org/downloads/; recreate and activate the virtual environment.')
    requirements = PIPELINE / 'requirements.txt'
    for line in requirements.read_text(encoding='utf-8').splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        package = re.split(r'[<>=!~;\[]', line.strip(), maxsplit=1)[0]
        module = IMPORTS.get(package, package.replace('-', '_'))
        try:
            importlib.import_module(module)
            available = True
        except (ImportError, OSError):
            available = False
        item(available, f'Package {package}', 'Activate the virtual environment, then run: python -m pip install -r pipeline/requirements.txt')
    if tomllib is None:
        return 1
    loader = master_io()
    if settings_file is None:
        settings_file = loader.default_settings_path() if loader else PIPELINE / 'settings.toml'
    settings_file = Path(settings_file).resolve()
    item(settings_file.is_file(), f'Settings file {settings_file}', 'Copy pipeline/settings.example.toml to pipeline/settings.local.toml; pass --settings pipeline/settings.local.toml.')
    if not settings_file.is_file():
        return 1
    try:
        # utf-8-sig: Windows PowerShell/Notepad may save settings with a byte-order mark.
        settings = tomllib.loads(settings_file.read_text(encoding='utf-8-sig'))
    except (OSError, ValueError) as error:
        print(f'INVALID: settings cannot load ({type(error).__name__}); correct TOML quoting and table names.')
        return 1
    base = settings_file.parent

    def path_item(value, label, action=SETUP_ACTION, indent='  '):
        path = (base / Path(value).expanduser()).resolve()
        item(path.exists(), f'{label}: {path}', action, indent)

    # The pipeline's own validation (required keys, hosts, request intervals) runs on the full file.
    if loader is not None:
        try:
            loader.load_master(settings_file)
            item(True, 'Settings pass pipeline validation', '')
        except ValueError as error:
            item(False, f'Settings pass pipeline validation ({error})', 'Change the setting named in the message.')
    deprecated = loader.DEPRECATED_HOSTS if loader else frozenset()
    sources = settings.get('source', {})
    enabled = [name for name, source in sources.items() if isinstance(source, dict) and source.get('enabled', False)]
    for name, source in sources.items():
        if not isinstance(source, dict):
            continue
        if name not in enabled:
            reason = source.get('disabled_reason') or 'enabled = false'
            print(f'[{name}] disabled: {reason}. Set source.{name}.enabled = true once it is ready to run.')
            continue
        print(f'[{name}] enabled')
        check_source(name, source, deprecated, item, path_item)
    http = settings.get('http', {})
    print('[http]')
    for field in ('mailto', 'user_agent'):
        item(real_email(http.get(field, '')), f'Contact email in http.{field}',
             f'Replace YOUR_EMAIL@example.edu in http.{field} with your email in settings.local.toml.', '  ')
    master = settings.get('master', {})
    if enabled:
        print('[master]')
        for field in ('page', 'identity_map'):
            if master.get(field):
                path_item(master[field], f'master.{field}')
        for value in master.get('sidecars', {}).values():
            path_item(value, 'master.sidecars')
    if 'publications' in enabled:
        if master.get('publication_settings'):
            path_item(master['publication_settings'], 'master.publication_settings',
                      'Copy pipeline/settings.example.toml to pipeline/settings.local.toml, then replace the contact email.')
        for field, value in settings.get('paths', {}).items():
            if field in ('cache', 'output'):
                continue
            for entry in value if isinstance(value, list) else [value]:
                path_item(entry, f'paths.{field}')
    key = http.get('ncbi_key_file', '')
    key_path = (base / Path(key).expanduser()).resolve() if key else None
    print('OK: NCBI key file present (contents not read).' if key_path and key_path.is_file()
          else 'INFO: NCBI key file optional, slower without; save your key in the file named by http.ncbi_key_file if desired.')
    disk_root = base.parent / 'data'
    while not disk_root.exists():
        disk_root = disk_root.parent
    free = shutil.disk_usage(disk_root).free
    item(free >= 25 * 1024 ** 3, f'Free disk {free / 1024 ** 3:.1f} GB (25 GB recommended minimum)', 'Free at least 25 GB on the data drive; live runs may need additional space.')
    print(f'{len(failures)} required items missing.' if failures else 'Ready for the enabled sources. Review reports before changing the page.')
    return 1 if failures else 0


def check_source(name, source, deprecated, item, path_item):
    """Report what one enabled source needs; every MISSING line makes the check fail."""
    host = source.get('host', '')
    if host in deprecated:
        item(False, f'{name}.host "{host}" is DEPRECATED / DO NOT USE',
             f'Set source.{name}.host = "local" (see settings.example.toml) or source.{name}.enabled = false.', '  ')
    else:
        item(host == 'local', f'{name} runs locally', f'Set source.{name}.host = "local" in your local settings.', '  ')
    python = source.get('python', '')
    if python and shutil.which(python):
        item(True, f'{name}.python: {python}', '', '  ')
    elif python:
        # Not a failure: sources/common.py falls back to the running Python, whose packages are checked above.
        print(f'  NOTE: {name}.python {python} is not on this machine; this source will run with {sys.executable}.')
    for field in sorted(PATH_FIELDS):
        if source.get(field):
            path_item(source[field], f'{name}.{field}')
    for field in ('duplicate_decision_files', 'degree_decision_files'):
        for value in source.get(field, []):
            path_item(value, f'{name}.{field}')
    for pdf in source.get('symposium_pdfs', []):
        path_item(pdf['path'], f'{name}.symposium_pdfs')
    if name == 'publications':
        item(bool(source.get('audit_commands')), 'Publication audit commands configured', 'Known open item: obtain reviewed attribution/audit/export commands before enabling publications; otherwise set source.publications.enabled = false.', '  ')
    if name == 'mentors':
        item(bool(source.get('etd_seed_urls')), 'Public ETD seeds configured', 'Set source.mentors.etd_seed_urls to reviewed public honors listing URLs.', '  ')
    item(real_email(source.get('user_agent', '')), f'Contact email in source.{name}.user_agent',
         f'Replace YOUR_EMAIL@example.edu in source.{name}.user_agent with your email in settings.local.toml.', '  ')
    for field in OUTPUT_FIELDS:
        if source.get(field):
            print(f'  INFO: {name}.{field} will be created when used.')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--settings', type=Path, help='settings file (default: settings.local.toml if present, else settings.toml)')
    args = parser.parse_args(argv)
    return check(args.settings)


if __name__ == '__main__':
    raise SystemExit(main())
