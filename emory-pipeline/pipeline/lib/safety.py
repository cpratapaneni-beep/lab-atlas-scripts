"""Safety hooks: checks master.py runs for every source at fixed stages.

Stages, in order:
  canary    once per run: plant known mistakes in a tiny fake page and prove every
            guard below still catches them. Any miss refuses the whole run.
  preflight per source, before collection: check the current page baseline.
            FAIL stops that source before any request is made.
  proposal  per source, after normalizing: hold back unsafe proposed values
            (the page value is kept, the proposal goes to identity_quarantine.csv).
  diff      per source, after comparing with the page: gates on the change pattern.
            FAIL marks the source FAIL in CHANGES.md.

Sources never call these themselves and there is no flag to skip them. To add a
check, register a function with @hook(stage, sources) and add a planted case to
the canary so the check proves itself on every run.
"""
from __future__ import annotations

from types import SimpleNamespace

from lib.atlas_page import people
from lib.identity import IdentityIndex
from lib.link_guard import PERSONAL_FIELDS, _normal, baseline_misattribution, guard_links, hold_back, som_netids
from lib.master_diff import baseline_sources, diff_source, unique_urls
from lib import namesakes

STAGES = ('canary', 'preflight', 'proposal', 'diff')
REGISTRY = []
ALL = ('directories', 'grants', 'publications', 'mentors', 'links')


class SafetyFailure(Exception):
    pass


def hook(stage, sources=ALL):
    if stage not in STAGES:
        raise ValueError(f'Unknown safety stage: {stage}')

    def register(function):
        REGISTRY.append({'stage': stage, 'sources': tuple(sources), 'name': function.__name__, 'run': function})
        return function
    return register


def run(stage, ctx, source=None, rows=None, diff=None):
    """Run every hook for this stage/source; returns (rows, results). Raises on preflight/canary FAIL."""
    if stage == 'canary':
        registered = {(entry['stage'], entry['name']) for entry in REGISTRY}
        missing = set(REQUIRED_HOOKS) - registered
        if missing:
            raise SafetyFailure(f'Missing required safety hooks: {sorted(missing)}')
    results = []
    for entry in REGISTRY:
        if entry['stage'] != stage or (source is not None and source not in entry['sources']):
            continue
        outcome = entry['run'](ctx, source, rows=rows, diff=diff)
        if stage == 'proposal':
            rows, status, detail = outcome
        else:
            status, detail = outcome
        results.append({'check': entry['name'], 'stage': stage, 'status': status, 'detail': detail})
    if stage in ('canary', 'preflight'):
        failed = [result for result in results if result['status'] == 'FAIL']
        if failed:
            raise SafetyFailure('; '.join(f'{result["check"]}: {result["detail"]}' for result in failed))
    return rows, results


# ---------- preflight: is the current page baseline itself trustworthy? ----------

@hook('preflight', sources=('links', 'directories'))
def baseline_profile_links_belong_to_owner(ctx, source, **_):
    field = {'links': 'faculty_url', 'directories': 'url'}[source]
    fraction, bad = baseline_misattribution(ctx.identity, ctx.baseline[source], field)
    limit = ctx.settings['master'].get('fail_misattributed_fraction', .01)
    detail = f'{len(bad)} page profile links carry another person\'s NetID ({fraction:.2%}; limit {limit:.0%})'
    if bad:
        detail += '. Examples: ' + '; '.join(f'{row["record_id"]} has {row["url"]} (owner {row["owner"]})' for row in bad[:5])
    return ('FAIL' if fraction > limit else 'WARN' if bad else 'PASS'), detail


# ---------- proposal: hold back unsafe values before they become proposals ----------

@hook('preflight')
def namesake_content_evidence(ctx, source, **_):
    return namesakes.preflight(ctx)


@hook('proposal', sources=('publications',))
def publication_author_name_matches(ctx, source, rows, **_):
    rows, held = namesakes.author_guard(ctx, rows)
    return rows, ('WARN' if held else 'PASS'), f'{held} author identity mismatches held; baseline retained'


@hook('preflight', sources=('publications',))
def baseline_author_name_check(ctx, source, **_):
    return namesakes.author_preflight(ctx)


@hook('proposal')
def namesake_evidence_only(ctx, source, rows, **_):
    rows, held = namesakes.guard(ctx, source, rows)
    return rows, ('WARN' if held else 'PASS'), f'{held} namesake content proposals held; baseline retained'

# Complete output-rule table from scrape_v97.py and scrape_nonsom.py.
# Existing URLs authorize retention; labels such as "verified" never turn a
# surname/title/PI statement into identity evidence. Unknown codes fail closed.
LINK_RULES = {
    'F1': 'netid', 'F1r': 'netid', 'F2': 'existing', 'F3': 'name-only',
    'P1': 'existing', 'P2': 'netid-page', 'P2r': 'netid-page', 'P4': 'name-only',
    'N1': 'name-only', 'N1e': 'email',
    'L0 given u': 'existing', 'L1 som_webaddress': 'netid-page',
    'L1 faculty_page_link': 'anchored-profile',
    'L2 med lab page': 'name-only', 'L3 bio url': 'name-only',
}


@hook('proposal', sources=('links',))
def no_name_only_links(ctx, source, rows, **_):
    old = {row['record_id']: row for row in ctx.baseline[source]}
    directories = {row['record_id']: row for row in ctx.baseline['directories']}
    held = 0
    for row in rows:
        # Rollback may restore evidence, so classify every URL against the
        # original collector evidence rather than another field's restored value.
        evidence = dict(row.get('evidence') or {})
        current = old.get(row['record_id'], {})
        directory = directories.get(row['record_id'], {})
        existing = {_normal(current.get(field)) for field in ('faculty_url', 'physician_url', 'lab_url')}
        existing.add(_normal(directory.get('url')))
        existing.update(_normal(url) for url in current.get('profiles', []))  # merged people's extra profiles
        for kind in ('faculty', 'physician', 'lab'):
            field = kind + '_url'
            url = row.get(field, '')
            if url and _normal(url) in existing:
                continue
            rule = str(evidence.get(kind + '_rule', row.get(kind + '_rule', '')))
            key = rule if rule.startswith('L') else (rule.split()[0] if rule.split() else '')
            policy = LINK_RULES.get(key, 'name-only')
            status = str(evidence.get(kind + '_status', row.get(kind + '_status', '')))
            allowed = status.startswith('verified') and policy in ('netid', 'netid-page', 'email')
            if policy == 'netid':
                allowed = allowed and bool(som_netids(url))
            elif policy == 'anchored-profile':
                allowed = status.startswith('verified') and bool(directory.get('url'))
            if not url or not allowed:
                if url or current.get(field):
                    reason = 'name-only evidence; review' if url else 'no replacement evidence; review'
                    hold_back(ctx, row, source, field, reason)
                    held += 1
    return rows, ('WARN' if held else 'PASS'), f'{held} unsupported link values held back'


@hook('proposal', sources=tuple(PERSONAL_FIELDS))
def no_wrong_person_or_duplicate_links(ctx, source, rows, **_):
    before = len(ctx.quarantine.get(source, []))
    rows, note = guard_links(ctx, rows, source)
    held = len(ctx.quarantine.get(source, [])) - before
    return rows, ('WARN' if held else 'PASS'), f'{note}; {held} values held back for review (page value kept)'


@hook('proposal', sources=('links',))
def add_profiles_never_replace(ctx, source, rows, **_):
    """User rule 2026-10-15: a person can have several profile pages (school, SOM,
    clinician). A verified new profile is added beside the page's, never swapped in.
    Runs after the guards above, so only guard-approved URLs reach the list."""
    old = {row['record_id']: row for row in ctx.baseline[source]}
    added = kept = 0
    for row in rows:
        base = old.get(row['record_id'], {})
        if base.get('faculty_url') and row.get('faculty_url') and _normal(row['faculty_url']) != _normal(base['faculty_url']):
            kept += 1
        profiles = unique_urls([*base.get('profiles', []), row.get('faculty_url'), row.get('physician_url')])
        added += len(profiles) - len(unique_urls(base.get('profiles', [])))
        if base.get('faculty_url'):
            row['faculty_url'] = base['faculty_url']  # displayed primary profile stays as on the page
        row['profiles'] = profiles
    return rows, 'PASS', f'{added} profile links added beside existing ones; {kept} existing primary profiles kept (no replacements)'


# ---------- diff: does the overall change pattern look like a join error? ----------

@hook('diff')
def no_mass_change(ctx, source, diff, **_):
    master, config = ctx.settings['master'], ctx.settings['source'][source]
    warn = config.get('warn_change_fraction', master.get('warn_change_fraction', .10))
    fail = config.get('fail_change_fraction', master.get('fail_change_fraction', .30))
    sanity = diff['sanity']
    fraction, touched, total = sanity['changed_fraction'], sanity['changed_people'], sanity['before_people']
    detail = f'{touched} of {total} existing people changed ({fraction:.1%}; warn {warn:.0%}, fail {fail:.0%})'
    if fraction > fail:
        return 'FAIL', detail + '; confirm this is not a misaligned join before using any of it'
    return ('WARN' if fraction > warn else 'PASS'), detail


@hook('diff')
def no_people_lost(ctx, source, diff, **_):
    sanity = diff['sanity']
    return sanity['status'], (f'{sanity["drop_fraction"]:.1%} of {sanity["before_people"]} existing people missing '
                              f'from the refreshed source (missing rows are proposals, never deletions)')


# ---------- canary: prove the guards work, every run ----------

SOM = 'https://med.emory.edu/directory/profile/?u='


def canary_page():
    # Slot 1 is merged away; slots after it must still read their own side records.
    return {'atlasdata': {'pis': [
        {'n': 'Canary A', 'e': 'cana@emory.edu'}, {'n': 'Canary Dup', 'e': 'cand@emory.edu', 'mg': 2},
        {'n': 'Canary C', 'e': 'canc@emory.edu', 'u': 'https://www.emoryhealthcare.org/providers/canary-c'},
        {'n': 'Canary E', 'e': 'cane@emory.edu'}]},
        'atlaslinks': {'people': [{'fu': SOM + 'CANA'}, {'fu': SOM + 'CAND'}, {'fu': SOM + 'CANC'}, {'fu': SOM + 'CANE'}]},
        'atlasphys': {'people': [None, None, {'pu': 'https://www.emoryhealthcare.org/providers/canary-c'}, None]}}


@hook('canary', sources=())
def guards_catch_planted_mistakes(ctx, source, **_):
    blocks = canary_page()
    roster = people(blocks)
    settings = {**ctx.settings, 'master': {**ctx.settings.get('master', {}),
                'namesake_registry': '', 'alias_evidence': '', 'namesake_author_evidence': ''}}
    fake = SimpleNamespace(baseline=baseline_sources(blocks, roster), quarantine={}, notes={},
                           identity=IdentityIndex(roster), settings=settings)
    misses = []
    links = {row['record_id']: row for row in fake.baseline['links']}
    if links.get('2', {}).get('faculty_url') != SOM + 'CANC' or links.get('3', {}).get('faculty_url') != SOM + 'CANE':
        misses.append('baseline paired side records by roster position instead of page slot')
    if links.get('2', {}).get('physician_url') != 'https://www.emoryhealthcare.org/providers/canary-c':
        misses.append('baseline lost the page clinician link')
    shifted = [dict(row, faculty_url=SOM + {'0': 'CANC', '2': 'CANE', '3': 'CANA'}[row['record_id']]) for row in fake.baseline['links']]
    pristine = fake.baseline['links']
    fake.baseline['links'] = shifted
    try:
        run('preflight', fake, 'links')
        misses.append('preflight missed a fully shifted baseline')
    except SafetyFailure:
        pass
    finally:
        fake.baseline['links'] = pristine
    _, preflight = run('preflight', fake, 'links')
    assert_results('preflight', preflight, misses)
    proposed = [dict(row) for row in fake.baseline['links']]
    proposed[0]['faculty_url'] = SOM + 'CANE'
    proposed[1]['physician_url'] = proposed[2]['physician_url'] = 'https://www.choa.org/doctors/canary'
    for row in proposed:
        row['evidence'] = {'faculty_rule': 'F1 netid->SOM profile', 'faculty_status': 'verified',
                           'physician_rule': 'P2 page lists NetID', 'physician_status': 'verified'}
    guarded, proposal = run('proposal', fake, 'links', rows=proposed)
    assert_results('proposal', proposal, misses)
    # Check the profile list too: the add-don't-replace step resets the primary
    # field, so only the list shows whether a wrong-person URL slipped through.
    if guarded[0]['faculty_url'] != SOM + 'CANA' or SOM + 'CANE' in guarded[0].get('profiles', []):
        misses.append('wrong-person NetID link was proposed')
    if guarded[2]['physician_url']:
        misses.append('duplicate clinician link was proposed')
    old = fake.baseline['links']
    everything = diff_source('links', old, [dict(row, lab_url='https://example.org/x') for row in old])
    _, gates = run('diff', fake, 'links', diff=everything)
    assert_results('diff', gates, misses)
    if not any(result['check'] == 'no_mass_change' and result['status'] == 'FAIL' for result in gates):
        misses.append('mass-change gate passed a 100% change')
    _, lost = run('diff', fake, 'links', diff=diff_source('links', old, []))
    if not any(result['check'] == 'no_people_lost' and result['status'] == 'FAIL' for result in lost):
        misses.append('people-loss gate passed a missing roster')
    candidate = [dict(old[0], lab_url='https://example.org/canary-lab',
                      evidence={'lab_rule': 'L2 med lab page', 'lab_status': 'verified (surname Lab)'})]
    guarded, _ = run('proposal', fake, 'links', rows=candidate)
    if guarded[0]['lab_url'] != old[0]['lab_url']:
        misses.append('name-only lab was proposed')
    return ('FAIL' if misses else 'PASS'), ('; '.join(misses) or 'all planted mistakes caught (slot pairing, shifted page, wrong-person link, duplicate link, mass change)')


@hook('canary', sources=())
def namesake_guards_catch_planted_mistakes(ctx, source, **_):
    blocks = {'atlasdata': {'pis': [
        {'n': 'Canary Twin', 'e': 'twina@emory.edu', 'b': 'Old bio', 'u': SOM + 'twina'},
        {'n': 'Canary Twin', 'e': 'twinb@emory.edu'},
        {'n': 'Robert Variant', 'e': 'robertv@emory.edu'},
        {'n': 'Bob Variant', 'e': 'bobv@emory.edu'},
        {'n': 'J Initial', 'e': 'jini@emory.edu'},
        {'n': 'John Initial', 'e': 'johnini@emory.edu'}]}}
    roster = people(blocks)
    settings = {**ctx.settings, 'source': {**ctx.settings.get('source', {}),
                'directories': {'nicknames': {'bob': 'robert'}}}}
    # Never read a user's seed or alias files in an in-memory canary.
    settings['master'] = {**settings.get('master', {}), 'namesake_registry': '', 'alias_evidence': '',
                          'namesake_author_evidence': '', 'fail_namesake_flag_fraction': .5,
                          'fail_author_mismatch_fraction': 1.0}
    fake = SimpleNamespace(baseline=baseline_sources(blocks, roster), quarantine={}, notes={}, settings=settings,
                           identity=IdentityIndex(roster, [{'source': 'reporter', 'source_id': 'B-PI', 'record_id': '1'}]))
    namesakes.setup(fake, namesakes.OfflineEvidence())
    misses = []
    if set(fake.namesakes.pairs) != {('0', '1'), ('2', '3'), ('4', '5')}:
        misses.append('exact/nickname/initial twins not registered')
    candidates = {
        'directories': [{'record_id': '0', 'url': 'https://school.example/canary-twin', 'bio': 'Wrong bio',
                         'evidence': {'rule': 'F3'}, 'reason': 'name-only school lookup'}],
        'grants': [{'record_id': '0', 'title': 'Wrong grant', 'profile_id': 'B-PI'}],
        'publications': [
            {'record_id': '0', 'pmid': 'wrong', 'authors': [{'f': 'Canary', 'l': 'Twin', 'a': ['twinb@emory.edu'], 'o': []}]},
            {'record_id': '0', 'pmid': 'own', 'authors': [{'f': 'Canary', 'l': 'Twin', 'a': ['twina@emory.edu'], 'o': []}]}],
        'mentors': [{'record_id': '0', 'name': 'Canary Twin', 'join_method': 'unique_full_name'}],
    }
    for kind, rows in candidates.items():
        guarded, results = run('proposal', fake, kind, rows=rows)
        if not any(item['check'] == 'namesake_evidence_only' for item in results):
            misses.append(f'{kind}: namesake proposal hook not dispatched')
        if kind == 'directories':
            if guarded[0].get('bio') != 'Old bio' or guarded[0].get('url') != SOM + 'twina':
                misses.append('name-only bio/profile accepted')
        elif kind == 'publications':
            if [row['pmid'] for row in guarded] != ['own']:
                misses.append('wrong paper accepted or own-email paper rejected')
        elif guarded:
            misses.append(f'name-only/wrong-twin {kind} accepted')
    fake.baseline['publications'] = [dict(candidates['publications'][0])]
    fake.baseline['links'][0]['faculty_url'] = SOM + 'twinb'
    fake.__dict__.pop('namesake_audit_rows', None)
    _, results = run('preflight', fake, 'publications')
    flags = namesakes.baseline_audit(fake)
    if not any(row['item kind'] == 'publications' and row['verdict'] == 'names_twin' for row in flags):
        misses.append('baseline twin paper not flagged')
    if not any(row['item kind'] == 'faculty_url' and row['verdict'] == 'names_twin' for row in flags):
        misses.append('baseline twin link not flagged')
    if not any(item['check'] == 'namesake_content_evidence' and item['status'] == 'WARN' for item in results):
        misses.append('baseline namesake preflight not dispatched as WARN')
    return ('FAIL' if misses else 'PASS'), ('; '.join(misses) or 'namesake exact/nickname/initial pairs; bio, profile, grant, paper, mentor holds; own paper accepted; baseline flags caught')


REQUIRED_HOOKS = {
    ('canary', 'author_name_guard_catches_planted_mistakes'),
    ('proposal', 'publication_author_name_matches'),
    ('preflight', 'baseline_author_name_check'),
    ('canary', 'guards_catch_planted_mistakes'),
    ('canary', 'namesake_guards_catch_planted_mistakes'),
    ('preflight', 'namesake_content_evidence'),
    ('proposal', 'namesake_evidence_only'),
    ('preflight', 'baseline_profile_links_belong_to_owner'),
    ('proposal', 'no_name_only_links'),
    ('proposal', 'no_wrong_person_or_duplicate_links'),
    ('diff', 'no_mass_change'), ('diff', 'no_people_lost'),
}


def assert_results(stage, results, misses, source='links'):
    expected = {entry['name'] for entry in REGISTRY if (stage, entry['name']) in REQUIRED_HOOKS
                and (stage == 'canary' or source in entry['sources'])}
    actual = {result['check'] for result in results}
    if not expected <= actual:
        misses.append(f'{stage} did not dispatch required hooks: {sorted(expected - actual)}')


@hook('canary', sources=())
def author_name_guard_catches_planted_mistakes(ctx, source, **_):
    roster = people({'atlasdata': {'pis': [
        {'n': 'Canary Quillan Roe', 'e': 'canaryroe@emory.edu'},
        {'n': 'Other Roe', 'e': 'canaryother@emory.edu'}]}})
    settings = {**ctx.settings, 'master': {**ctx.settings.get('master', {}),
                'namesake_registry': '', 'alias_evidence': '', 'namesake_author_evidence': ''}}
    fake = SimpleNamespace(settings=settings, identity=IdentityIndex(roster),
                           baseline={'publications': []}, quarantine={}, notes={})
    namesakes.setup(fake, namesakes.OfflineEvidence())
    # Display includes the canary label; actual first name is an explicit alias.
    fake.identity.people['0']['name_aliases'] = ['Quillan Roe']
    def paper(identifier, first, address=''):
        return {'record_id': '0', 'pmid': identifier,
                'authors': [{'f': first, 'l': 'Roe', 'a': [address], 'o': []}]}
    candidates = [paper('wrong-name', 'Quorra'), paper('wrong-email', 'Other', 'canaryother@emory.edu'),
                  paper('initial', 'Q'), paper('own', 'Quillan', 'canaryroe@emory.edu'),
                  {'record_id': '0', 'pmid': 'missing'}]
    retained, results = run('proposal', fake, 'publications', rows=candidates)
    misses = []
    if not any(row['check'] == 'publication_author_name_matches' for row in results):
        misses.append('author proposal hook not dispatched')
    if [row['pmid'] for row in retained] != ['initial', 'own', 'missing']:
        misses.append('author mismatch passed or initial/own/unknown rejected')
    codes = {row['pmid']: row['reason_code'] for row in fake.quarantine.get('publications', [])}
    if codes != {'wrong-name': 'author_name_mismatch', 'wrong-email': 'author_is_other_person'}:
        misses.append('author mismatch reason codes incorrect')
    return ('FAIL' if misses else 'PASS'), ('; '.join(misses) or 'author mismatch and other-email held; initial, own-email and unknown accepted')
