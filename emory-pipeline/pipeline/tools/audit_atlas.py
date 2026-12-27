#!/usr/bin/env python3
"""Read-only audit of a built Atlas page for errors provable from its own data, with no network.

The checks (ids, levels, rules) are teammate Charan's, from his scripts/audit_atlas.py; the unpack step follows
the $pack format documented in his pipeline/pack.py. This adaptation reads the page through lib/atlas_page,
leaves out merged-away slots, and reports a check as "skipped" when the data it needs is not there.

    python tools/audit_atlas.py PAGE.html [--sidecar atlaslinks=links.json] [--out report_dir]

Exit 1 when an error-level check fails, 2 when the page cannot be read, else 0. "review" and "info" never fail
the run. Where our page differs from the one his rules were written for: `gn` also lists recently ended grants (marked in
`nih`), so grant counts are taken over active awards; with verified RePORTER data one award is identified by its
core number (PI-level holders), not its title; a title with no letters or digits identifies no paper.

The page is only ever read; --out writes summary.json and one CSV per check with findings.
"""
from __future__ import annotations

import argparse
import collections
import csv
import html
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lib.atlas_page import read_page  # noqa: E402

TRUNC = 110  # the length the old grant scrape cut titles at


def unpack(atlas):
    """Expand $pack publication rows to [title, source, pmid, flag]; unpacked data passes through.
    Returns a new top-level object and leaves the argument unchanged."""
    packing = atlas.get('$pack')
    if not packing:
        return dict(atlas)
    if packing.get('v') != 1:
        raise ValueError(f"atlasdata pack version not supported: {packing.get('v')}")
    titles, labels = atlas['pnames'], packing['labels']

    def entry(e):
        source = labels[e[1]] if e[2] is None else f'{labels[e[1]]}, {e[2]}'
        return [titles[e[0]], source, str(e[3]), e[4] if len(e) > 4 else packing['flag']]

    out = {k: v for k, v in atlas.items() if k != '$pack'}
    out['pis'] = [{**p, 'p': [entry(e) for e in p['p']]} if p.get('p') else p for p in atlas['pis']]
    out['pnames'] = titles[:packing['pnamesLen']]
    return out


def norm_title(t):
    """Two listings of one paper differ in case, hyphens, spacing and a closing
    full stop, so identity is taken on letters and digits alone."""
    return re.sub(r'[^0-9a-z]+', '', html.unescape(t or '').lower())


def name_key(n):
    w = re.sub(r"[^A-Za-z \-']", '', n or '').split()
    return (w[-1].lower(), w[0][0].lower()) if len(w) >= 2 else None


def awards_shown(p):
    """One title per grant the profile presents as current: active `nih` rows, plus listed titles that have no
    `nih` row to say otherwise. Data without `nih` rows gives the listed titles."""
    titles, nih = p.get('gn') or [], p.get('nih') or []
    if not nih:
        return list(titles)
    known = {g[0] for g in nih}
    return [g[0] for g in nih if g[7] == 'active'] + [t for t in titles if t not in known]


def audit(D):
    """D is unpacked atlasdata. Returns (summary, checks)."""
    slots = D['pis']
    # Links address people by slot, so the list keeps its length; a merged-away slot is emptied.
    P = [{} if p.get('mg') is not None else p for p in slots]
    live = [p for p in P if p]
    G = D.get('gnames') or []
    PN = D.get('pnames') or []
    nih = D.get('nih') or {}
    verified = bool(nih.get('verified'))
    checks = []

    def add(cid, level, title, rows, header, skipped=None):
        checks.append({'id': cid, 'level': level, 'title': title, 'header': header, 'skipped': skipped,
                       'count': None if skipped else len(rows), 'rows': [] if skipped else rows})

    def has(p, k):
        return k in p and p[k] not in (None, [], '', 0)

    def need(*keys):
        """Reason to skip when no live person carries one of these fields."""
        missing = [k for k in keys if not any(has(p, k) for p in live)]
        return f"no person has field {', '.join(missing)}" if missing else None

    # ---------------- NIH grants ----------------
    rows = [(p['n'], p['a'], len(awards_shown(p)), p.get('m'))
            for p in live if has(p, 'gn') and has(p, 'a') and p['a'] != len(awards_shown(p))]
    add('N1', 'error', 'grant count (a) differs from the number of current grants listed', rows,
        ['person', 'a', 'grants', 'm'], need('gn', 'a'))
    rows = [(p['n'], p.get('m')) for p in live if has(p, 'm') and not has(p, 'gn')]
    add('N2', 'error', 'NIH dollars with no grant listed', rows, ['person', 'm'], need('m'))
    rows = [(p['n'], '; '.join(p['gn'])) for p in live
            if has(p, 'gn') and not has(p, 'm') and awards_shown(p)]
    add('N3', 'error', 'grants listed with no NIH dollars', rows, ['person', 'titles'], need('gn'))
    rows = [(p['n'], t) for p in live for t in (p.get('gn') or []) if t != t.strip()]
    add('N4', 'error', 'grant title carries stray whitespace', rows, ['person', 'title'], need('gn'))
    rows = [(p['n'], t) for p in live for t in (p.get('gn') or []) if len(t.rstrip()) >= TRUNC - 1]
    add('N5', 'error', 'grant title cut off at %d characters' % TRUNC, rows, ['person', 'title'],
        'grants are marked verified against RePORTER, where long titles are genuine' if verified else need('gn'))

    single = collections.defaultdict(list)
    for p in live:
        if not has(p, 'm'):
            continue
        if verified:
            gx = p.get('gx') or []
            if len(gx) == 1 and gx[0][4] == 'PI':
                single[gx[0][1]].append((p['n'], p['m']))
        elif len(p.get('gn') or []) == 1:
            single[p['gn'][0].strip()].append((p['n'], p['m']))
    rows = [(t, '; '.join('%s=%s' % h for h in hs))
            for t, hs in single.items() if len({m for _, m in hs}) > 1]
    add('N6', 'error', 'one award credited at different amounts to different people', rows,
        ['award', 'people and amounts'], need('gx' if verified else 'gn', 'm'))

    rows = []
    for a, b, ks in D.get('grants') or []:
        for k in ks:
            t = G[k] if k < len(G) else None
            if t is None or t not in (P[a].get('gn') or []) or t not in (P[b].get('gn') or []):
                rows.append((P[a].get('n', f'slot {a}'), P[b].get('n', f'slot {b}'), t))
    add('N7', 'error', 'co-grant link names an award one side does not hold', rows,
        ['person a', 'person b', 'title'], None if D.get('grants') else 'no grants link table')

    rows = []
    if verified:
        whole, parts = {}, {}
        for p in live:
            gx = p.get('gx') or []
            if (p.get('m') or 0) != sum(g[2] for g in gx) or (p.get('a') or 0) != len(gx) \
                    or (p.get('nih') and sum(g[7] == 'active' for g in p['nih']) != len(gx)):
                rows.append((p['n'], p.get('m'), sum(g[2] for g in gx), p.get('a'), len(gx)))
            for g in gx:
                if g[4] == 'PI':
                    whole[g[1]] = g[2]
                else:
                    for cid, amt in g[6]:
                        parts.setdefault(g[1], {})[cid] = amt
        recomputed = sum(whole.values()) + sum(sum(v.values()) for c, v in parts.items() if c not in whole)
        if recomputed != nih.get('distinct_total'):
            rows.append(('headline', nih.get('distinct_total'), recomputed, '', ''))
    add('N9', 'error', 'verified NIH figures do not add up', rows,
        ['person', 'm', 'sum of awards', 'a', 'awards listed'],
        need('gx') if verified else 'no verified NIH layer (nih.verified)')

    shared = collections.defaultdict(set)
    for i, p in enumerate(P):
        for t in p.get('gn') or []:
            shared[t.strip()].add(i)
    rows = [(t, len(v), '; '.join(P[i]['n'] for i in sorted(v)))
            for t, v in sorted(shared.items()) if len(v) > 1]
    add('N8', 'info' if nih.get('distinct_total') is not None else 'error',
        'awards held by more than one person (counted once per PI if summed per person)',
        rows, ['title', 'holders', 'people'], need('gn'))

    # ---------------- publications ----------------
    rows, rows_pm = [], []
    for p in live:
        seen, seenp = {}, {}
        for e in p.get('p') or []:
            k = norm_title(e[0])
            if not k:
                continue
            if k in seen:
                rows.append((p['n'], seen[k][0], e[0]))
            else:
                seen[k] = e
            pm = str(e[2]) if len(e) > 2 and e[2] else ''
            if pm:
                if pm in seenp and norm_title(seenp[pm][0]) != k:
                    rows_pm.append((p['n'], pm, seenp[pm][0], e[0]))
                seenp.setdefault(pm, e)
    add('P1', 'error', 'the same paper listed twice for one person', rows,
        ['person', 'kept', 'duplicate'], need('p'))
    add('P2', 'error', 'one PMID under two different titles for one person', rows_pm,
        ['person', 'pmid', 'title a', 'title b'], need('p'))
    rows = [(p['n'], e[0]) for p in live for e in p.get('p') or []
            if re.search(r'&(?:[a-z]+|#\d+);|</?[a-z]+[ >/]', e[0] or '')]
    add('P3', 'error', 'publication title carries HTML markup or entities', rows,
        ['person', 'title'], need('p'))

    rows = []
    listed = {}

    def titles_of(i):
        if i not in listed:
            listed[i] = {norm_title(e[0]) for e in P[i].get('p') or []}
        return listed[i]

    for a, b, ks in D.get('pubs') or []:
        for k in ks:
            t = PN[k] if k < len(PN) else ''
            n = norm_title(t)
            if n not in titles_of(a) or n not in titles_of(b):
                rows.append((P[a].get('n', f'slot {a}'), P[b].get('n', f'slot {b}'), t))
    add('P4', 'error', 'co-author link names a paper one side does not list', rows,
        ['person a', 'person b', 'title'], None if D.get('pubs') else 'no pubs link table')

    holders = collections.defaultdict(set)
    for i, p in enumerate(P):
        for e in p.get('p') or []:
            if len(e) > 2 and e[2]:
                holders[str(e[2])].add(i)
    pair = collections.Counter()
    for ids in holders.values():
        ids = sorted(ids)
        for x in range(len(ids)):
            for y in range(x + 1, len(ids)):
                key = name_key(P[ids[x]]['n'])
                if key and key == name_key(P[ids[y]]['n']):
                    pair[(ids[x], ids[y])] += 1
    rows = [(P[a]['n'], P[b]['n'], c) for (a, b), c in pair.most_common()]
    add('R1', 'review', 'two people with the same surname and first initial share PMIDs '
        '(one person entered twice, or papers credited to a namesake)', rows,
        ['person a', 'person b', 'shared PMIDs'], None if holders else 'no publication carries a PMID')

    # ---------------- names and descriptions ----------------
    deg = r'(AB|BA|BS|BSc|BE|JD|DVM|EdD|ScM|MB|MBA|MPA|MPH|MS|MSc|MA|PhD|MD|DO|RN|DrPH|MSN|DNP|PharmD|DDS|DMD)'
    rows = [(p['n'],) for p in live if re.search(r'[a-z]' + deg + r'$', p['n'])]
    add('A1', 'error', 'a degree fused onto the surname', rows, ['person'])
    rows = [(p['n'],) for p in live if p['n'].isupper() and len(p['n']) > 3]
    add('A2', 'error', 'name written entirely in capitals', rows, ['person'])
    rows = [(p['n'], p.get('e', '')) for p in live
            if len(re.sub(r'^\(no\s*first\s*name\)\s*', '', p['n'], flags=re.I).split()) < 2]
    add('R2', 'review', 'a name with no surname', rows, ['person', 'email'])
    shared_b = collections.Counter(p.get('b') for p in live if p.get('b'))
    rows = [(p['n'], p['b'][:80]) for p in live if p.get('b') and shared_b[p['b']] >= 3]
    add('B1', 'error', 'a description shared word for word by several people (site boilerplate)', rows,
        ['person', 'text'], need('b'))

    # ---------------- emails and roster ----------------
    em = [(p['n'], p['e']) for p in live if p.get('e')]
    rows = [r for r in em if not re.fullmatch(r"[A-Za-z0-9._%+'\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", r[1])]
    add('E1', 'error', 'malformed email address', rows, ['person', 'email'], need('e'))
    c = collections.Counter(e.lower() for _, e in em)
    rows = [r for r in em if c[r[1].lower()] > 1]
    add('E2', 'error', 'one email address on two people', rows, ['person', 'email'], need('e'))

    g = D.get('gdbbs') or {}
    progs = set(g.get('programs') or [])
    rows = [(k, ','.join(v.get('p', []))) for k, v in (g.get('people') or {}).items()
            if any(x not in progs for x in v.get('p', []))]
    add('G1', 'error', 'GDBBS entry names a programme that does not exist', rows, ['name', 'programmes'],
        None if g.get('people') and progs else 'no gdbbs people/programs tables')

    summary = {
        'people': len(live),
        'merged_slots_left_out': len(slots) - len(live),
        'nih_per_person_sum': sum((p.get('m') or 0) for p in live),
        'nih_verified': verified,
        'nih_distinct_total': nih.get('distinct_total'),
        'errors': sum(c['count'] or 0 for c in checks if c['level'] == 'error'),
        'review': sum(c['count'] or 0 for c in checks if c['level'] == 'review'),
        'skipped': [c['id'] for c in checks if c['skipped']],
    }
    return summary, checks


def audit_page(path, sidecars=None):
    return audit(unpack(read_page(path, sidecars)['atlasdata']))


def render(name, summary, checks):
    lines = ['Emory Lab Atlas data audit: ' + name,
             '  %d people (%d merged slots left out), NIH summed per person $%s, verified against RePORTER: %s'
             % (summary['people'], summary['merged_slots_left_out'],
                format(summary['nih_per_person_sum'], ','), summary['nih_verified'])]
    for c in checks:
        if c['skipped']:
            lines.append('  [SKIP] %-3s     -  %s -- skipped: %s' % (c['id'], c['title'], c['skipped']))
            continue
        mark = 'ok' if c['count'] == 0 else ('ERR' if c['level'] == 'error' else c['level'][:3].upper())
        lines.append('  [%-4s] %-3s %5d  %s' % (mark, c['id'], c['count'], c['title']))
    lines.append('  errors: %d   for review: %d   skipped checks: %d'
                 % (summary['errors'], summary['review'], len(summary['skipped'])))
    return '\n'.join(lines)


def write_report(out, summary, checks):
    out.mkdir(parents=True, exist_ok=True)
    for c in checks:
        target = out / (c['id'] + '.csv')
        if not c['rows']:
            target.unlink(missing_ok=True)  # a rerun must not leave an earlier run's findings behind
            continue
        with target.open('w', newline='', encoding='utf-8') as f:
            w = csv.writer(f)
            w.writerow(c['header'])
            w.writerows(c['rows'])
    data = {'summary': summary, 'checks': [{k: v for k, v in c.items() if k != 'rows'} for c in checks]}
    (out / 'summary.json').write_text(json.dumps(data, indent=1), encoding='utf-8')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('page', type=Path)
    ap.add_argument('--sidecar', action='append', default=[], metavar='ID=PATH')
    ap.add_argument('--out', type=Path, help='directory for summary.json and CSVs')
    args = ap.parse_args(argv)
    if any('=' not in s for s in args.sidecar):
        ap.error('--sidecar takes ID=PATH')
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(errors='replace')
    try:
        summary, checks = audit_page(args.page, dict(s.split('=', 1) for s in args.sidecar))
    except (OSError, ValueError, KeyError, IndexError, TypeError) as error:
        print(f'cannot audit {args.page}: {type(error).__name__}: {error}', file=sys.stderr)
        return 2
    print(render(args.page.name, summary, checks))
    if args.out:
        write_report(args.out, summary, checks)
        print('  written to', args.out)
    return 1 if summary['errors'] else 0


if __name__ == '__main__':
    sys.exit(main())
