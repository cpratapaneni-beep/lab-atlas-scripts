# Campus research map

Flat street map of Emory buildings; click a building to open it as floors with the people placed there.
Code only: names and placements are written to `data/`, which is not for public repositories.

Run in this order (Python standard library only):

1. `python fetch_buildings.py` - building outlines and streets from OpenStreetMap (ODbL, credit shown on the page)
2. `python fetch_footprints.py` - one outline for each building in `buildings.py`
3. `python scan_affiliations.py` - Emory author addresses since 2023 from Europe PMC (a large download)
4. `python profiles.py --page <Atlas page> --directory <directory cache zips> --cache <saved page folders>`
5. `python collect_labs.py --page <Atlas page> --directory <directory cache zips>`
6. `python build_v164.py --page <Atlas page> --out <folder>` - writes `campus.html` and the Atlas with its button

Limits: people are matched by exact first and last name (or directory email) and are not hand-checked.
Floors are outlines, not room plans. Some floor counts are guesses and some outlines are plain squares.
