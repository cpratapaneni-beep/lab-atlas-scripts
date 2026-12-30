#!/usr/bin/env python3
"""Fill the wet/dry setting of records the atlas had left unclassified.

  python apply_lab_setting.py --page IN.html --out OUT.html [--changes lab_setting_changes.json] [--undo]

The changes file lists, per person id (position in pis), the new setting fields
with their evidence and the old values. Only l, c, cf, cf0, cap and ev of those
records are rewritten, inside <script id="atlasdata">; every other byte of the
page is kept. A record is patched only if its name hash and its current values
match the list, otherwise nothing is written. Standard library only.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

FIELDS = ("l", "c", "cf", "cf0", "cap", "ev")
DECODER = json.JSONDecoder()


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def name_hash(name):
    return hashlib.sha256(name.encode("utf-8")).hexdigest()[:16]


def members(text, start):
    """(key, key start, value start, value end) for each member of the object at `start`."""
    if text[start] != "{":
        raise ValueError("expected an object at %d" % start)
    at = start + 1
    while text[at] != "}":
        key_at = at
        key, at = DECODER.raw_decode(text, at)
        if text[at] != ":":
            raise ValueError("expected ':' at %d" % at)
        value_at = at + 1
        _, end = DECODER.raw_decode(text, value_at)
        yield key, key_at, value_at, end
        at = end + 1 if text[end] == "," else end


def record_spans(block):
    """Start and end of every record in the pis array."""
    found = [m for m in members(block, 0) if m[0] == "pis"]
    if len(found) != 1:
        raise ValueError("atlasdata must hold exactly one pis array")
    at = found[0][2] + 1
    spans = []
    while block[at] != "]":
        _, end = DECODER.raw_decode(block, at)
        spans.append((at, end))
        at = end + 1 if block[end] == "," else end
    return spans


def patch_record(text, want, have, person):
    """Rewrite the setting fields of one record's JSON text from `have` to `want`."""
    record = json.loads(text)
    current = {k: record[k] for k in FIELDS if k in record}
    if current != have:
        raise ValueError("record %s no longer holds the values the list was made from" % person)
    edits = []
    seen = set()
    for key, key_at, value_at, end in members(text, 0):
        if key not in FIELDS:
            continue
        seen.add(key)
        if key not in want:
            # drop the member together with the comma before it
            edits.append((key_at - 1, end, ""))
        elif want[key] != have[key]:
            edits.append((value_at, end, dumps(want[key])))
    added = "".join(',"%s":%s' % (k, dumps(want[k])) for k in FIELDS if k in want and k not in seen)
    if added:
        edits.append((len(text) - 1, len(text) - 1, added))
    for start, end, new in sorted(edits, reverse=True):
        text = text[:start] + new + text[end:]
    return text


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--page", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--changes", default=str(Path(__file__).with_name("lab_setting_changes.json")))
    ap.add_argument("--undo", action="store_true", help="put the old values back")
    a = ap.parse_args()

    with open(a.page, encoding="utf-8", newline="") as f:
        page = f.read()
    opening = list(re.finditer(r'<script[^>]*id="atlasdata"[^>]*>', page))
    if len(opening) != 1:
        sys.exit("expected exactly one atlasdata block, found %d" % len(opening))
    start = opening[0].end()
    end = page.find("</script>", start)
    if end < 0:
        sys.exit("atlasdata block is not closed")
    block = page[start:end]
    lead = len(block) - len(block.lstrip())
    spans = record_spans(block[lead:])
    changes = json.loads(Path(a.changes).read_text(encoding="utf-8"))["changes"]

    pieces, done = [], 0
    for change in sorted(changes, key=lambda c: c["id"]):
        person = change["id"]
        if not 0 <= person < len(spans):
            sys.exit("no record %s on this page" % person)
        s, e = (x + lead for x in spans[person])
        if s < done:
            sys.exit("record %s is listed twice" % person)
        text = block[s:e]
        if name_hash(json.loads(text)["n"]) != change["name_sha"]:
            sys.exit("record %s is a different person on this page" % person)
        want, have = (change["old"], change["new"]) if a.undo else (change["new"], change["old"])
        pieces.append(block[done:s])
        pieces.append(patch_record(text, want, have, person))
        done = e
    pieces.append(block[done:])

    with open(a.out, "w", encoding="utf-8", newline="") as f:
        f.write(page[:start] + "".join(pieces) + page[end:])
    print("%s %d records -> %s" % ("restored" if a.undo else "set", len(changes), a.out))


if __name__ == "__main__":
    main()
