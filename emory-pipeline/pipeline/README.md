# pipeline

Publication, grant and profile collection code for the faculty atlas.

- `master.py` and `run.py` are the entry points.
- Copy `settings.example.toml` to `settings.local.toml` and fill in your own contact address.
- Install with `pip install -r requirements.txt`. Test with `python -m pytest --basetemp=<folder outside the repo>`.
- `identity_guard.py` fails a `master.py` run when a record looks like two people (on by default).
- `lab_links/` and `physician_profiles/` are add-on finders, each with its own apply script.

Not included: some local one-off collectors and example data, so sources that depend on those will not run from this copy.
