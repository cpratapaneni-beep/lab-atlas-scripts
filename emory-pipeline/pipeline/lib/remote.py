"""Detached remote jobs: completion is an exact terminal log record, never a session lookup."""
from __future__ import annotations

import re
import shlex
import subprocess
import time
from pathlib import Path


def terminal_exit(log):
    lines = log.splitlines()
    matches = [re.fullmatch(r'EXIT (-?\d+)', line) for line in lines]
    codes = [int(match.group(1)) for match in matches if match is not None]
    if len(codes) > 1:
        raise ValueError('Multiple terminal EXIT records; log belongs to conflicting runs')
    if not codes:
        return None
    if not lines or re.fullmatch(r'EXIT (-?\d+)', lines[-1]) is None:
        raise ValueError('Output after terminal EXIT record')
    return codes[0]


def ssh(host, command):
    refuse_deprecated(host)
    return subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', host, command],
                          capture_output=True, text=True, timeout=45)


def launch_command(session, directory, argv):
    job = f'cd {shlex.quote(directory)} && {shlex.join(argv)}; result=$?; printf "EXIT %s\\n" "$result"'
    grouped = f'{{ {job}; }} > {shlex.quote(directory + "/run.log")} 2>&1'
    return f'tmux new -d -s {shlex.quote(session)} {shlex.quote(grouped)}'


from lib.master_io import DEPRECATED_HOSTS


def refuse_deprecated(host):
    if host.casefold().rstrip('.') in DEPRECATED_HOSTS:
        raise RuntimeError(f'host {host} is DEPRECATED / DO NOT USE')


def run_remote(ctx, source):
    config = ctx.settings['source'][source]
    if config['host'].casefold().rstrip('.') in DEPRECATED_HOSTS:
        raise RuntimeError(f'{source}: host {config["host"]} is DEPRECATED / DO NOT USE; '
                           'set host = "local" or a user-approved replacement in settings')
    # Remote installation is a copy of pipeline/, including the read-only mirror.
    root = config['remote_pipeline'].rstrip('/')
    if not root.startswith('/') or '/pipeline' not in root:
        raise ValueError('remote_pipeline must be an absolute path inside a pipeline directory')
    attempt = ctx.source_fingerprints[source][:16]
    directory = f'{root}/out/master/{ctx.run_id}/{source}/{attempt}'
    session = f'atlas-{source}-{ctx.run_id}'
    request = ctx.job_request(source, remote_directory=directory)
    local_request = ctx.out / 'raw' / source / 'request.json'
    from lib.master_io import write_json
    write_json(local_request, request)
    local_baseline = local_request.parent / 'baseline.json'
    write_json(local_baseline, ctx.blocks)
    if source == 'publications':
        request['publication_settings'] = root + '/settings.toml'
        write_json(local_request, request)
    prepared = ssh(config['host'], f'mkdir -p {shlex.quote(directory)}')
    if prepared.returncode:
        raise RuntimeError(f'{source}: remote preparation failed (SSH {prepared.returncode})')
    for local, remote in ((local_request, 'request.json'), (local_baseline, 'baseline.json')):
        subprocess.run(['scp', '-q', '-o', 'BatchMode=yes', str(local), f'{config["host"]}:{directory}/{remote}'], check=True, timeout=120)
    # Existing logs prove launch; never launch another job after an uncertain SSH response.
    check = ssh(config['host'], f'test -f {shlex.quote(directory + "/run.log")}')
    if check.returncode == 1:
        # An atomic launch claim prevents a second tmux job if SSH disconnected
        # after submitting the first launch but before its log was created.
        claim = ssh(config['host'], f'mkdir {shlex.quote(directory + "/launch.claim")}')
        if claim.returncode:
            raise RuntimeError(f'{source}: remote launch already claimed; inspect log before resuming')
        command = launch_command(session, directory, [config['python'], '-B', root + '/master_worker.py', directory + '/request.json'])
        launched = ssh(config['host'], command)
        if launched.returncode:
            raise RuntimeError(f'{source}: launch uncertain; rerun same --resume after reconnecting; remote log retained')
    elif check.returncode:
        raise RuntimeError(f'{source}: SSH unavailable before launch; resume same run')
    deadline = time.monotonic() + config['timeout_seconds']
    failures = 0
    while time.monotonic() < deadline:
        result = ssh(config['host'], f'cat {shlex.quote(directory + "/run.log")}')
        if result.returncode:
            failures += 1
            print(f'{source}: SSH interrupted ({failures}); detached job retained', flush=True)
        else:
            (ctx.out / f'{source}.remote.log').write_text(result.stdout, encoding='utf-8')
            code = terminal_exit(result.stdout)
            if code is not None:
                if code:
                    raise RuntimeError(f'{source}: remote EXIT {code}; see {source}.remote.log')
                return directory
        time.sleep(min(config.get('poll_seconds', 10), 30))
    raise TimeoutError(f'{source}: polling timeout; job retained. Resume run {ctx.run_id}')


def collect_remote(ctx, source, directory):
    config = ctx.settings['source'][source]
    refuse_deprecated(config['host'])
    destination = ctx.out / 'raw' / source / 'result.jsonl'
    filenames = ['result.jsonl', 'etd_status.json'] if source == 'mentors' else ['result.jsonl']
    for filename in filenames:
        subprocess.run(['scp', '-q', '-o', 'BatchMode=yes',
                        f'{config["host"]}:{directory}/{filename}', str(destination.parent / filename)], check=True, timeout=120)
    return destination
