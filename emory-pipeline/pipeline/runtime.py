"""Settings, secret-safe HTTP receipts, and isolated legacy working directories."""
from __future__ import annotations

import copy
import hashlib
import http.client
import io
import json
import os
import re
import shutil
import threading
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parent


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def file_hash(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def write(path, value):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')), encoding='utf-8')
    temporary.replace(target)


def with_contact(value):
    """Replace {contact} in settings with this runner's own address (inputs/contact.txt or ATLAS_CONTACT)."""
    saved = BASE / 'inputs/contact.txt'
    contact = os.environ.get('ATLAS_CONTACT') or (saved.read_text(encoding='utf-8-sig').strip() if saved.is_file() else '')
    if isinstance(value, dict):
        return {key: with_contact(item) for key, item in value.items()}
    return value.replace('{contact}', contact or 'not-provided') if isinstance(value, str) else value


def load_settings(path, example=False):
    path = Path(path).resolve()
    # utf-8-sig: Windows PowerShell/Notepad may save settings with a byte-order mark.
    settings = tomllib.loads(path.read_text(encoding='utf-8-sig'))
    settings = with_contact(settings)
    for field in ('ncbi_key_file', 'openalex_key_file'):
        settings['http'][field] = str((path.parent / Path(settings['http'][field]).expanduser()).resolve())
    for key, value in settings['paths'].items():
        values = value if isinstance(value, list) else [value]
        paths = [str((path.parent / Path(v).expanduser()).resolve()) for v in values]
        settings['paths'][key] = paths if isinstance(value, list) else paths[0]
    if not 0 <= settings['matching']['fuzzy_similarity'] <= 1:
        raise ValueError('matching.fuzzy_similarity must be between 0 and 1')
    if settings['matching']['year_window'] < 0:
        raise ValueError('matching.year_window cannot be negative')
    for field in ('ncbi_rate', 'ncbi_key_rate', 'crossref_rate', 'openalex_rate', 'other_rate', 'timeout', 'retries', 'heartbeat'):
        if settings['http'][field] <= 0:
            raise ValueError(f'http.{field} must be positive')
    if example:
        root = (path.parent / settings['example']['directory']).resolve()
        settings['paths'].update({
            'page': str(root / 'page.json'), 'audit': str(root / 'audit.csv'),
            'metadata': str(root / 'metadata.json'), 'unindexed': str(root / 'unindexed.json'),
            'checkpoint': str(root / 'checkpoint.json'), 'reference': str(root / 'reference.json'),
            'review116': str(root / 'review116'), 'review117': str(root / 'review117'),
            'cache': str(BASE / 'example_cache'), 'cache_sources': [str(root / 'cache')],
            'output': str(BASE / 'example_out')})
    return settings


class HTTP:
    def __init__(self, ctx):
        self.ctx = ctx
        self.cache = ctx.check_write(ctx.settings['paths']['cache'])
        self.cache.mkdir(parents=True, exist_ok=True)
        self.sources = [self.cache, *map(Path, ctx.settings['paths']['cache_sources'])]
        self.ncbi_key = self.secret('ncbi_key_file')
        self.openalex_key = self.secret('openalex_key_file')
        self.counts = Counter()
        self.misses = Counter()
        self.lock = threading.Lock()
        self.next_at = {}

    def secret(self, setting):
        if self.ctx.offline:
            return ''
        return self.secret_on_disk(setting)

    def secret_on_disk(self, setting):
        """Read a key file even offline, so output scans can look for keys an earlier run leaked."""
        path = Path(self.ctx.settings['http'][setting]).expanduser()
        return path.read_text(encoding='utf-8').strip() if path.is_file() else ''

    def receipt(self, url, headers=None, timeout=None):
        # Credentials are appended only to the actual request, never the cache key or receipt.
        if 'api_key=' in url or 'api-key=' in url:
            raise ValueError('Credentials must be supplied through a private key file')
        options = self.ctx.settings['http']
        if 'mailto=' in url:
            url = re.sub(r'(?<=mailto=)[^&]*', lambda match: match.group() if urllib.parse.unquote(match.group()) == options['mailto'] else urllib.parse.quote(options['mailto']), url)
        request_headers = {'User-Agent': options['user_agent'], **(headers or {})}
        keys = [hashlib.sha256(url.encode()).hexdigest(),
                hashlib.sha256((url + '\n' + json.dumps(request_headers, sort_keys=True)).encode()).hexdigest()]
        with self.lock:
            self.counts['lookups'] += 1
            count = self.counts['lookups']
        if count % options['heartbeat'] == 0:
            self.ctx.log(f'HEARTBEAT {count} HTTP lookups')
        for directory in self.sources:
            for key in keys:
                target = directory / f'{key}.json'
                if not target.is_file():
                    continue
                payload = read(target)
                # A receipt has 'ok' plus 'body' or 'url'. Error receipts (e.g. a cached
                # 404) have no 'body' and replay as failures, not as a raw 200 payload.
                if isinstance(payload, dict) and 'ok' in payload and ('body' in payload or 'url' in payload):
                    if payload.get('status') == 429 or (payload.get('status') or 0) >= 500:
                        continue
                    with self.lock:
                        self.counts['hits'] += 1
                    return payload
                with self.lock:
                    self.counts['hits'] += 1
                return {'ok': True, 'status': 200, 'url': url, 'body': json.dumps(payload)}
        with self.lock:
            self.counts['misses'] += 1
            self.misses[url] += 1
        if self.ctx.offline:
            return {'ok': False, 'error': 'cache_miss', 'url': url}
        host = urllib.parse.urlsplit(url).hostname or ''
        rate = options['other_rate']
        fetch_url = url
        if host == 'eutils.ncbi.nlm.nih.gov':
            rate = options['ncbi_key_rate'] if self.ncbi_key else options['ncbi_rate']
            if self.ncbi_key:
                fetch_url += ('&' if '?' in url else '?') + 'api_key=' + urllib.parse.quote(self.ncbi_key)
        elif host == 'api.crossref.org':
            rate = options['crossref_rate']
        elif host == 'api.openalex.org':
            rate = options['openalex_rate']
            if self.openalex_key:
                fetch_url += ('&' if '?' in url else '?') + 'api_key=' + urllib.parse.quote(self.openalex_key)
        result = {'ok': False, 'error': 'network_error', 'url': url}
        for attempt in range(options['retries']):
            with self.lock:
                delay = max(0, self.next_at.get(host, 0) - time.monotonic())
                self.next_at[host] = time.monotonic() + delay + 1 / rate
            if delay:
                time.sleep(delay)
            try:
                with urllib.request.urlopen(urllib.request.Request(fetch_url, headers=request_headers), timeout=timeout or options['timeout']) as response:
                    body = response.read().decode('utf-8', 'replace')
                    result = {'ok': True, 'status': response.status, 'url': url, 'body': body}
            except urllib.error.HTTPError as exc:
                result = {'ok': False, 'status': exc.code, 'url': url, 'error': 'http_error'}
            except (ValueError, http.client.InvalidURL):
                # A malformed URL cannot succeed on retry, and the exception text quotes
                # fetch_url, which carries the private key: drop the exception here.
                return {'ok': False, 'error': 'invalid_url', 'url': url}
            except (OSError, urllib.error.URLError, http.client.HTTPException):
                # HTTPException covers truncated bodies (IncompleteRead); its text is never kept.
                result = {'ok': False, 'error': 'network_error', 'url': url}
            status = result.get('status', 0)
            if status and status != 429 and status < 500:
                if any(key and key in result.get('body', '') for key in (self.ncbi_key, self.openalex_key)):
                    raise RuntimeError('Response contains a private credential; refused cache write')
                write(self.cache / f'{keys[1]}.json', result)
                return result
            if attempt + 1 < options['retries']:
                time.sleep(2 ** attempt)
        return result

    def json_get(self, url):
        result = self.receipt(url)
        if not result.get('ok'):
            return None
        try:
            return json.loads(result['body'])
        except (ValueError, KeyError):
            self.ctx.log('unresolved: invalid JSON HTTP response')
            return None

    def open(self, request, timeout=None):
        url = request.full_url if isinstance(request, urllib.request.Request) else request
        headers = dict(request.header_items()) if isinstance(request, urllib.request.Request) else None
        result = self.receipt(url, headers, timeout)
        if not result.get('ok'):
            raise OSError('unresolved HTTP lookup: ' + result.get('error', 'http_error'))
        return io.BytesIO(result['body'].encode('utf-8'))


class Context:
    def __init__(self, settings, offline=False):
        self.settings = settings
        self.offline = offline
        self.out = self.check_write(settings['paths']['output'])
        self.out.mkdir(parents=True, exist_ok=True)
        self.work = self.out / 'work'
        self.v116 = self.work / 'v116_pubfix'
        self.v117 = self.work / 'v117_pubfix'
        self.data = {}
        self.http = HTTP(self)

    def check_write(self, path):
        target = Path(path).resolve()
        if not (target.is_relative_to(BASE) or target.is_relative_to(BASE.parent / 'data')):
            raise ValueError(f'Output must stay inside pipeline/ or sibling data/: {target}')
        return target

    def log(self, message):
        if hasattr(self, 'http'):
            for secret in (self.http.ncbi_key, self.http.openalex_key):
                if secret:
                    message = message.replace(secret, '[REDACTED]')
        print(message, flush=True)
        with (self.out / 'run.log').open('a', encoding='utf-8') as handle:
            handle.write(message + '\n')

    def setup(self):
        paths = self.settings['paths']
        for directory in (self.v116 / 'in', self.v116 / 'out', self.v116 / 'out_final', self.v116 / 'review', self.v117 / 'out', self.v117 / 'review'):
            directory.mkdir(parents=True, exist_ok=True)
        for setting, target in [('page', self.v116 / 'in/page_pubs_v115.json'),
                                ('metadata', self.v116 / 'out_final/pubmeta.json'),
                                ('unindexed', self.v116 / 'out_final/pubs_v116.json')]:
            if setting in ('metadata', 'unindexed') and target.exists() and (self.out / '05_classify_abstracts.done').is_file():
                continue
            shutil.copyfile(paths[setting], target)
        # The large audit is read in place by build_pubfix, never copied into an output.
        manifest = self.work / 'input_review_manifest.json'
        previous = read(manifest) if manifest.is_file() else []
        copied = []
        for setting, target in [('review116', self.v116 / 'review'), ('review117', self.v117 / 'review')]:
            source = Path(paths[setting])
            for file in source.iterdir():
                if file.name.startswith('~$'):
                    continue
                if file.suffix == '.csv' or file.name.endswith('.csv.input.sha256') or (file.suffix == '.xlsx' and 'link_review' in file.name):
                    shutil.copyfile(file, target / file.name)
                    copied.append(str(target / file.name))
        for old in set(previous) - set(copied):
            self.check_write(old).unlink(missing_ok=True)
        write(manifest, copied)

    def save_data(self):
        write(self.v116 / 'out/pubs_v116.json', self.data)
        write(self.v117 / 'out/pubs_v117.json', self.data)
