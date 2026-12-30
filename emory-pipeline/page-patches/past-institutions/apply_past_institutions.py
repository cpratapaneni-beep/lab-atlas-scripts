"""Add a "Past and current institutions" section to every profile of a built Atlas page.

    python -X utf8 apply_past_institutions.py --page IN.html --out OUT.html [--drop-private] [--drop-internal]

Records resting only on directory entries marked Private or Internal carry vis: "private" / "internal" in the
page data; nothing on screen says so. A page to be shared needs both --drop flags, which leave them out of the file.

Data: past_institutions.json beside this script (made by clean_rules.py). One exact-once patch before
</body>; atlasdata is only read, so `pis` is never renumbered. A record is added only when the name at its
slot still matches. Names are written to the page with textContent, never as HTML.
"""
from __future__ import annotations

import argparse
import json
import re
import unicodedata
from pathlib import Path

ANCHOR = '</body>'
SCRIPT = r"""<script>/* ===== past institutions ===== */
(function pastInstitutions(){
  if(typeof openProfile !== 'function') return;
  let data = null;
  const LABELS = ['Degrees', 'Training', 'Positions', 'Also at'];
  const read = () => data || (data = JSON.parse(document.getElementById('atlaspast').textContent));
  const make = (tag, cls, text) => { const el = document.createElement(tag); if(cls) el.className = cls; if(text) el.textContent = text; return el; };
  function add(id){
    const sheet = document.getElementById('sheet');
    if(!sheet || !Object.prototype.hasOwnProperty.call(read(), id) || sheet.querySelector('.past-inst')) return;
    const box = make('div', 'past-inst'), list = make('dl', 'kvs');
    if(read()[id].slice(0, LABELS.length).some(l => l.length)) box.appendChild(make('div', 'sec', 'Past and current institutions'));
    read()[id].slice(0, LABELS.length).forEach((names, k) => {
      if(!names.length) return;
      const dd = make('dd');
      names.forEach(r => dd.appendChild(make('div', '', r.n)));
      list.append(make('dt', '', LABELS[k]), dd);
    });
    box.appendChild(list);
    // memberships and committee posts have their own heading
    const clubs = read()[id][LABELS.length];
    if(clubs.length){
      const names = make('div', 'past-societies');
      clubs.forEach(r => names.appendChild(make('div', '', r.n)));
      box.append(make('div', 'sec', 'Societies and committees'), names);
    }
    // right after the Appointments list; before the buttons if a layout has no such list
    const appts = [...sheet.querySelectorAll('.sec')].find(s => s.textContent.trim() === 'Appointments');
    let at = appts && appts.nextElementSibling;
    while(at && !at.matches('dl.kvs')) at = at.nextElementSibling;
    if(at) at.after(box);
    else { const acts = sheet.querySelector('.acts'); if(acts) acts.before(box); else sheet.appendChild(box); }
  }
  const base = openProfile;
  openProfile = function(id){ const out = base.apply(this, arguments); add(id); return out; };
})();
</script>
"""


def fold(name):
    text = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower()
    return ' '.join(re.findall(r'[a-z0-9]+', text))


def once(text, needle):
    if text.count(needle) != 1:
        raise SystemExit(f'expected exactly one {needle!r} in the page, found {text.count(needle)}')
    return text.index(needle)


def apply(page, records, drop=()):
    if 'id="atlaspast"' in page:
        raise SystemExit('page already has a past-institutions block')
    block = re.findall(r'<script[^>]*id="atlasdata"[^>]*>(.*?)</script>', page, re.S)
    if len(block) != 1:
        raise SystemExit(f'expected one atlasdata block, found {len(block)}')
    people = json.loads(block[0])['pis']
    once(page, 'function openProfile(id){')
    embedded, skipped = {}, []
    for slot, person in records.items():
        index = int(slot)
        if index >= len(people) or fold(people[index]['n']) != fold(person['name']):
            skipped.append(index)
            continue
        lists = [[r for r in person[kind] if r.get('vis') not in drop] for kind in ('degree', 'training', 'job', 'other', 'society')]
        if any(lists):
            embedded[slot] = lists
    # "<" is escaped so that no value can close the script element
    payload = json.dumps(embedded, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    at = once(page, ANCHOR)
    added = f'<script type="application/json" id="atlaspast">{payload}</script>\n{SCRIPT}'
    return page[:at] + added + page[at:], len(embedded), skipped


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--page', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--data', default=str(Path(__file__).with_name('past_institutions.json')))
    parser.add_argument('--drop-private', action='store_true', help='leave out records marked private')
    parser.add_argument('--drop-internal', action='store_true', help='leave out records marked internal')
    args = parser.parse_args(argv)
    drop = {mark for mark, on in (('private', args.drop_private), ('internal', args.drop_internal)) if on}
    if Path(args.page).resolve() == Path(args.out).resolve():
        raise SystemExit('--out must differ from --page')
    records = json.loads(Path(args.data).read_text(encoding='utf-8'))
    # bytes in, bytes out: line endings and any byte-order mark stay as they were
    page = Path(args.page).read_bytes().decode('utf-8')
    result, count, skipped = apply(page, records, drop)
    Path(args.out).write_bytes(result.encode('utf-8'))
    print(f'past institutions: {count} profiles, {len(skipped)} skipped (name at slot changed) {skipped[:20]}')


if __name__ == '__main__':
    main()
