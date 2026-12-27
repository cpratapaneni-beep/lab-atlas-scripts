"""Restore selected removal receipts into a NEW JSON file; never edit the ledger.

Usage: python pipeline/tools/restore_removals.py INPUT.json REMOVALS.jsonl OUTPUT.json --lines 1,3
Line numbers are one-based. Choose the exact removal events to undo.
"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lib.master_io import writable
from lib.removals import restore


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('ledger', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--lines', required=True)
    args = parser.parse_args()
    selected = [int(value) for value in args.lines.split(',')]
    ledger = [json.loads(line) for line in args.ledger.read_text(encoding='utf-8').split('\n') if line.strip()]
    if len(set(selected)) != len(selected) or any(value < 1 or value > len(ledger) for value in selected):
        parser.error('--lines requires distinct existing one-based ledger line numbers')
    data = json.loads(args.input.read_text(encoding='utf-8'))
    restored = restore(data, [ledger[value - 1] for value in selected])
    target = writable(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('x', encoding='utf-8') as handle:
        json.dump(restored, handle, ensure_ascii=False, indent=2)
        handle.write('\n')


if __name__ == '__main__':
    main()
