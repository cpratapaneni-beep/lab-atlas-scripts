"""Package repository inputs for a portable installation; never collect live data."""
from __future__ import annotations

import argparse
import csv
import re
import tempfile
import zipfile
from pathlib import Path

from portable_common import sha256

# Source paths and destinations are explicit so the pack cannot silently omit
# required inputs or flatten historical review/cache directories.
GROUPS = {
    'publications': [
        ('artifacts/v116_pubfix/in', 'publications/v116_pubfix/in', True),
        ('artifacts/v116_pubfix/out_final', 'publications/v116_pubfix/out_final', True),
        ('artifacts/v116_pubfix/review', 'publications/v116_pubfix/review', True),
        ('artifacts/v117_pubfix/review', 'publications/v117_pubfix/review', True),
        ('artifacts/v117_pubfix/out', 'publications/v117_pubfix/out', True),
        ('artifacts/v116_pubfix/cache', 'publications/v116_pubfix/cache', False),
        ('artifacts/v117_pubfix/cache', 'publications/v117_pubfix/cache', False),
        ('artifacts/v117_pubfix/linkcache', 'publications/v117_pubfix/linkcache', False),
    ],
    'mentors': [
        ('artifacts/v90_sure_history/build_v90.py', 'mentors/build_v90.py', True),
        ('artifacts/v90_sure_history/sources', 'mentors/sources', True),
    ],
    'page': [('artifacts/v118_merge/Emory_Lab_Atlas_v118.html', 'page/Emory_Lab_Atlas_v118.html', True)],
    'links': [('pipeline/local_collectors/links_v97', 'links', True)],
}

SECRET_PATTERNS = [
    re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
    re.compile(rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b'),
    re.compile(rb'\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b'),
    re.compile(rb'''(?i)(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)["']?\s*[:=]\s*["']?[A-Za-z0-9_+/=-]{16,}'''),
]


def excluded(path):
    parts = [part.lower() for part in path.parts]
    return any(part.startswith(('.venv', '.env')) or part in
               ('venv', '.git', '__pycache__', 'node_modules', '.pytest_cache')
               or part.endswith(('.pem', '.key', '.pyc')) or 'api_key' in part for part in parts)


SAVED_PAGE_DIRS = {'cache', 'linkcache', 'sources'}
KEY_VALUE = SECRET_PATTERNS[3]


def redacted_page(path):
    """Saved public web pages (third-party HTML/JSON) can carry client-side widget keys or
    publisher session tokens. Keep the page, blank the value. Hard secrets still fail."""
    payload = path.read_bytes()
    if any(pattern.search(payload) for pattern in SECRET_PATTERNS[:3]):
        raise ValueError(f'Possible secret in {path}; remove/redact it before packaging.')
    return KEY_VALUE.sub(lambda m: re.sub(rb'[A-Za-z0-9_+/=-]{16,}$', b'REDACTED', m.group(0)), payload)


def check_secrets(path):
    # Overlap preserves matches crossing a read boundary. Never print a match.
    carry = b''
    with path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            payload = carry + chunk
            if any(pattern.search(payload) for pattern in SECRET_PATTERNS):
                raise ValueError(f'Possible secret in {path}; remove/redact it before packaging.')
            carry = payload[-4096:]


def build(repo, out):
    repo, out = Path(repo).resolve(), Path(out).resolve()
    selections = {}
    skipped_cache = []
    for group, roots in GROUPS.items():
        files = []
        for source, destination, required in roots:
            root = repo / source
            if not root.exists():
                if required:
                    raise FileNotFoundError(f'Required input missing: {source}')
                continue
            if out.is_relative_to(root):
                raise ValueError(f'Output must be outside input tree: {source}')
            candidates = sorted(root.rglob('*')) if root.is_dir() else [root]
            for path in candidates:
                if excluded(path.relative_to(repo)):
                    continue
                if path.is_symlink():
                    raise ValueError(f'Symlink input forbidden: {path}')
                if path.is_file():
                    data = None
                    try:
                        check_secrets(path)
                    except ValueError:
                        if not SAVED_PAGE_DIRS & set(path.relative_to(repo).parts):
                            raise
                        data = redacted_page(path)
                        skipped_cache.append(path.relative_to(repo).as_posix())
                    suffix = path.relative_to(root).as_posix() if root.is_dir() else ''
                    name = f'{destination}/{suffix}' if suffix else destination
                    files.append((path, name, data))
        if not files:
            raise ValueError(f'No files selected for {group}')
        selections[group] = files
    out.mkdir(parents=True, exist_ok=True)
    # Publish the manifest last. Failed scans never publish any new bundle.
    with tempfile.TemporaryDirectory(prefix='pack-', dir=out) as temporary:
        staging = Path(temporary)
        rows = []
        for group, files in selections.items():
            target = staging / f'{group}.zip'
            with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, allowZip64=True) as archive:
                for path, name, data in files:
                    if data is None:
                        archive.write(path, name)
                    else:
                        archive.writestr(name, data)
            rows.append({'file': target.name, 'bytes': target.stat().st_size,
                         'sha256': sha256(target), 'what': group})
        with (staging / 'PACK_MANIFEST.tsv').open('w', encoding='utf-8', newline='') as handle:
            writer = csv.DictWriter(handle, fieldnames=['file', 'bytes', 'sha256', 'what'], delimiter='\t')
            writer.writeheader()
            writer.writerows(rows)
        for row in rows:
            (staging / row['file']).replace(out / row['file'])
        (staging / 'PACK_MANIFEST.tsv').replace(out / 'PACK_MANIFEST.tsv')
    if skipped_cache:
        (out / 'REDACTED_PAGES.txt').write_text('\n'.join(skipped_cache) + '\n', encoding='utf-8')
        print(f'Redacted token-like values in {len(skipped_cache)} saved web pages (listed in REDACTED_PAGES.txt)')
    print(f'Packed {len(rows)} groups into {out}')
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    try:
        build(args.repo, args.out)
    except (ValueError, OSError) as error:
        parser.exit(1, f'ERROR: {error}\n')


if __name__ == '__main__':
    main()
