#!/usr/bin/env python3
"""Isolated collector worker. Execute only after a reviewed master plan."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from lib.master_io import writable, write_rows
from lib.source_jobs import JOBS


def main():
    request = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    directory = writable(request['directory'])
    directory.mkdir(parents=True, exist_ok=True)
    rows = JOBS[request['source']](request)
    write_rows(directory / 'result.jsonl', rows)
    print(f'{request["source"]}: {len(rows)} raw records', flush=True)


if __name__ == '__main__':
    main()
