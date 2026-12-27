"""Validated file operations, fingerprints and master configuration."""
from __future__ import annotations

import csv
import hashlib
import json
import re
import tomllib
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
from runtime import with_contact

SOURCE_NAMES = ('directories', 'grants', 'publications', 'mentors', 'links')


def writable(path):
    target = Path(path).resolve()
    allowed = target.is_relative_to(BASE) or target.is_relative_to(BASE.parent / 'data')
    if not allowed or target.is_relative_to(BASE / '_kili_src'):
        raise ValueError(f'Writes must stay inside pipeline/ or sibling data/, outside _kili_src/: {target}')
    return target


def hash_file(path):
    checksum = hashlib.sha256()
    with Path(path).open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            checksum.update(chunk)
    return checksum.hexdigest()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def write_json(path, value):
    target = writable(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(target)


def write_rows(path, rows, fields=None):
    target = writable(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.suffix == '.jsonl':
        target.write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows), encoding='utf-8')
        return
    columns = fields or sorted({key for row in rows for key in row}) or ['record_id', 'reason']
    with target.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        for row in rows:
            writer.writerow({key: json.dumps(value, ensure_ascii=False, sort_keys=True) if isinstance(value, (list, dict)) else value for key, value in row.items()})


def read_rows(path):
    target = Path(path)
    if target.suffix == '.csv':
        with target.open(encoding='utf-8-sig', newline='') as handle:
            return list(csv.DictReader(handle))
    if target.suffix == '.jsonl':
        # Split on newline only: str.splitlines() also breaks on U+2028/U+0085 inside JSON strings (thesis titles).
        return [json.loads(line) for line in target.read_text(encoding='utf-8-sig').split('\n') if line.strip()]
    payload = json.loads(target.read_text(encoding='utf-8-sig'))
    if not isinstance(payload, list):
        raise ValueError(f'Expected record list: {target}')
    return payload


class SettingsError(ValueError):
    """A settings file that cannot be used; the message names the file and the setting to change."""


# Hosts that must never run a job (add your own).
DEPRECATED_HOSTS = frozenset()
# Remote hosts a source may name. Empty until the user approves a replacement host (see STATE.md).
APPROVED_REMOTE_HOSTS = frozenset()
REQUIRED_KEYS = {
    'http': ('ncbi_key_file', 'openalex_key_file'),
    'master': ('page', 'output', 'decisions', 'example_directory', 'warn_drop_fraction', 'fail_drop_fraction'),
}
SOURCE_REQUIRED_KEYS = ('host', 'enabled', 'raw', 'collector_root', 'request_interval', 'timeout_seconds',
                        'user_agent', 'estimated_requests', 'estimated_runtime')
MASTER_NUMBER_KEYS = ('warn_drop_fraction', 'fail_drop_fraction')
SOURCE_NUMBER_KEYS = ('request_interval', 'timeout_seconds')
SOURCE_PATH_FIELDS = ('raw', 'collector_root', 'audit_root', 'names', 'roster', 'identity_map', 'etd_cache')


def default_settings_path():
    """Settings file to use when the caller does not pass --settings.

    Returns pipeline/settings.local.toml (a private copy of settings.example.toml)
    when it exists, else pipeline/settings.toml (the owner's checked-in settings).
    Entry points call this for their --settings default.
    """
    local = BASE / 'settings.local.toml'
    return local if local.is_file() else BASE / 'settings.toml'


def read_settings(target):
    """Parse a TOML settings file; a missing or malformed file raises SettingsError."""
    if not target.is_file():
        raise SettingsError(f'Settings file not found: {target}. Copy pipeline/settings.example.toml '
                            'to pipeline/settings.local.toml and edit it.')
    try:
        # utf-8-sig: Windows PowerShell/Notepad may save settings with a byte-order mark.
        return tomllib.loads(target.read_text(encoding='utf-8-sig'))
    except tomllib.TOMLDecodeError as error:
        raise SettingsError(f'{target.name} is not valid TOML ({error}); check quoting and [table] names.') from error


def is_number(value):
    # bool is an int subclass; true/false is never a valid number here.
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def validate_master(settings, target):
    """Raise SettingsError naming the first [section].key that is missing, mistyped or unsafe.

    Runs before any path is resolved, so a bad file never reaches a collector.
    """
    name = target.name
    for section, keys in REQUIRED_KEYS.items():
        table = settings.get(section)
        if not isinstance(table, dict):
            raise SettingsError(f'{name}: missing [{section}] table; copy it from settings.example.toml.')
        for key in keys:
            if key not in table:
                raise SettingsError(f'{name}: missing [{section}].{key}; copy it from settings.example.toml.')
    for key in MASTER_NUMBER_KEYS:
        value = settings['master'][key]
        if not is_number(value):
            raise SettingsError(f'{name}: [master].{key} must be a number, got {value!r}.')
    sources = settings.get('source')
    if not isinstance(sources, dict):
        raise SettingsError(f'{name}: missing [source] tables; copy them from settings.example.toml.')
    for source_name in SOURCE_NAMES:
        source = sources.get(source_name)
        label = f'[source.{source_name}]'
        if not isinstance(source, dict):
            raise SettingsError(f'{name}: missing {label} table; copy it from settings.example.toml '
                                'and set enabled = false if you do not run this source.')
        for key in SOURCE_REQUIRED_KEYS:
            if key not in source:
                raise SettingsError(f'{name}: missing {label}.{key}; copy it from settings.example.toml.')
        for key in SOURCE_NUMBER_KEYS:
            value = source[key]
            if not is_number(value):
                raise SettingsError(f'{name}: {label}.{key} must be a number, got {value!r}.')
        host = source['host']
        # Deprecated hosts are refused even for disabled sources, so no file can name one by accident.
        if host in DEPRECATED_HOSTS:
            raise SettingsError(f'{name}: {label}.host = "{host}" is DEPRECATED / DO NOT USE. '
                                f'Set {label}.host = "local" (settings.example.toml shows the local '
                                f'collector_root layout) or set {label}.enabled = false.')
        if host != 'local' and host not in APPROVED_REMOTE_HOSTS:
            raise SettingsError(f'{name}: {label}.host = "{host}" is not an approved host; set {label}.host = "local".')
        minimum = 1.05 if source_name == 'grants' else 1.0
        if source['request_interval'] < minimum:
            raise SettingsError(f'{name}: {label}.request_interval must be at least {minimum} seconds.')


def resolve(base, value):
    """Absolute path for a settings value; relative values are relative to the settings file's folder."""
    return str((base / Path(value).expanduser()).resolve())


def load_master(path, example=False):
    """Load, validate and resolve master settings; raises SettingsError with the setting to fix."""
    target = Path(path).resolve()
    settings = with_contact(read_settings(target))
    validate_master(settings, target)
    base = target.parent
    for field in ('ncbi_key_file', 'openalex_key_file'):
        settings['http'][field] = resolve(base, settings['http'][field])
    master = settings['master']
    for field in ('page', 'output', 'decisions', 'example_directory'):
        master[field] = resolve(base, master[field])
    master['sidecars'] = {key: str((base / value).resolve()) for key, value in master.get('sidecars', {}).items()}
    for field in ('identity_map', 'publication_settings'):
        if master.get(field):
            master[field] = resolve(base, master[field])
    writable(master['output'])
    writable(master['decisions'])
    if not 0 <= master['warn_drop_fraction'] < master['fail_drop_fraction'] <= 1:
        raise SettingsError(f'{target.name}: require 0 <= [master].warn_drop_fraction < [master].fail_drop_fraction <= 1')
    for name in SOURCE_NAMES:
        source = settings['source'][name]
        local = source['host'] == 'local'
        # Paths of a remote source name files on that machine and stay as written; raw output is always local.
        for field in SOURCE_PATH_FIELDS:
            if source.get(field) and (local or field == 'raw'):
                source[field] = resolve(base, source[field])
        for field in ('duplicate_decision_files', 'degree_decision_files'):
            source[field] = [resolve(base, value) for value in source.get(field, [])]
        if local:
            for item in source.get('symposium_pdfs', []):
                item['path'] = resolve(base, item['path'])
    if example:
        root = Path(master['example_directory'])
        master['page'] = str(root / 'baseline.html')
        master['sidecars'] = {}
        master['output'] = str(BASE / 'out' / 'master')
        master['decisions'] = str(BASE / 'out' / 'master_example_decisions')
        for name in SOURCE_NAMES:
            settings['source'][name].update(host='local', raw=str(root / f'{name}.jsonl'), enabled=True)
        settings['source']['directories']['duplicate_decision_files'] = [str(root / 'duplicate_decisions.csv')]
        settings['source']['directories']['degree_decision_files'] = []
    return settings


def safe_run_id(value):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}', value):
        raise ValueError('Invalid run ID; use 1-80 letters, digits, underscore or hyphen')
    return value
