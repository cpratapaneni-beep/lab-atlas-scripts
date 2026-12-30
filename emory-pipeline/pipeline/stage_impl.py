"""Adapters retain the supplied scientific algorithms and isolate their file layout."""
import csv
import importlib
import json
import runpy
import shutil
import sys
from pathlib import Path

import bridge
from runtime import BASE, read, write

STAGES = [
    '01_warm_cache', '02_build_pubfix', '03_recover_titles', '04_apply_r3_policy',
    '05_classify_abstracts', '06_apply_j5', '07_add_dois', '08_fix_initial_matches',
    '09_kili_t1', '10_kili_t2', '11_kili_t3', '12_extra_abstract_rules',
    '13_fix_truncated_titles', '14_link_by_title', '15_link_fuzzy',
    '16_fix_title_glitches', '17_apply_j6', '18_apply_manual_links',
    '19_remove_preprints', '20_find_arxiv_preprints']


def legacy(ctx, name, args=()):
    sys.argv = [name, *map(str, args)]
    runpy.run_path(str(BASE / 'legacy' / f'{name}.py'), run_name='__main__')


def snapshot(source, target):
    target = target.resolve()
    if not target.is_relative_to(BASE):
        raise ValueError(f'Snapshot must stay inside pipeline/: {target}')
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(source, target)


def execute(ctx, stage):
    from copy import deepcopy
    baseline = {str(person['id']): person['pubs']
                for person in read(ctx.settings['paths']['page'])}
    before = deepcopy({**baseline, **ctx.data})
    bridge.ctx = ctx
    sys.path.insert(0, str(BASE / 'legacy'))
    bp = importlib.import_module('build_pubfix')
    bp.PAGE_PATH = Path(ctx.settings['paths']['page'])
    bp.AUDIT_PATH = Path(ctx.settings['paths']['audit'])
    bp.USER_AGENT = ctx.settings['http']['user_agent']
    if stage in ('10_kili_t2', '11_kili_t3'):
        write(ctx.v117 / 'out/pubs_v117.json', ctx.data)
    else:
        ctx.save_data()
    current = ctx.v117 / 'out/pubs_v117.json'
    page = Path(ctx.settings['paths']['page'])
    index = STAGES.index(stage)
    if index == 0:
        csv.field_size_limit(10**9)
        wanted = set()
        with bp.AUDIT_PATH.open(encoding='utf-8-sig', newline='') as handle:
            for row in csv.DictReader(handle):
                cls = row['Evidence Class']
                weak = cls == bp.ORCID_WEAK_CLASS or (cls == bp.PUBMED_CLASS and not bp.boolish(row.get('Matched Author Has Emory/Georgia Affiliation')))
                if weak:
                    doi = bp.canon_doi(row)
                    pmid = bp.row_pmid(row)
                    orcid = bp.canon_orcid(row.get('Faculty ORCID') or row.get('ORCID'))
                    if doi:
                        import urllib.parse
                        wanted.add(('https://api.crossref.org/works/' + urllib.parse.quote(doi, safe=''), 'application/json'))
                    elif pmid:
                        bp.pubmed_authors(pmid)
                    if orcid:
                        wanted.add((f'https://pub.orcid.org/v3.0/{orcid}/record', 'application/json'))
        for url, accept in sorted(wanted):
            bp.cached_get(url, {'Accept': accept})
    elif index == 1:
        bp.main()
        snapshot(ctx.v116 / 'out', ctx.v116 / 'out_r2')
    elif index == 2:
        legacy(ctx, 'recover_titles', ['--offline'] if ctx.offline else [])
        snapshot(ctx.v116 / 'out', ctx.v116 / 'out_r3_strict')
    elif index == 3:
        legacy(ctx, 'apply_r3_policy')
    elif index == 4:
        legacy(ctx, 'classify_abstracts', [] if ctx.offline else ['--fetch-missing-supplement-journals'])
        shutil.copyfile(ctx.v116 / 'out/pubs_v116.json', ctx.v116 / 'out_final/pubs_v116.json')
        shutil.copyfile(ctx.v116 / 'out/publication_metadata.json', ctx.v116 / 'out_final/pubmeta.json')
    elif index == 5:
        from verdicts import apply_j5
        apply_j5(ctx)
        write(ctx.v116 / 'out/pubs_v116.json', ctx.data)
    elif index in (6, 7):
        legacy(ctx, STAGES[index][3:])
    elif index in (8, 9, 10):
        kili = importlib.import_module('run_v117')
        if index == 8:
            kili.index()
            kili.crossref()
            kili.resolve_cached() if ctx.offline else kili.resolve()
            kili.crossref()
            kili.authors()
            kili.t1()
        elif index == 9:
            kili.t2()
            kili.disambiguate()
        else:
            kili.t3()
            kili.suspect_check()
            kili.integrity()
    elif index == 17:
        from manual_links import run
        run(ctx)
        write(current, ctx.data)
    else:
        name = stage[3:]
        args = [current]
        if index in (13, 14):
            args += [page, ctx.http.cache]
        if index in (17, 18, 19):
            args += [ctx.v117 / 'review']
        legacy(ctx, name, args)
    if 1 <= index <= 7:
        ctx.data = read(ctx.v116 / 'out/pubs_v116.json')
    elif index == 8:
        ctx.data = read(ctx.v117 / 'out/pubs_t1.json')
    elif index == 9:
        ctx.data = read(current)
    elif index >= 10:
        ctx.data = read(current)
    from lib.removals import enforce_transition
    enforce_transition(ctx, stage, before, baseline)
    write(ctx.out / 'http_state.json', {'counts': dict(ctx.http.counts), 'misses': dict(ctx.http.misses)})
