"""Update the past-institutions data of a page that already has it (made by apply_past_institutions.py).

    python -X utf8 update_past_institutions.py --page IN.html --out OUT.html [--drop-private] [--drop-internal]

Adds the employers, training and degrees that profile bios state in wording the extractor missed
(bio_additions.json, reviewed by hand), and takes secondary schools out of Degrees and Also at. The hidden
school entries stay in past_institutions.json under `school`; like bare cities they are not embedded in a page.
Everything else in the page's block is kept as it is, so later record fixes survive. Running it again changes
nothing. A person is updated only when the name at the slot still matches.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from apply_past_institutions import fold

GROUPS = ('degree', 'training', 'job', 'other')   # the block's first four lists; the fifth is societies
SCHOOL = re.compile(r'high school|secondary school|preparatory school|lyc[eé]e|lyceum|gymnasium|woodward academy', re.I)
BLOCK = re.compile(r'(<script type="application/json" id="atlaspast">)(.*?)(</script>)', re.S)


def update(page, additions, drop=()):
    blocks = list(BLOCK.finditer(page))
    if len(blocks) != 1:
        raise SystemExit(f'expected one atlaspast block, found {len(blocks)} (a page without one needs apply_past_institutions.py)')
    people = json.loads(re.findall(r'<script[^>]*id="atlasdata"[^>]*>(.*?)</script>', page, re.S)[0])['pis']
    data = json.loads(blocks[0][2])
    added = relabelled = removed = 0
    skipped = []
    for lists in data.values():
        for k in (0, 3):   # Degrees, Also at
            keep = [r for r in lists[k] if not SCHOOL.search(r['n'])]
            relabelled += len(lists[k]) - len(keep)
            lists[k] = keep
        for k, group in enumerate(lists):
            keep = [r for r in group if r.get('vis') not in drop]
            removed += len(group) - len(keep)
            lists[k] = keep
    for slot, person in additions.items():
        index = int(slot)
        if index >= len(people) or fold(people[index]['n']) != fold(person['name']):
            skipped.append(index)
            continue
        lists = data.get(slot) or [[], [], [], [], []]
        have = {fold(r['n']) for group in lists[:4] for r in group}
        for k, kind in enumerate(GROUPS):
            for name in person[kind]:
                if fold(name) not in have:
                    lists[k].append({'n': name})
                    have.add(fold(name))
                    added += 1
        data[slot] = lists
    data = {slot: lists for slot, lists in data.items() if any(lists)}
    # "<" is escaped so that no value can close the script element
    payload = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    page = page[:blocks[0].start(2)] + payload + page[blocks[0].end(2):]
    return page, dict(added=added, relabelled=relabelled, removed_by_drop_switches=removed, profiles=len(data), skipped=skipped)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--additions', default=str(Path(__file__).with_name('bio_additions.json')))
    parser.add_argument('--drop-private', action='store_true', help='leave out records marked private')
    parser.add_argument('--drop-internal', action='store_true', help='leave out records marked internal')
    args = parser.parse_args(argv)
    if Path(args.page).resolve() == Path(args.out).resolve():
        raise SystemExit('--out must differ from --page')
    drop = {mark for mark, on in (('private', args.drop_private), ('internal', args.drop_internal)) if on}
    additions = json.loads(Path(args.additions).read_text(encoding='utf-8'))
    page = Path(args.page).read_bytes().decode('utf-8')
    result, counts = update(page, additions, drop)
    Path(args.out).write_bytes(result.encode('utf-8'))
    print(json.dumps(counts))


if __name__ == '__main__':
    main()
