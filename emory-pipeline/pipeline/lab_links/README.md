# Lab-link finder

Part of the master scrape that finds lab websites for individual people. Code: this folder. Data: `../../data/lab_links/`.

    cd pipeline
    python -B -m lab_links --page atlas.html --out out/lab_links      # or: master.py --lab-links
    python -B lab_links/apply_lab_links.py --page atlas.html --out atlas_links.html

`apply` reads `data/lab_links/new_links.csv` (with evidence) and `data/lab_links/fix_list.csv` (earlier audit). Needs requests,
beautifulsoup4 and lxml for the finder; apply uses the standard library only.

Add a source: write a function in `sources.py` that yields `Candidate(person_id, url, source, label)` and
decorate it with `@source('name')`. Fetching, ownership rules and output are shared.

## State of the data (2026-12-29)
`data/lab_links/new_links.csv` is from the last complete run, cleaned (5 non-lab pages dropped, subpages collapsed).
Changes made after that run are in the code but have no completed full run: telling two same-name people
apart on profile pages (Winship, department bios) and trying free-site-builder links.
