"""Verify downloaded manifests and restore portable data, without network access."""
from __future__ import annotations

import argparse
import json
import shutil
import stat
import tarfile
import tempfile
import zipfile
from pathlib import Path

from portable_common import contained, manifest, relative_name, verify

ARCHIVES = {
    'kili_workbench_emory-lab-atlas-scraper': {'directories', 'grants'},
    'kili_workbench_atlas_misc': {'publications'},
    'kili_emory_pubmed_run': {'publications'},
    'kili_workbench_project1_full_publication_audit': {'publications'},
}
PACKS = {'publications': {'publications', 'directories'}, 'mentors': {'mentors'},
         'links': {'links'}, 'page': {'directories', 'grants', 'publications', 'mentors', 'links'}}
SOURCES = {'directories', 'grants', 'publications', 'mentors', 'links'}
DISK_BYTES = 25 * 1024 ** 3


def archive_stem(filename):
    if not filename.endswith('.tar.zst'):
        raise ValueError(f'Expected .tar.zst archive: {filename}')
    return filename[:-8]


def skip_environment(name):
    return any(part.startswith('.venv') or part == 'venv' for part in relative_name(name).parts)


def extract_tar(path, destination):
    import zstandard

    skipped = []
    # A seekable temporary tar is required for hard links to earlier members.
    with tempfile.TemporaryFile(dir=destination.parent) as temporary:
        with path.open('rb') as handle:
            zstandard.ZstdDecompressor().copy_stream(handle, temporary)
        temporary.seek(0)
        with tarfile.open(fileobj=temporary, mode='r:') as archive:
            def keep(member, target):
                try:
                    relative_name(member.name)
                    if skip_environment(member.name):
                        skipped.append(member.name)
                        return None
                    if member.issym():
                        # Symlinks are unnecessary for these inputs and differ
                        # across OSes; skip all of them, including absolute ones.
                        skipped.append(member.name)
                        return None
                    if member.islnk():
                        contained(destination, member.linkname)
                    if not (member.isfile() or member.isdir() or member.islnk()):
                        skipped.append(member.name)
                        return None
                    return tarfile.data_filter(member, target)
                except (ValueError, tarfile.FilterError):
                    skipped.append(member.name)
                    return None
            archive.extractall(destination, filter=keep)
    return skipped


def extract_zip(path, destination, group):
    skipped = []
    with zipfile.ZipFile(path) as archive:
        seen = set()
        for member in archive.infolist():
            name = relative_name(member.filename)
            if name.parts[0] != group:
                raise ValueError(f'Unexpected root in {path.name}: {member.filename}; expected {group}/')
            key = member.filename.casefold()
            if key in seen:
                raise ValueError(f'Duplicate zip member: {member.filename}')
            seen.add(key)
            target = contained(destination, name.as_posix())
            if stat.S_ISLNK(member.external_attr >> 16) or skip_environment(member.filename):
                skipped.append(member.filename)
                continue
            if member.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(member) as source, target.open('wb') as output:
                    shutil.copyfileobj(source, output)
    return skipped


def free_space(path):
    root = Path(path).resolve()
    while not root.exists():
        root = root.parent
    return shutil.disk_usage(root).free


def restore(archive_dir, pack_dir, data_dir, only=None):
    selected = set(only.split(',')) if only else SOURCES
    if not selected or selected - SOURCES:
        raise ValueError(f'Unknown --only groups: {sorted(selected - SOURCES)}; choose {sorted(SOURCES)}')
    data_dir = Path(data_dir).resolve()
    print('Allow about 25 GB free for restored inputs and a temporary seekable tar; live runs need more.', flush=True)
    available = free_space(data_dir)
    print(f'Free disk: {available / 1024 ** 3:.1f} GB', flush=True)
    archive_rows = manifest(archive_dir, 'MANIFEST.tsv') if selected & {'directories', 'grants', 'publications'} else []
    pack_rows = manifest(pack_dir, 'PACK_MANIFEST.tsv')
    jobs = []
    needed_archives = {name for name, groups in ARCHIVES.items() if groups & selected}
    for row in archive_rows:
        name = archive_stem(row['file'])
        if name in needed_archives:
            jobs.append((Path(archive_dir), row, data_dir / 'collectors' / name, None))
            needed_archives.remove(name)
    needed_packs = {name for name, groups in PACKS.items() if groups & selected}
    for row in pack_rows:
        name = Path(row['file']).stem
        if name in needed_packs:
            jobs.append((Path(pack_dir), row, data_dir / name, name))
            needed_packs.remove(name)
    if needed_archives or needed_packs:
        raise ValueError(f'Manifests lack required groups: {sorted(needed_archives | needed_packs)}')
    # Verify every selected input, even when already restored. A corrupted
    # downloaded file must never pass merely because a marker exists.
    verified = [(verify(folder, row), row, target, group) for folder, row, target, group in jobs]
    pending = []
    for path, row, target, group in verified:
        marker = target / '.restored'
        expected = {'sha256': row['sha256'].lower(), 'layout': 1}
        if marker.is_file():
            try:
                previous = json.loads(marker.read_text(encoding='utf-8'))
            except (ValueError, OSError) as error:
                raise ValueError(f'Invalid restore marker {marker}; move this group aside and restore again.') from error
            if previous == expected:
                print(f'SKIP verified {row["file"]}')
                continue
            raise ValueError(f'Changed bundle for {target}; move this group aside before restoring again.')
        if target.exists():
            raise ValueError(f'Unmarked destination {target}; move it aside before restoring again.')
        pending.append((path, row, target, group, expected))
    if pending and available < DISK_BYTES:
        raise ValueError('Less than 25 GB free. Free disk space on the data drive and retry.')
    data_dir.mkdir(parents=True, exist_ok=True)
    for path, row, target, group, expected in pending:
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='restore-', dir=data_dir) as temporary:
            staging = Path(temporary)
            if group:
                skipped = extract_zip(path, staging, group)
                result = staging / group
                if group == 'publications':
                    # Historical receipt caches are optional pack inputs. Empty
                    # cache directories keep the fixed settings layout usable
                    # when a maintainer had no receipts for one cache group.
                    for cache in ('v116_pubfix/cache', 'v117_pubfix/cache', 'v117_pubfix/linkcache'):
                        (result / cache).mkdir(parents=True, exist_ok=True)
            else:
                result = staging / 'contents'
                result.mkdir()
                skipped = extract_tar(path, result)
            (result / '.skipped.txt').write_text('\n'.join(skipped), encoding='utf-8')
            (result / '.restored').write_text(json.dumps(expected), encoding='utf-8')
            result.rename(target)
        print(f'OK {row["file"]}; skipped {len(skipped)} unsafe/environment entries')
    print('Restore complete. Run check_setup.py with your local settings.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive-dir', required=True, type=Path)
    parser.add_argument('--pack-dir', required=True, type=Path)
    parser.add_argument('--data-dir', type=Path, default=Path(__file__).resolve().parents[2] / 'data')
    parser.add_argument('--only', help='Comma-separated sources: directories,grants,publications,mentors,links')
    args = parser.parse_args()
    try:
        restore(args.archive_dir, args.pack_dir, args.data_dir, args.only)
    except (ValueError, OSError, tarfile.TarError, zipfile.BadZipFile, ImportError) as error:
        parser.exit(1, f'ERROR: {error}\n')


if __name__ == '__main__':
    main()
