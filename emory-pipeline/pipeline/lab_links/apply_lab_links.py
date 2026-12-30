"""Put lab links on an atlas page: atlasdata.pis[i].lu (shown as "Lab site" on the profile sheet).

usage: python -B apply_lab_links.py --page IN --out OUT [--links new_links.csv] [--fixes fix_list.csv]

Applies the audit's fixes (replace / remove / add), then adds the new links. Every change must match exactly
one record with the same name, and nothing but "lu" may differ afterwards. Standard library only.
"""
import argparse
import csv
import json
import re
from pathlib import Path

OPEN = '<script id="atlasdata" type="application/json">'
HERE = Path(__file__).resolve().parent
DATA = HERE if (HERE / 'new_links.csv').is_file() else HERE.parent.parent / 'data' / 'lab_links'


def key(url):
    u = re.sub(r'\?p=.*$', '', str(url or '').strip().lower())
    u = re.sub(r'^https?://(www\.)?', '', u).replace(':443', '')
    return re.sub(r'/?(index\.(html?|php)|home)?/?$', '', u)


def read(path):
    if not path or not Path(path).is_file():
        raise SystemExit(f'missing input: {path}')
    with open(path, encoding='utf-8-sig', newline='') as handle:
        return list(csv.DictReader(handle))


def spans(block):
    """(start, end) of every object in the "pis" array of the raw JSON text."""
    marks = [m.end() for m in re.finditer(r'"pis":\s*\[', block)]
    assert len(marks) == 1, 'pis array not found exactly once'
    pos, dec, out = marks[0], json.JSONDecoder(), []
    while True:
        while block[pos] in ', \r\n\t':
            pos += 1
        if block[pos] == ']':
            return out
        _, end = dec.raw_decode(block, pos)
        out.append((pos, end))
        pos = end


def plan(pis, fixes, links):
    """{index: new lu list}."""
    by_name = {}
    for i, p in enumerate(pis):
        by_name.setdefault(p['n'], []).append(i)

    def who(row):
        if row.get('id'):
            i = int(row['id'])
            assert pis[i]['n'] == row['name'], f'record {i} is not {row["name"]}'
            return i
        matches = by_name.get(row['name'], [])
        assert len(matches) == 1, f'{row["name"]}: {len(matches)} records'
        return matches[0]

    new = {}

    def current(i):
        return new.setdefault(i, list(pis[i].get('lu') or []))

    for row in fixes:
        action = row['action']
        if action not in ('replace', 'remove', 'add'):
            continue  # "review affiliation" and "keep, recheck" are for a person to decide
        i = who(row)
        urls = current(i)
        if action == 'add':
            if key(row['proposed_url']) not in map(key, urls):
                urls.append(row['proposed_url'])
            continue
        assert urls.count(row['current_url']) == 1, f'{row["name"]}: fix target not present exactly once'
        at = urls.index(row['current_url'])
        rest = urls[:at] + urls[at + 1:]
        if action == 'remove' or key(row['proposed_url']) in map(key, rest):
            urls[:] = rest
        else:
            urls[at] = row['proposed_url']
    removed = {(who(r), key(r['current_url'])) for r in fixes if r['action'] in ('remove', 'replace')}
    for row in links:
        i = who(row)
        urls = current(i)
        k = key(row['url'])
        if (i, k) not in removed and k not in map(key, urls) and len(urls) < 2:
            urls.append(row['url'])
    return {i: v for i, v in new.items() if v != list(pis[i].get('lu') or [])}


def apply(html, fixes, links):
    assert html.count(OPEN) == 1, 'atlasdata block must occur exactly once'
    a = html.index(OPEN) + len(OPEN)
    b = html.index('</script>', a)
    block = html[a:b]
    data = json.loads(block)
    changes = plan(data['pis'], fixes, links)
    where = spans(block)
    assert len(where) == len(data['pis'])
    pieces, last = [], 0
    for i in sorted(changes):
        urls = changes[i]
        assert all(re.match(r'https?://[^\s<>"\']+$', u) for u in urls), (i, urls)
        text = json.dumps(urls, ensure_ascii=False).replace('<', '\\u003c')
        start, end = where[i]
        record = block[start:end]
        if 'lu' in data['pis'][i]:
            record, n = re.subn(r'"lu":\s*\[(?:\s*"(?:[^"\\]|\\.)*"\s*,?)*\s*\]', lambda _: '"lu":' + text, record)
            assert n == 1, f'record {i}: lu not found exactly once'
        else:
            record = record[:-1] + ',"lu":' + text + '}'
        pieces += [block[last:start], record]
        last = end
    new = ''.join(pieces) + block[last:]
    after = json.loads(new)
    for i, (old, cur) in enumerate(zip(data['pis'], after['pis'])):
        assert {k: v for k, v in cur.items() if k != 'lu'} == {k: v for k, v in old.items() if k != 'lu'}, i
        assert cur.get('lu') == changes.get(i, old.get('lu')), i
    assert {k: v for k, v in after.items() if k != 'pis'} == {k: v for k, v in data.items() if k != 'pis'}
    stats = dict(records_changed=len(changes), people_with_lab_link=sum(bool(p.get('lu')) for p in after['pis']),
                 links=sum(len(p.get('lu') or []) for p in after['pis']))
    return html[:a] + new + html[b:], stats


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--page', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--links', default=str(DATA / 'new_links.csv'))
    ap.add_argument('--fixes', default=str(DATA / 'fix_list.csv'))
    args = ap.parse_args(argv)
    assert Path(args.page).resolve() != Path(args.out).resolve(), 'write to a new file'
    html = Path(args.page).read_bytes().decode('utf-8')
    out, stats = apply(html, read(args.fixes), read(args.links))
    Path(args.out).write_bytes(out.encode('utf-8'))
    print(json.dumps(stats))


if __name__ == '__main__':
    main()
