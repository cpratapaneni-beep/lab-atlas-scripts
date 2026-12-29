"""New, review-only public ETD collector. Metadata schema must be checked before use."""
from __future__ import annotations

import re

import hashlib
import io
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path

from lib.identity import SUFFIXES, emails
from lib.master_io import writable


ITEM_SEP = '␞'
AFFILIATION = re.compile(r'(?i)universit|emory|institute|college|hospital|center|centre|school|georgia tech|cdc|children')


def is_degree(part):
    """True for a comma-separated part made only of degrees/titles: 'PhD', 'M.D.', 'MD PhD'."""
    words = part.replace('.', '').casefold().split()
    return bool(words) and all(word in SUFFIXES for word in words)


def advisor_name(value):
    """'Rilling, James, Emory University' / 'Jane Doe, Emory University' / 'Dr. Evan A. Saltzman' -> 'First Last'."""
    # Degree parts ('PhD', 'M.D.') are dropped first so they cannot pass for a first name below.
    parts = [p.strip() for p in value.split(',') if p.strip() and not is_degree(p)]
    while len(parts) > 1 and AFFILIATION.search(parts[-1]):
        parts.pop()
    if len(parts) == 2 and ' ' not in parts[0].strip():
        parts = [parts[1], parts[0]]  # "Last, First" (also "Widicus Weaver, Susanna" below)
    elif len(parts) == 2:
        parts = [parts[1], parts[0]] if len(parts[1].split()) <= 2 and not AFFILIATION.search(parts[1]) else parts[:1]
    name = ' '.join(parts)
    return re.sub(r'^(?:dr|prof)\.?\s+', '', name, flags=re.I).strip()


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta = defaultdict(list)
        self.links = []
        self.label = None
        self.active = None
        self.parts = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        content = values.get('content') or values.get('value')  # Emory ETD (Hyrax) uses value=
        if tag == 'meta' and content:
            self.meta[(values.get('name') or values.get('property') or '').casefold()].append(content)
        if tag == 'a' and values.get('href'):
            self.links.append((values['href'], values.get('rel', '')))
        if tag == 'li' and self.active:
            self.parts.append(ITEM_SEP)  # one value per list item (several chairs per field)
        if tag in ('dt', 'dd', 'th', 'td'):
            self.active = {'th': 'dt', 'td': 'dd'}.get(tag, tag)
            self.tag = tag
            self.parts = []

    def handle_data(self, data):
        if self.active:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if self.active and tag == getattr(self, 'tag', self.active):
            items = [' '.join(item.split()) for item in ''.join(self.parts).split(ITEM_SEP)]
            items = [item for item in items if item]
            if self.active == 'dt':
                self.label = ' '.join(items).casefold().rstrip(':')
            elif self.label:
                self.meta[self.label].extend(items)
            self.active = None


class ETDBlocked(Exception):
    """The public ETD site requires human verification; collection must stop."""


def is_etd_row(row):
    """Recognize collector provenance, never infer ETD origin from program/title."""
    if row.get('source_file') == 'Emory public ETD':
        return True
    return any(urllib.parse.urlsplit(row.get(field) or '').hostname == 'etd.library.emory.edu'
               for field in ('url', 'source_file'))

def store(path, data):
    """Write a cache entry under a temporary name, then rename it into place.

    Entries are trusted on every later run, so an interrupted write must never
    leave a truncated one behind (it would fail, or pass the %PDF- check, forever).
    """
    partial = path.with_name(path.name + '.part')
    if isinstance(data, bytes):
        partial.write_bytes(data)
    else:
        partial.write_text(data, encoding='utf-8')
    os.replace(partial, path)


def retry_after_seconds(value):
    """Retry-After in seconds, or 0 when absent or given as an HTTP date."""
    try:
        return max(0, int(str(value).strip()))
    except ValueError:
        return 0


class PublicCache:
    # Rate limiting (429), server errors (5xx) and dropped connections/timeouts are
    # retried with exponential backoff from the polite interval; other errors
    # (404, 403, ...) are final.
    ATTEMPTS = 3
    RETRY_STATUSES = frozenset({429, 500, 502, 503, 504})
    MAX_BACKOFF_SECONDS = 120

    def __init__(self, directory, user_agent, interval=1.0, offline=False):
        self.directory = writable(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        if interval < 1:
            raise ValueError('Public ETD pages require >=1 second between requests')
        self.user_agent, self.interval, self.offline = user_agent, interval, offline
        self.last = 0

    def download(self, url):
        """GET url at most once per interval, retrying 429/5xx and transient network errors; returns (final_url, body bytes)."""
        attempt = 1
        while True:
            time.sleep(max(0, self.last + self.interval - time.monotonic()))
            self.last = time.monotonic()
            request = urllib.request.Request(url, headers={'User-Agent': self.user_agent})
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    return response.url, response.read()
            except urllib.error.HTTPError as error:
                if error.code not in self.RETRY_STATUSES or attempt == self.ATTEMPTS:
                    raise
                backoff = max(self.interval * 2 ** attempt, retry_after_seconds((error.headers or {}).get('Retry-After')))
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                # Live 300-person run: 5 of ~600 SOM lookups hit a transient URLError and succeeded on retry.
                if attempt == self.ATTEMPTS:
                    raise
                backoff = self.interval * 2 ** attempt
            time.sleep(min(backoff, self.MAX_BACKOFF_SECONDS))
            attempt += 1

    def get(self, url):
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != 'https' or parsed.username or parsed.password or parsed.query.lower().find('api_key') >= 0:
            raise ValueError('Public HTTPS URLs only, without credentials')
        cache = self.directory / (hashlib.sha256(url.encode()).hexdigest() + '.json')
        if cache.is_file():
            receipt = json.loads(cache.read_text(encoding='utf-8'))
            if receipt['url'] != url or receipt['status'] != 200:
                raise ValueError(f'Invalid cached ETD receipt: {cache.name}')
            return receipt['body']
        if self.offline:
            raise FileNotFoundError(f'Offline ETD cache miss: {url}')
        try:
            final_url, payload = self.download(url)
        except urllib.error.HTTPError as exc:
            if exc.code == 405 and exc.fp is not None:
                payload = exc.fp.read()
                if b'Human Verification' in payload:
                    raise ETDBlocked(url) from exc
                # Preserve the body for callers of non-challenge HTTP failures.
                exc.fp = io.BytesIO(payload)
                exc.file = exc.fp
            raise
        if urllib.parse.urlsplit(final_url).netloc != parsed.netloc:
            raise ValueError('Cross-host ETD redirect requires human review')
        body = payload.decode('utf-8')
        store(cache, json.dumps({'url': url, 'status': 200, 'body': body}))
        return body

    def pdf(self, url):
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != 'https' or parsed.username or parsed.password or 'api_key' in parsed.query.casefold():
            raise ValueError('Public HTTPS PDF URLs only, without credentials')
        cache = self.directory / (hashlib.sha256(url.encode()).hexdigest() + '.pdf')
        if cache.is_file():
            if not cache.read_bytes().startswith(b'%PDF-'):
                raise ValueError('Cached symposium source is not a PDF')
            return cache
        if self.offline:
            raise FileNotFoundError(f'Offline symposium PDF cache miss: {url}')
        _, payload = self.download(url)
        if not payload.startswith(b'%PDF-'):
            raise ValueError('Symposium URL returned non-PDF content')
        store(cache, payload)
        return cache


def parse_item(body, url):
    parsed = Metadata()
    parsed.feed(body)
    metadata = parsed.meta
    levels = metadata['dc.type'] + metadata['dc.type.degree'] + metadata['degree level'] + metadata['degree'] + metadata['collection']
    if not any('honors' in value.casefold() or 'undergraduate' in value.casefold() for value in levels):
        return []
    advisors = (metadata['dc.contributor.advisor'] + metadata['thesis advisor'] + metadata['committee chair'] + metadata['advisor']
                + metadata['committee chair / thesis advisor'])
    # Hyrax: "Last, First, Affiliation" or "First Last, Affiliation"; one list item per chair.
    advisors = [name for name in (advisor_name(value) for value in advisors) if name]
    title = (metadata['citation_title'] or metadata['dc.title'])
    if not title:
        raise ValueError(f'Honors ETD lacks a title: {url}')
    if not advisors:  # some theses list no chair; keep a review row instead of failing the crawl
        return [{'name': '', 'email': '', 'title': title[0], 'program': 'Honors', 'year': '', 'term': '', 'url': url,
                 'source_file': 'Emory public ETD', 'review_required': True, 'reason': 'honors thesis lists no advisor; review'}]
    output = []
    for advisor in dict.fromkeys(advisors):
        output.append({'name': advisor, 'email': ';'.join(sorted(emails(advisor))),
            'title': title[0], 'program': 'Honors', 'year': ((re.findall(r'(?:19|20)\d\d', ' '.join(metadata['dc.date.issued'] + metadata['citation_publication_date'] + metadata['citation_date'])) or [''])[0]),
            'term': '', 'url': url, 'source_file': 'Emory public ETD', 'review_required': True,
            'reason': 'new collector, results need human review before use'})
    return output


def collect(config, cache, offline=False):
    seeds = config.get('etd_seed_urls', [])
    if not seeds:
        raise ValueError('Configure public ETD honors listing/item URLs in source.mentors.etd_seed_urls; schema not live-verified')
    client = PublicCache(cache, config['user_agent'], config['request_interval'], offline)
    allowed_host = config['etd_host']
    robot_url = f'https://{allowed_host}/robots.txt'
    robots = urllib.robotparser.RobotFileParser(robot_url)
    robots.parse(client.get(robot_url).splitlines())
    queue = list(seeds)
    seen = set()
    rows = []
    limit = config['etd_max_pages']
    while queue:
        url = queue.pop(0)
        if url in seen:
            continue
        if len(seen) >= limit:
            raise ValueError(f'ETD crawl limit {limit} reached with pending pages; coverage incomplete')
        if urllib.parse.urlsplit(url).netloc != allowed_host or not robots.can_fetch(config['user_agent'], url):
            raise ValueError(f'ETD URL off-host or disallowed by robots: {url}')
        body = client.get(url)
        seen.add(url)
        if '/concern/etds/' in urllib.parse.urlsplit(url).path:
            rows.extend(parse_item(body, url))
        else:
            parsed = Metadata()
            parsed.feed(body)
            for href, relation in parsed.links:
                linked = urllib.parse.urljoin(url, href).split('#')[0]
                if urllib.parse.urlsplit(linked).netloc == allowed_host and ('/concern/etds/' in linked or 'next' in relation.split()):
                    if linked not in seen and linked not in queue:
                        queue.append(linked)
    return rows
