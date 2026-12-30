"""Read JSON script blocks and JSON sidecars without executing page code."""
from __future__ import annotations

import json
import re
from html.parser import HTMLParser
from pathlib import Path


class ScriptBlocks(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.active = None
        self.parts = []
        self.blocks = {}
        self.external = {}

    def handle_starttag(self, tag, attrs):
        if tag != 'script':
            return
        attributes = dict(attrs)
        identity = attributes.get('id')
        if not identity or attributes.get('type') != 'application/json':
            return
        if identity in self.blocks or identity in self.external:
            raise ValueError(f'Duplicate JSON script id: {identity}')
        if attributes.get('src'):
            self.external[identity] = attributes['src']
        else:
            self.active = identity
            self.parts = []

    def handle_data(self, data):
        if self.active is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'script' and self.active is not None:
            payload = ''.join(self.parts).strip()
            if not payload:
                raise ValueError(f'Empty JSON script: {self.active}; configure its sidecar explicitly')
            self.blocks[self.active] = json.loads(payload)
            self.active = None


def read_page(path, sidecars=None):
    target = Path(path).resolve()
    parser = ScriptBlocks()
    with target.open(encoding='utf-8-sig') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), ''):
            parser.feed(chunk)
    parser.close()
    if parser.active is not None:
        raise ValueError(f'Unclosed JSON script: {parser.active}')
    blocks = dict(parser.blocks)
    for identity, relative in parser.external.items():
        if re.match(r'^[a-z]+:', relative, re.I) or relative.startswith('//'):
            raise ValueError(f'Network sidecar forbidden: {identity}')
        blocks[identity] = json.loads((target.parent / relative).read_text(encoding='utf-8-sig'))
    for identity, filename in (sidecars or {}).items():
        blocks[identity] = json.loads(Path(filename).read_text(encoding='utf-8-sig'))
    atlas = blocks.get('atlasdata')
    if not isinstance(atlas, dict) or not isinstance(atlas.get('pis'), list):
        raise ValueError(f'Missing atlasdata.pis in {target}')
    return blocks


def slot_records(blocks, name):
    """Per-slot side block (e.g. atlaslinks.people), checked to be parallel to atlasdata.pis."""
    block = blocks.get(name)
    if block is None:
        return None
    records = block.get('people') if isinstance(block, dict) else None
    if not isinstance(records, list):
        raise ValueError(f'{name}.people must be a list parallel to atlasdata.pis')
    if len(records) != len(blocks['atlasdata']['pis']):
        raise ValueError(f'{name}.people has {len(records)} slots but atlasdata.pis has '
                         f'{len(blocks["atlasdata"]["pis"])}; refusing to pair records by position')
    return records


def people(blocks):
    """Explicit id wins; legacy Atlas array slots are stable person IDs, never names."""
    result = []
    seen = set()
    for index, person in enumerate(blocks['atlasdata']['pis']):
        identity = str(person.get('id', index))
        if identity in seen:
            raise ValueError(f'Duplicate Atlas person ID: {identity}')
        seen.add(identity)
        if person.get('mg') is not None:
            continue  # v118+: merged-away duplicate slot; its emails live on the winner
        aliases = [e for e in person.get('email_aliases', []) if e]
        # 'slot' = position in atlasdata.pis; per-person side blocks (atlaslinks,
        # atlasphys) are indexed by it, never by position in this filtered roster.
        result.append({**person, 'record_id': identity, 'slot': index, 'email': person.get('e', ''),
                       'emails': [person.get('e', '')] + aliases if aliases else person.get('emails')})
    return result
