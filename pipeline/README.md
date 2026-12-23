# pipeline/: offline data ingestion

Owned by **agent-data-pipeline**. The full specification is in `FEATURE_SPECS.md` (section 2).

- **Offline only.** Scrapers, parsers, classifiers and the embedder run on a maintainer's machine or in CI. The page
  never fetches anything at runtime.
- **Output.** Normalized JSON written into `src/data/` with the canonical writer (`pack.py`). `build.mjs` inlines it.
- **Dry runs.** `--dry-run` reports, per source, how many items it checked and how many would be added, updated,
  left unchanged, are stale, are dead links, or did not match. It writes nothing.

```bash
python3 -m pip install -r pipeline/requirements.txt
npm install --prefix pipeline/vectors                 # only for the vectors step

python3 pipeline/run_all.py --dry-run                 # every source, small samples
python3 pipeline/run_all.py --dry-run --only faculty --limit 0
python3 pipeline/run_all.py --only nih --apply        # writes pis[].nih, then validates
python3 pipeline/run_all.py --only classify,vectors,validate

python3 pipeline/pack.py roundtrip | validate | canon
python3 pipeline/vectors.py build [--dry-run] | verify --sample 200 | meta
python3 pipeline/classify.py check | evidence --ids 6031 | predict
```

| Path | What it does |
|---|---|
| `pack.py` | `$pack` unpack/pack (the exact inverse of `atlasUnpack`), the canonical JSON writer, the validator |
| `vectors.py`, `vectors/` | Meaning-search vectors (reconstructed recipe, verified) and the `atlasvec.meta.json` handoff |
| `classify.py` | Wet/dry consistency checks, structured evidence cards, a guarded refit report (wraps `ml/wetdry.py`) |
| `run_all.py` | The entry point |
| `common.py` | Cached, rate-limited HTTP; the `src/data` loader; diffs; reuse of `scripts/` functions |
| `sources/faculty.py` | Faculty directories: SOM directory API and the other schools' profile pages |
| `sources/pubmed.py` | NCBI E-utilities (wraps `scripts/pubmed/`) |
| `sources/nih.py` | NIH RePORTER (wraps `scripts/nih_reporter_verify.py`) |
| `sources/mentoring.py` | Symposium books, honors theses and GDBBS rosters (wraps `scripts/symposium_scrape.py` and `scripts/etd_honors.py`; reads the GDBBS faculty feed) |

Caches (`.cache/`) and staged results (`out/`) are gitignored. Respect the rate limits in `common.RATE`.
