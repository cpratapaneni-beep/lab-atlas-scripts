#!/usr/bin/env python3
"""Offline refresh of the atlas data: one entry point for every source.

    python3 pipeline/run_all.py --dry-run                      # every source, report only, writes nothing
    python3 pipeline/run_all.py --dry-run --only faculty --limit 40
    python3 pipeline/run_all.py --only nih                     # stage pipeline/out/nih.json
    python3 pipeline/run_all.py --only nih --apply             # ...and write it into src/data (validated)
    python3 pipeline/run_all.py --only vectors                 # rebuild atlasvec.b64 + atlasvec.meta.json

Sources (pipeline/sources/*.py, each `run(atlas, http, limit, ids) -> (Diff, staged)`):
  faculty    Emory faculty directories (9 institutions): profile health, title, department, bio, emeritus, lab links
  pubmed     NCBI E-utilities: verified papers, recency, co-authorship (wraps scripts/pubmed/)
  nih        NIH RePORTER: active / recently ended awards (wraps scripts/nih_reporter_verify.py)
  mentoring  symposium books, honors theses, GDBBS rosters (wraps the three scrapers in scripts/)
Steps:
  classify   wet/dry/hybrid with evidence (pipeline/classify.py, wraps ml/wetdry.py); report-only here
  vectors    meaning-search vectors (pipeline/vectors.py)
  validate   pipeline/pack.py validate (always run last when anything was applied)

--dry-run prints, per source, how many investigators/items were checked and how many would be added, updated,
left unchanged, are stale (on file but no longer true at the source), are dead links, or could not be matched.
Every HTTP response is cached under pipeline/.cache/http, so reruns are free and interrupted runs resume;
--offline uses the cache only. Rate limits: NCBI 3 req/s, RePORTER ~1 req/s, Emory sites ~1 req/s.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "sources"))

import pack  # noqa: E402
from common import Atlas, Http, write_staging  # noqa: E402

SOURCES = ["faculty", "pubmed", "nih", "mentoring"]
STEPS = ["classify", "vectors", "validate"]
DEFAULT_LIMIT = {"faculty": 40, "pubmed": 25, "mentoring": 30}


def apply_nih(atlas: Atlas, staged: dict) -> str:
    """Replace pis[].nih with the staged RePORTER awards, and m (active dollars), a (active awards) and gx (per-award
    record) with the verified layer. People with none lose the fields. `gn`, the older grant titles, stays: search reads it."""
    U = atlas.D
    rows = {int(k): v for k, v in staged["rows"].items()}
    n = 0
    for i, p in enumerate(U["pis"]):
        new = rows.get(i)
        if new:
            n += p.get("nih") != new
            p["nih"] = new
        elif "nih" in p:
            del p["nih"]
            n += 1
        v = staged["people"].get(i) or staged["people"].get(str(i))
        for k in ("m", "a", "gx"):
            p.pop(k, None)
        if v:
            p["m"], p["a"], p["gx"] = v["m"], len(v["gx"]), v["gx"]
    U["nih"] = staged["layer"]
    atlas.write("atlasdata", U)
    return f"pis[].nih rewritten for {n} investigators; m, a and gx set for {len(staged['people'])}"


APPLY = {"nih": apply_nih}


def print_table(rows):
    cols = ["checked", "added", "updated", "unchanged", "stale", "dead", "unmatched", "errors"]
    print("\n%-10s " % "source" + " ".join("%9s" % c for c in cols))
    for name, d in rows:
        r = d.row()
        print("%-10s " % name + " ".join("%9d" % r[c] for c in cols))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="report counts vs src/data; write nothing")
    ap.add_argument("--only", action="append", help="source or step (repeatable, or comma-separated)")
    ap.add_argument("--limit", type=int, help="sample size for per-person sources (default: a small sample; "
                                               "0 = everyone)")
    ap.add_argument("--ids", help="comma-separated investigator ids instead of a sample")
    ap.add_argument("--apply", action="store_true", help="write staged results into src/data where supported")
    ap.add_argument("--offline", action="store_true", help="use cached responses only")
    ap.add_argument("--refresh", action="store_true", help="ignore the cache and fetch again")
    ap.add_argument("--today", help="YYYY-MM-DD for active/ended decisions (default: today)")
    ap.add_argument("--data-dir", default=str(pack.DATA_DIR))
    ap.add_argument("--examples", action="store_true", help="print example rows for each count")
    a = ap.parse_args(argv)
    only = [x for o in (a.only or []) for x in o.split(",") if x] or SOURCES
    bad = [x for x in only if x not in SOURCES + STEPS]
    if bad:
        ap.error(f"unknown source/step {bad}; choose from {SOURCES + STEPS}")
    atlas = Atlas(Path(a.data_dir))
    http = Http(offline=a.offline, refresh=a.refresh)
    results, report = [], {"generated": time.strftime("%Y-%m-%d %H:%M"), "dry_run": a.dry_run, "sources": {}}
    for name in [x for x in only if x in SOURCES]:
        mod = __import__(name)
        limit = a.limit if a.limit is not None else DEFAULT_LIMIT.get(name)
        t0 = time.time()
        print(f"[{name}] running (limit={limit or 'all'}) ...", file=sys.stderr)
        diff, staged = mod.run(atlas, http, limit=limit or None, ids=a.ids, today=a.today)
        diff.notes.append(f"{time.time() - t0:.0f}s")
        results.append((name, diff))
        report["sources"][name] = diff.as_dict()
        if not a.dry_run:
            f = write_staging(name, staged)
            print(f"[{name}] staged {f}", file=sys.stderr)
            if a.apply:
                if name in APPLY:
                    print(f"[{name}] applied: {APPLY[name](atlas, staged)}", file=sys.stderr)
                else:
                    print(f"[{name}] no automatic apply; review {f} (see FEATURE_SPECS.md)", file=sys.stderr)
    if results:
        print_table(results)
        for name, d in results:
            for n in d.notes:
                print(f"  {name}: {n}")
            if a.examples:
                for k, ex in d.examples.items():
                    for e in ex:
                        print(f"    {name}.{k}: {e}")
    py = sys.executable
    if "classify" in only:
        subprocess.run([py, str(HERE / "classify.py"), "check", "--data-dir", a.data_dir], check=False)
    if "vectors" in only:
        cmd = [py, str(HERE / "vectors.py"), "--data-dir", a.data_dir, "build"] + (["--dry-run"] if a.dry_run else [])
        subprocess.run(cmd, check=False)
    if "validate" in only or (a.apply and not a.dry_run):
        rc = subprocess.run([py, str(HERE / "pack.py"), "validate", "--data-dir", a.data_dir]).returncode
        if rc:
            return rc
    if not a.dry_run and results:
        write_staging("run_report", report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
