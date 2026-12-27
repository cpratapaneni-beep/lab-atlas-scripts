"""Portable bundle integrity and safe archive helpers (stdlib only)."""
from __future__ import annotations

import csv
import hashlib
import re
from pathlib import Path, PurePosixPath, PureWindowsPath


def sha256(path):
    checksum = hashlib.sha256()
    with Path(path).open('rb') as handle:
        for chunk in iter(lambda: handle.read(4 * 1024 * 1024), b''):
            checksum.update(chunk)
    return checksum.hexdigest()


def relative_name(name):
    """Reject traversal and Windows drive/ADS paths even on POSIX."""
    posix = PurePosixPath(name)
    windows = PureWindowsPath(name)
    if (not name or '\\' in name or ':' in name or posix.is_absolute()
            or windows.drive or '..' in posix.parts):
        raise ValueError(f'Unsafe archive path: {name}')
    return posix


def contained(root, name):
    candidate = root.joinpath(*relative_name(name).parts)
    if not candidate.resolve().is_relative_to(root.resolve()):
        raise ValueError(f'Archive path escapes destination: {name}')
    return candidate


def manifest(directory, filename):
    path = Path(directory) / filename
    if not path.is_file():
        raise FileNotFoundError(f'Missing {path}; download this manifest with its archives.')
    with path.open(encoding='utf-8-sig', newline='') as handle:
        rows = list(csv.DictReader(handle, delimiter='\t'))
    if not rows:
        raise ValueError(f'Empty manifest: {path}')
    seen = set()
    for row in rows:
        name = row.get('file', '')
        relative_name(name)
        if '/' in name or name in seen:
            raise ValueError(f'Duplicate or nested manifest filename: {name}')
        if not re.fullmatch(r'[a-fA-F0-9]{64}', row.get('sha256', '')):
            raise ValueError(f'Invalid sha256 for {name} in {path}')
        seen.add(name)
    return rows


def verify(directory, row):
    path = Path(directory) / row['file']
    if not path.is_file():
        raise FileNotFoundError(f'Missing {path}; download the file listed in the manifest.')
    if sha256(path).lower() != row['sha256'].lower():
        raise ValueError(f'SHA256 mismatch: {path}; download a fresh copy. Nothing was restored.')
    return path
