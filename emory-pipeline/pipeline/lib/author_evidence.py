"""Plan offline and build resumable PubMed/Crossref author receipts via runtime.HTTP."""
from __future__ import annotations

import json
import math
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote, urlencode

from lib import namesakes
from lib.master_io import BASE, writable


def plan(ctx, scope='surname', limit=None):
    if scope not in ('namesakes', 'surname', 'all'):
        raise ValueError('scope must be namesakes, surname, or all')
    if limit is not None and limit < 0:
        raise ValueError('limit must be nonnegative')
    # Scope construction needs roster/seed/alias data, not a scan of HTTP caches.
    namesakes.setup(ctx, namesakes.OfflineEvidence())
    selected = set(ctx.identity.people) if scope == 'all' else set(ctx.namesakes.twins)
    if scope == 'surname':
        buckets = defaultdict(set)
        for rid, person in ctx.identity.people.items():
            for name in namesakes.displays(person):
                parts = namesakes.tokens(name)
                if len(parts) >= 2:
                    buckets[parts[-1]].add(rid)
        for ids in buckets.values():
            if len(ids) > 1:
                selected.update(ids)
    pmids, dois = set(), set()
    for row in ctx.baseline['publications']:
        if str(row['record_id']) not in selected:
            continue
        pmid, doi = namesakes.publication_identifiers(row)
        if pmid:
            pmids.add(pmid)
        elif doi:
            dois.add(doi)
    identifiers = [('pmid', value) for value in sorted(pmids)] + [('doi', value) for value in sorted(dois)]
    if limit is not None:
        identifiers = identifiers[:limit]
    pmids = [value for kind, value in identifiers if kind == 'pmid']
    dois = [value for kind, value in identifiers if kind == 'doi']
    return {'scope': scope, 'people': len(selected), 'pmids': pmids, 'dois': dois,
            'PMIDs': len(pmids), 'DOIs': len(dois),
            'estimated_requests': math.ceil(len(pmids) / 200) + len(dois)}


def crossref_authors(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get('message'), dict):
        raise ValueError('Crossref response requires a message object')
    authors = payload['message'].get('author', [])
    if not isinstance(authors, list):
        raise ValueError('Crossref author must be a list')
    result = []
    for author in authors:
        if not isinstance(author, dict):
            raise ValueError('Crossref author must be an object')
        given, family = author.get('given', ''), author.get('family', '')
        affiliations = author.get('affiliation', [])
        identifier = author.get('ORCID', '')
        if not isinstance(given, str) or not isinstance(family, str) or not isinstance(identifier, str):
            raise ValueError('Crossref given/family/ORCID must be strings')
        if not isinstance(affiliations, list) or not all(
                isinstance(aff, dict) and isinstance(aff.get('name'), str) for aff in affiliations):
            raise ValueError('Crossref affiliation requires name strings')
        result.append({'f': given, 'l': family, 'a': [aff['name'] for aff in affiliations],
                       'o': [identifier] if identifier else []})
    return result


def build(ctx, selection, http=None):
    """Inject HTTP for offline tests. Output contains successes only; failures are explicit."""
    root = writable(BASE / 'out/author_evidence')
    root.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target = root / f'authors-{timestamp}.jsonl'
    if http is None:
        from runtime import HTTP
        settings = {**ctx.settings, 'paths': dict(ctx.settings['paths'])}
        for key in ('cache', 'cache_sources'):
            value = settings['paths'].get(key, [] if key == 'cache_sources' else 'cache')
            values = value if isinstance(value, list) else [value]
            resolved = [str(Path(item) if Path(item).is_absolute() else BASE / item) for item in values]
            settings['paths'][key] = resolved if isinstance(value, list) else resolved[0]
        client_ctx = SimpleNamespace(settings=settings, offline=False, check_write=writable,
                                     log=lambda message: print(message, file=sys.stderr, flush=True))
        http = HTTP(client_ctx)
    before = dict(http.counts)
    failures = []
    written = 0
    pmids = selection['pmids']
    with target.open('x', encoding='utf-8') as handle:
        def save(row):
            nonlocal written
            handle.write(json.dumps(row, ensure_ascii=False) + '\n')
            handle.flush()
            written += 1
        for start in range(0, len(pmids), 200):
            batch = pmids[start:start + 200]
            url = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?' + urlencode(
                {'db': 'pubmed', 'retmode': 'xml', 'id': ','.join(batch)})
            receipt = http.receipt(url)
            if not receipt.get('ok'):
                failures.append(f'PubMed batch {batch}: {receipt.get("error", receipt.get("status", "failed"))}')
                continue
            try:
                articles = namesakes.xml_articles(receipt['body'])
                for pmid in batch:
                    if pmid in articles:
                        row = {'pmid': pmid, 'au': articles[pmid]}
                        if articles[pmid].incomplete:
                            row['incomplete'] = True
                        save(row)
                    else:
                        failures.append(f'PubMed {pmid}: absent from response')
            except (ValueError, KeyError, ET.ParseError) as exc:
                failures.append(f'PubMed batch {batch}: {exc}')
        for doi in selection['dois']:
            url = 'https://api.crossref.org/works/' + quote(doi, safe='') + '?' + urlencode(
                {'mailto': ctx.settings['http']['mailto']})
            receipt = http.receipt(url)
            if not receipt.get('ok'):
                failures.append(f'Crossref {doi}: {receipt.get("error", receipt.get("status", "failed"))}')
                continue
            try:
                save({'doi': doi, 'au': crossref_authors(json.loads(receipt['body']))})
            except (ValueError, KeyError) as exc:
                failures.append(f'Crossref {doi}: {exc}')
    hits = http.counts.get('hits', 0) - before.get('hits', 0)
    fetched = http.counts.get('misses', 0) - before.get('misses', 0)
    counts = {key: selection[key] for key in ('scope', 'people', 'PMIDs', 'DOIs', 'estimated_requests')}
    counts.update(cache_hits=hits, fetched=fetched, failures=len(failures), rows=written, output=str(target))
    (root / 'BUILD.md').write_text('# Author evidence build\n\n' + json.dumps(counts, indent=2)
                                  + '\n\nFailures:\n' + '\n'.join(f'- {failure}' for failure in failures)
                                  + '\n', encoding='utf-8')
    return counts
