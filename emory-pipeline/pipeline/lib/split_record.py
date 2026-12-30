"""Split one Atlas record into two people without leaving anything behind.

Every populated field must be assigned; an unlisted field stops the split. Classification is
cleared on both halves and every collector passed in is run for both.
"""
from __future__ import annotations

import copy

CLASSIFICATION = ('l', 'c', 'cf', 'cr', 'ev')
IDENTITY = ('n',)
EMPTY = (None, '', [], {})
PENDING = 'record split: awaiting classification'


def holders(blocks, index):
    """{field: value} for everything the page holds about one record."""
    key = str(index)
    out = {k: v for k, v in blocks['atlasdata']['pis'][index].items() if k not in CLASSIFICATION + IDENTITY}
    for block, prefix in (('atlaslinks', 'links'), ('atlasphys', 'phys')):
        entries = (blocks.get(block) or {}).get('people') or []
        if index < len(entries):
            out.update({f'{prefix}.{k}': v for k, v in (entries[index] or {}).items()})
    out['past'] = (blocks.get('atlaspast') or {}).get(key)
    out['keywords'] = ((blocks.get('atlaskw') or {}).get('people') or {}).get(key)
    out['mentoring'] = ((blocks.get('surehist') or {}).get('pis') or {}).get(key)
    return {k: v for k, v in out.items() if v not in EMPTY}


def split_record(blocks, index, plan, collectors=()):
    """plan: field -> 'keep' | 'new' | 'both' | 'drop' | {'keep': value, 'new': value}. Returns (blocks, new index)."""
    blocks = copy.deepcopy(blocks)
    held = holders(blocks, index)
    missing = sorted(set(held) - set(plan))
    if missing:
        raise ValueError(f'split of record {index} leaves fields unassigned: {", ".join(missing)}')
    halves = ({}, {})
    for field, choice in plan.items():
        if isinstance(choice, dict):
            values = choice.get('keep'), choice.get('new')
        elif choice in ('keep', 'new', 'both', 'drop'):
            values = (held.get(field) if choice in ('keep', 'both') else None,
                      held.get(field) if choice in ('new', 'both') else None)
        else:
            raise ValueError(f'unknown choice for {field}: {choice!r}')
        for half, value in zip(halves, values):
            if value not in EMPTY:
                half[field] = copy.deepcopy(value)
    if not halves[0].get('e') or not halves[1].get('e') or halves[0]['e'] == halves[1]['e']:
        raise ValueError('a split needs two different work emails')

    people = blocks['atlasdata']['pis']
    new = len(people)
    name = people[index]['n']
    for block in ('atlaslinks', 'atlasphys'):
        if block in blocks:
            blocks[block]['people'] += [None] * (new + 1 - len(blocks[block]['people']))
    people.append({})
    for slot, half in zip((index, new), halves):
        person = {'n': name, 'l': 0, 'c': None, 'cf': None, 'ev': {'why_unclassified': PENDING}}
        side = {'links': {}, 'phys': {}}
        for field, value in half.items():
            prefix, _, key = field.partition('.')
            if key and prefix in side:
                side[prefix][key] = value
            elif field not in ('past', 'keywords', 'mentoring'):
                person[field] = value
        people[slot] = person
        for block, prefix in (('atlaslinks', 'links'), ('atlasphys', 'phys')):
            if block in blocks:
                blocks[block]['people'][slot] = side[prefix] or None
        for block, field, table in (('atlaspast', 'past', blocks.get('atlaspast')),
                                    ('atlaskw', 'keywords', (blocks.get('atlaskw') or {}).get('people')),
                                    ('surehist', 'mentoring', (blocks.get('surehist') or {}).get('pis'))):
            if table is None:
                if field in half:
                    raise ValueError(f'page has no {block} block for {field}')
                continue
            table.pop(str(slot), None)
            if field in half:
                table[str(slot)] = half[field]
    for collect in collectors:
        for slot in (index, new):
            collect(blocks, slot)
    return blocks, new
