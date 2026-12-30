# emory-pipeline

Publication, grant and profile collection code for a faculty atlas (code only: no data, rosters, pages or keys).

- `pipeline/` collectors and the master scrape (`master.py`, `run.py`), identity guard, lab-link and physician finders.
- `campus/` campus research map builder.
- `page-patches/` scripts that change a built page. They need data files that are not published.

Copy `pipeline/settings.example.toml` to `pipeline/settings.local.toml` and add your own contact address.
Install with `pip install -r pipeline/requirements.txt`. Run tests with
`python -m pytest --basetemp=<folder outside the repository>` from `pipeline/`.

Not included: some local one-off collectors, example data and some tests.
