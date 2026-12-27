"""Data-only integrations of the documented collector recipes.

Original trees are read-only. Legacy CLI jobs run in isolated copies under the
current pipeline run. No description finalizer, GDBBS HTML build, or Atlas build
is invoked. Name-only collector outputs are deliberately not identity joins.
"""
from __future__ import annotations

import http.client
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
from collections import Counter
import urllib.parse
from pathlib import Path

from lib import emory_cs_math, nih_reporter, oxford, pubmed
from lib import gdbbs
from lib.atlas_page import people, read_page
from lib.etd import ETDBlocked, PublicCache, collect as collect_etd
from lib.identity import emails
from lib.item_review import application_id
from lib.master_diff import baseline_sources
from lib.master_io import BASE, digest, read_rows, writable, write_json, write_rows
from lib.nih_auto_approve import approve as approve_nih_profiles


def paired(baseline_rows, roster):
    """Pair baseline rows with roster people, failing on any length or record_id mismatch."""
    for old, person in zip(baseline_rows, roster, strict=True):
        if str(old['record_id']) != str(person['record_id']):
            raise ValueError(f'Baseline/roster misaligned: {old["record_id"]} != {person["record_id"]}')
        yield old, person


def load_module(path, name):
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(f'Missing collector module: {path}')
    sys.path.insert(0, str(path.parent))
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ValueError(f'Cannot load collector module: {path}')
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def stage_once(target, copy):
    """Create target by copy(partial) and a rename, once per run directory.

    A resumed run reuses target, so it must only ever exist complete: an
    interrupted copy is left under the '.partial' name and redone next time.
    """
    target = writable(target)
    if target.exists():
        return target
    partial = writable(target.with_name(target.name + '.partial'))
    if partial.is_dir():
        shutil.rmtree(partial)
    elif partial.exists():
        partial.unlink()
    partial.parent.mkdir(parents=True, exist_ok=True)
    copy(partial)
    partial.rename(target)
    return target


def staged_tree(source, destination):
    root = Path(source).expanduser()
    if not root.is_dir():
        raise FileNotFoundError(f'Required collector tree not installed: {root}')
    ignore = shutil.ignore_patterns('.git', '.venv*', '__pycache__', '*.log', 'node_modules', '.env*', '*.pem', '*.key', '*api_key*')
    return stage_once(destination, lambda partial: shutil.copytree(root, partial, ignore=ignore))


def execute(argv, cwd, config, env=None):
    # argv is always a list, never shell code; secret values never belong in it.
    subprocess.run(list(map(str, argv)), cwd=writable(cwd), check=True,
                   env=env or dict(os.environ, PYTHONDONTWRITEBYTECODE='1'), timeout=config['timeout_seconds'])


def job_inputs(request):
    path = Path(request['baseline'])
    blocks = json.loads(path.read_text(encoding='utf-8')) if path.suffix == '.json' else read_page(path, request.get('sidecars'))
    roster = people(blocks)
    return blocks, roster, baseline_sources(blocks, roster)


class CachedResponse:
    def __init__(self, body, url):
        self.text, self.url, self.status_code = body, url, 200
        self.headers = {'content-type': 'application/json' if body.lstrip().startswith(('[', '{')) else 'text/html'}

    def json(self):
        return json.loads(self.text)

    def raise_for_status(self):
        return None


class CachedSession:
    """Requests-compatible GET surface for imported description data functions."""
    def __init__(self, client):
        self.client = client

    def get(self, url, **kwargs):
        return CachedResponse(self.client.get(url), url)


# Per-person public lookups that can fail (dead profile URL, timeout, 5xx). One
# failure must not end a 5-12 hour run; the page value is kept for review.
LOOKUP_ERRORS = (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError, ValueError)


SOM_API = 'https://api.app.emory.edu/api/user/'


def directories(request):
    config = request['config']
    directory = writable(request['directory'])
    blocks, roster, baseline = job_inputs(request)
    root = Path(config['collector_root']).expanduser()
    desc = load_module(root / 'src/rescrape_atlas_descriptions.py', 'rescrape_atlas_descriptions')
    client = PublicCache(directory / 'cache', config['user_agent'], config['request_interval'])
    session = CachedSession(client)
    rows = []
    for old, person in paired(baseline['directories'], roster):
        row = dict(old, reason='public profile refresh; failed lookups retain baseline and require review')
        address_set = emails(person.get('email'))
        for address in sorted(address_set):
            if not address.endswith('@emory.edu'):
                continue
            netid = address.split('@')[0].upper()
            url = SOM_API + netid
            try:
                records = json.loads(client.get(url))
                if not isinstance(records, list):
                    raise ValueError('SOM directory response is not a record list')
            except LOOKUP_ERRORS as exc:
                row['reason'] = f'SOM directory lookup failed ({type(exc).__name__}); baseline retained, review'
                # Diffed on purpose: an outage must show as changes (and trip the mass-change gate), not as a clean PASS.
                row['lookup_error'] = f'SOM directory: {type(exc).__name__}'
                row['directory_state'] = 'unresolved current-staff lookup; not evidence of departure'
                continue
            # The API is queried by NetID; its userName echoes that NetID, an immutable ID. Its eMail is
            # often the vanity address (first.last@), so email alone misses about half of real matches.
            matches = [record for record in records if address_set & emails(record.get('eMail'))
                       or str(record.get('userName') or '').casefold() == netid.casefold()]
            if not matches:
                # Names generate review candidates only; they never authorize updates.
                candidates = [record for record in records if desc.identity_ok(
                    [record.get('firstName', ''), record.get('lastName', '')], person['n'])]
                if candidates:
                    row.setdefault('identity_review_candidates', []).append({
                        'url': url, 'candidates': candidates, 'reason': 'name-only evidence; review'})
            if len(matches) != 1:
                row['directory_state'] = 'unresolved current-staff lookup; not evidence of departure'
                continue
            record = matches[0]
            row['directory_state'] = 'current' if record.get('isCurrentStaff') else 'not_current_staff_review'
            row['title'] = record.get('position') or row['title']  # null/blank position keeps the page title
            # HR department codes ('SOM: Psych: General Dept') are not the page's department names and
            # have no reliable mapping, so the page value stays; the code is kept for reviewers.
            row['som_department'] = record.get('primaryDepartmentDescription') or record.get('department') or ''
            row['emeritus'] = bool(re.search(r'\bemerit(?:us|a)\b', row['title'], re.I))
            row['email_equivalence'] = [{'url': url, 'verified_page': True, 'emails': sorted(address_set | emails(record.get('eMail')))}]
            row['reason'] = 'SOM public directory identity response; current-staff/title review'
            break
        if row['url'] and row.get('directory_state') != 'unresolved current-staff lookup; not evidence of departure':
            try:
                description, final_url, found_emails = desc.fetch_candidate_description(session, row['url'], person['n'])
            except LOOKUP_ERRORS as exc:
                row['reason'] = f'public profile fetch failed ({type(exc).__name__}); baseline retained, review'
                row['lookup_error'] = f'profile page: {type(exc).__name__}'
                rows.append(row)
                continue
            if description:
                row.update(bio=description, url=final_url)
            if found_emails:
                row['email_equivalence'] = [*row.get('email_equivalence', []), {'url': final_url, 'verified_page': True, 'emails': sorted(address_set | emails(found_emails))}]
        rows.append(row)
    # Data-only GDBBS feed integration. IDs join the two feeds; faculty email
    # joins Atlas. Never use build.py's name candidates to attach students.
    if config.get('oxford_directory'):
        found = oxford.scrape(directory / 'oxford_cache', config['user_agent'], config['request_interval'])
        rows, held = oxford.atlas_rows(found, rows)
        write_json(directory / 'oxford_not_proposed.json', held)
        print(f'directories: Oxford {len(found)} listed, {len(held)} faculty held without research evidence or email',
              flush=True)
    if config.get('emory_cs_math_directory'):
        found = emory_cs_math.scrape(directory / 'cs_math_cache', config['request_interval'])
        rows, held = emory_cs_math.atlas_rows(found, rows, roster)
        write_json(directory / 'cs_math_not_proposed.json', held)
        print(f'directories: Emory CS/Math {len(found)} listed, {len(held)} held for review', flush=True)
    if not config.get('gdbbs', True):
        return rows
    faculty = json.loads(client.get(config['gdbbs_faculty_url']))
    students = json.loads(client.get(config['gdbbs_students_url']))
    faculty_ids = {str(person['id']).casefold() for person in faculty}
    if len(faculty_ids) != len(faculty):
        raise ValueError('Duplicate GDBBS faculty IDs')
    advisors = {}
    outside = 0
    for student in students:
        for advisor in student.get('advisor', []):
            identity = str(advisor['facultyID']).casefold()
            if identity not in faculty_ids:
                # Co-advisors from outside the GDBBS faculty list (live feed: 9 of 441 links)
                # carry only a display name, so they cannot be joined to anyone; not counted.
                outside += 1
                continue
            advisors[identity] = advisors.get(identity, 0) + 1
    if outside:
        print(f'GDBBS: {outside} advisor links name faculty IDs absent from the faculty feed; not counted', flush=True)
    # All of a person's addresses, including merged-away duplicates' aliases: a GDBBS
    # entry under an alias is the same person, not a new one (else a duplicate key).
    roster_emails = {person['record_id']: emails([person.get('email'), person.get('emails')]) for person in roster}
    # address -> every Atlas record holding it; a shared address (lab/admin inbox)
    # names more than one person and so can never pick one of them.
    atlas_emails = {}
    for row in rows:
        # GDBBS lists vanity addresses (first.last@); the SOM API record fetched by this person's
        # NetID proves which vanity address is theirs (live test: 17 of 18 faculty in a 300-person
        # sample were otherwise proposed as new people). Profile-page addresses are not used here.
        verified = emails([item['emails'] for item in row.get('email_equivalence', [])
                           if str(item.get('url', '')).startswith(SOM_API)])
        for address in emails(row['email']) | roster_emails.get(row['record_id'], set()) | verified:
            atlas_emails.setdefault(address, set()).add(row['record_id'])
    by_record = {row['record_id']: row for row in rows}
    for member in faculty:
        addresses = emails([contact['value'] for contact in member.get('contactInfo', []) if contact['method'] == 'Email'])
        hits = set().union(*(atlas_emails.get(address, set()) for address in addresses))
        count = advisors.get(str(member['id']).casefold(), 0)
        if len(hits) == 1:
            # One person can hold several GDBBS faculty IDs; their students add up.
            row = by_record[next(iter(hits))]
            row['gdbbs_advisor_relationships'] = row.get('gdbbs_advisor_relationships', 0) + count
        else:
            rows.append({'source_id': str(member['id']), 'name': member.get('nameFull', ''),
                'email': ';'.join(sorted(addresses)), 'new_person': not hits and bool(addresses),
                'gdbbs_advisor_relationships': count, 'reason': 'GDBBS public faculty feed; new email candidate, human review'})
    if config.get('gdbbs_programs', False):
        write_json(directory / 'gdbbs_review.json', gdbbs.apply(rows, faculty, atlas_emails, blocks['atlasdata'].get('gdbbs'), roster))
    return rows


def grants(request):
    config = request['config']
    directory = writable(request['directory'])
    if config.get('collector') == 'reporter':
        _, roster, baseline = job_inputs(request)
        page = baseline.get('grants', [])
        rows = grant_rows(nih_reporter.collect(request, roster, directory), page)
        return nih_reporter.keep_page_entries(rows, page, application_id)
    root = staged_tree(Path(config['collector_root']).expanduser() / 'src', directory / 'collector')
    _, roster, baseline = job_inputs(request)
    write_rows(directory / 'roster.csv', [{'Faculty ID': person['record_id'], 'Faculty Name': person['n'], 'Email': person['email']} for person in roster])
    cli = [sys.executable, str(root / 'collect_nih_grants.py'), '--db', str(directory / 'production.sqlite')]
    commands = [['init', '--roster', str(directory / 'roster.csv')], ['enqueue', '--all-faculty']]
    run_now = os.environ.get('NIH_RUN_NOW', str(config['nih_run_now']))
    if run_now not in ('0', '1'):
        raise ValueError('NIH_RUN_NOW must be 0 or 1')
    collect = ['collect', '--large-job'] + (['--run-now'] if run_now == '1' else [])
    commands.extend([collect, ['expand-profiles'], collect])
    for command in commands:
        execute(cli + command, directory, config)
    if config.get('auto_approve', True):
        # A fresh database has no decisions, so without this nothing is ever confirmed.
        approve_nih_profiles(directory / 'production.sqlite', root)
    execute(cli + ['export', '--output', str(directory / 'export')], directory, config)
    return grant_rows(read_rows(directory / 'export/confirmed_relationships.csv'), baseline.get('grants', []))


def grant_title(title):
    return ' '.join(re.findall(r'[a-z0-9]+', str(title or '').casefold()))


def grant_rows(confirmed, page_grants):
    """One row per person and NIH project (project_family), keyed like the page's listing.

    NIH issues a new appl_id every budget year (live sample: 3,006 appl_ids for 127 people).
    The page lists one entry per grant title, so a project that the page already lists
    reuses the page's item_id and title spelling; any other project is keyed by its latest title.
    """
    page_keys = {(row['record_id'], grant_title(row['title'])): row for row in page_grants}
    projects = {}
    missing = []
    for row in confirmed:
        application = str(row.get('appl_id') or '').strip()
        if not application.isdigit():
            missing.append({'record_id': row['faculty_id'], 'title': row['title'],
                            'active': str(row['is_active']).casefold() in ('true', '1'),
                            'url': row['url'], 'reason': 'unverified: no application ID',
                            'review_required': True, 'evidence': [row['evidence_ids']]})
            continue
        project = row.get('project_family') or 'appl:' + str(row['appl_id'])
        entry = projects.setdefault((row['faculty_id'], project), {'records': {}, 'reasons': [], 'evidence': []})
        previous = entry['records'].get(application)
        if previous and any(previous.get(field) != row.get(field)
                            for field in ('title', 'is_active', 'url', 'fiscal_year')):
            raise ValueError(f'Conflicting confirmed NIH application metadata: {(row["faculty_id"], application)}')
        entry['records'][application] = row
        if row['reason'] not in entry['reasons']:
            entry['reasons'].append(row['reason'])
        entry['evidence'].append(row['evidence_ids'])
    output = []
    for (faculty_id, project), entry in sorted(projects.items()):
        records = list(entry['records'].values())
        latest = max(records, key=lambda row: (str(row.get('fiscal_year') or ''), int(row['appl_id'])))
        on_page = next((page_keys[(faculty_id, grant_title(row['title']))] for row in sorted(records, key=lambda row: row['appl_id'])
                        if (faculty_id, grant_title(row['title'])) in page_keys), None)
        output.append({'record_id': faculty_id, 'item_id': on_page['item_id'] if on_page else latest['title'],
                       'title': on_page['title'] if on_page else latest['title'],
                       'active': any(str(row['is_active']).casefold() in ('true', '1') for row in records),
                       'url': latest['url'], 'nih_project': project, 'nih_appl_ids': sorted(entry['records'], key=int),
                       'reason': '; '.join(entry['reasons']), 'evidence': entry['evidence']})
    # Two projects can share a latest title; give each its own diff key, like the page does.
    seen = Counter()
    for row in output:
        seen[(row['record_id'], row['item_id'])] += 1
        if seen[(row['record_id'], row['item_id'])] > 1:
            row['item_id'] += f'#{seen[(row["record_id"], row["item_id"])]}'
    return output + missing


def mentors(request):
    config = request['config']
    directory = writable(request['directory'])
    collector = load_module(Path(config['collector_root']).expanduser() / 'build_v90.py', 'atlas_symposium_data')
    collector.DATA = directory
    rows = []
    client = PublicCache(directory / 'pdf_cache', config['user_agent'], config['request_interval'])
    for item in config['symposium_pdfs']:
        path = Path(item['path']).expanduser()
        if not path.is_file():
            if item.get('optional'):
                print(f'mentors: optional {path.name} not supplied; skipped', flush=True)
                continue
            if not item.get('url'):
                raise FileNotFoundError(f'Local symposium PDF missing and no public URL configured: {path}')
            cached = client.pdf(item['url'])
            path = stage_once(directory / 'pdf_sources' / path.name, lambda partial: shutil.copyfile(cached, partial))
        before = directory / 'pdf_extract_failures.log'
        previous_size = before.stat().st_size if before.exists() else 0
        extracted = collector.extract_pdf(path)
        if before.exists() and before.stat().st_size > previous_size:
            raise ValueError(f'PDF extraction failed: {path}; see pdf_extract_failures.log')
        for row in extracted:
            rows.append({'name': row['mentor_name_norm'], 'email': ';'.join(sorted(emails(row['mentor_raw']))), 'title': row['title'], 'program': row['program'],
                         'year': row['year'], 'term': row['term'], 'source_file': path.name, 'url': item.get('url', ''),
                         'source_page': row['source_page'], 'reason': 'v90 symposium mentor label; name-only identity candidate'})
    # The page's history also came from saved Issuu editions (2007-2020), the Summer 2026 program page and
    # news stories in the collector's sources/ folder. Same v90 extractors; its CSV writer is not called.
    if config.get('symposium_saved_sources', True):
        saved = list(collector.extract_issuu())
        for page in sorted(collector.SOURCES.glob('sure_2026_symposium.html')):
            saved += collector.extract_html(page)
        for page in sorted(collector.SOURCES.glob('news_*.html')):
            saved += collector.extract_news(page)
        seen = {(r['year'], r['program'], collector.norm(r['name']), r['title'].casefold()[:60]) for r in rows}
        for row in saved:
            key = (row['year'], row['program'], collector.norm(row['mentor_name_norm']), row['title'].casefold()[:60])
            if key in seen:
                continue
            seen.add(key)
            rows.append({'name': row['mentor_name_norm'], 'email': ';'.join(sorted(emails(row['mentor_raw']))), 'title': row['title'],
                         'program': row['program'], 'year': row['year'], 'term': row['term'], 'source_file': row['source_file'],
                         'url': '', 'source_page': row['source_page'], 'reason': f"v90 saved {row['source_type']} source; name-only identity candidate"})
    # Shared, cache-first ETD receipts survive new run IDs (public pages only).
    shared = config.get('etd_cache')
    etd_skipped = not config.get('etd', True)
    if not etd_skipped:
        try:
            rows.extend(collect_etd(config, (BASE / shared) if shared else directory / 'etd_cache'))
        except ETDBlocked:
            etd_skipped = True
            print('ETD blocked; theses not refreshed (ETD skipped).', flush=True)
    write_json(directory / 'etd_status.json', {'etd_skipped': etd_skipped})
    return rows


def links(request):
    config = request['config']
    directory = writable(request['directory'])
    root = staged_tree(config['collector_root'], directory / 'collector')
    blocks, roster, baseline = job_inputs(request)
    export = []
    for person, old in ((person, old) for old, person in paired(baseline['directories'], roster)):
        addresses = sorted(emails(person['email']))
        netids = [address.split('@')[0].upper() for address in addresses if address.endswith('@emory.edu') and '.' not in address.split('@')[0]]
        export.append({'idx': person['record_id'], 'name': person['n'], 'netid': netids[0] if len(netids) == 1 else '',
            'email': person['email'], 'degrees': person.get('g', ''), 'depts': ' | '.join(old['department']),
            'insts': ' | '.join(blocks['atlasdata']['insts'][number]['k'] for number in person.get('i', [])),
            'status': person.get('status', ''), 'u': old['url'], 'bio_urls': ' '.join(re.findall(r'https?://[^\s<>"\']+', old['bio']))})
    write_rows(root / 'roster.csv', export)
    # The seed folder holds data; the scripts come from the repository unless the seed brings its own.
    for script in ('scrape_v97.py', 'scrape_nonsom.py'):
        if not (root / script).is_file():
            shutil.copyfile(BASE / '_kili_src/lab-atlas-v96/run' / script, root / script)
    for needed in ('sitemap_urls.txt', 'identity_review.csv'):
        if not (root / needed).is_file():
            raise FileNotFoundError(f'Link collector requires {needed} in {config["collector_root"]}')
    for script, mode in [('scrape_v97.py', 'fetch'), ('scrape_v97.py', 'parse')]:
        execute([sys.executable, str(root / script), *([mode] if mode else [])], root, config)
    link_rows = read_rows(root / 'results/links.csv')
    by_id = {row['idx']: row for row in export}
    targets = []
    for row in link_rows:
        if row['faculty_rule'].startswith('F3'):
            person = by_id[row['idx']]
            targets.append({key: person[key] for key in ('idx', 'name', 'email', 'insts', 'depts', 'u')})
    write_rows(root / 'nonsom_targets.csv', targets, ['idx', 'name', 'email', 'dom', 'insts', 'depts', 'u'])
    execute([sys.executable, str(root / 'scrape_nonsom.py')], root, config)
    nonsom = {row['idx']: row for row in read_rows(root / 'results/faculty_nonsom.csv')}
    output = []
    for row in link_rows:
        if row['idx'] in nonsom:
            row.update({key: value for key, value in nonsom[row['idx']].items() if key.startswith('faculty_')})
        rules = [row.get(kind + '_rule') for kind in ('faculty', 'physician', 'lab')]
        output.append({'record_id': row['idx'], 'faculty_url': row['faculty_url'], 'physician_url': row['physician_url'],
                       'lab_url': row['lab_url'], 'reason': '; '.join(rule for rule in rules if rule) or 'link scrape unresolved',
                       'evidence': {key: value for key, value in row.items() if key.endswith(('_src', '_status', '_rule'))}})
    return output


def publications(request):
    config = request['config']
    directory = writable(request['directory'])
    if config.get('collector') == 'pubmed':
        _, roster, baseline = job_inputs(request)
        return pubmed.collect(request, roster, baseline['publications'], directory)
    # These audited workflows contain name-keyed intermediate ledgers. A fresh
    # explicit ID/email-aware export is required; no name-to-person backfill.
    commands = config.get('audit_commands', [])
    if not commands:
        raise ValueError('publication audit_commands not configured: project1 mirror contains README only. Supply reviewed raw-sweep/audit/export argv lists; no historical export substituted')
    root = staged_tree(config['collector_root'], directory / 'collector')
    required = Path(config['names']).expanduser()
    if not required.is_file():
        raise FileNotFoundError(f'PubMed names workbook missing: {required}')
    audit = staged_tree(config['audit_root'], directory / 'audit')
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
    secret_path = Path(request['http']['ncbi_key_file']).expanduser()
    if secret_path.is_file():
        env['NCBI_API_KEY'] = secret_path.read_text(encoding='utf-8').strip()
    execute([sys.executable, str(root / 'emory_pubmed_scraper_v2.py'), '--input', required,
             '--name-column', config['name_column']], audit, config, env)
    variables = {'python': sys.executable, 'audit': str(audit), 'collector': str(root), 'output': str(directory), 'names': str(required)}
    for argv in commands:
        if not isinstance(argv, list) or not argv or any(not isinstance(argument, str) for argument in argv):
            raise ValueError('audit_commands must be nonempty argv arrays')
        execute([argument.format_map(variables) for argument in argv], audit, config, env)
    exported = directory / config['audit_export']
    if not exported.is_file():
        raise FileNotFoundError(f'Fresh email/ID-bearing publication audit export missing: {exported}')
    # Reuse existing run.py, not a rewritten algorithm. Path overrides use a
    # JSON worker launcher so a TOML serializer cannot corrupt settings.
    from runtime import Context, load_settings, read, write
    from stages.relink_unlinked import run as relink_unlinked
    settings = load_settings(request['publication_settings'])
    blocks, roster, baseline = job_inputs(request)
    write(directory / 'page.json', [{'id': person['record_id'], 'name': person['n'], 'email': person['email'],
                                    'pubs': [{key: row.get(key) for key in ('title', 'pmid', 'tail', 'flag', 'label')}
                                             for row in baseline['publications'] if row['record_id'] == person['record_id']]}
                                   for person in roster])
    settings['paths'].update(page=str(directory / 'page.json'), audit=str(exported),
                             output=str(directory / 'cleanup'), cache=str(directory / 'cleanup_cache'))
    # Existing CLI owns stage order, resumable markers, final checks and reports.
    # Its configuration contains only flat primitive tables, serialized as TOML.
    lines = []
    for table in ('paths', 'http', 'matching', 'policy', 'execution', 'example'):
        lines.append(f'[{table}]')
        for key, value in settings[table].items():
            lines.append(f'{key} = {json.dumps(value, ensure_ascii=False)}')
        lines.append('')
    cleanup_settings = directory / 'cleanup.toml'
    cleanup_settings.write_text('\n'.join(lines), encoding='utf-8')
    execute([sys.executable, '-B', str(BASE / 'run.py'), '--settings', str(cleanup_settings)], directory, config)
    final = read(directory / 'cleanup/pubs_final.json')
    if config['relink_unlinked']:
        # Exact same matcher and author/year safeguards, using the same transport.
        ctx = Context(settings, False)
        ctx.setup()
        ctx.data = final
        relink_unlinked(ctx)
        final = ctx.data
    write(directory / 'pubs_final.json', final)
    output = []
    for identity, papers in final.items():
        for paper in papers:
            output.append({'record_id': identity, **paper, 'reason': 'fresh attribution audit followed by existing publication cleanup; detailed cleanup review logs retained'})
    return output


JOBS = {'directories': directories, 'grants': grants, 'publications': publications, 'mentors': mentors, 'links': links}
