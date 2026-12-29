"""Office locations from Emory Healthcare provider pages already saved by an earlier scrape.

    python scan_clinician_pages.py --page <Atlas page.html> --cache <saved page folders>

Makes no web requests. Only the page's own "Locations" section is read: the "Similar
providers" cards below it carry other people's addresses. Writes data/ehc_places.json.
"""
import argparse
import gzip
import html
import json
import pathlib
import re

from collect_labs import HERE, RULES, atlas_people, floor_in, name_index, name_key, room_in

SECTION = re.compile(r"<h2[^>]*>\s*Locations\s*</h2>(.*?)(?:Similar providers|<h2[^>]*>\s*Credentials)", re.S)


def lines_of(markup):
    markup = re.sub(r"<(script|style|svg)\b.*?</\1>", "", markup, flags=re.S)
    return [s for s in (html.unescape(x).strip() for x in re.sub(r"<[^>]+>", "\n", markup).split("\n")) if s]


def person_on(page):
    title = re.search(r"<title>(.*?)</title>", page, re.S)
    words = html.unescape(title.group(1)).split(",")[0].split() if title else []
    return name_key(words[0], words[-1]) if len(words) > 1 else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page", required=True)
    parser.add_argument("--cache", nargs="+", required=True, type=pathlib.Path)
    args = parser.parse_args()
    index = name_index(atlas_people(args.page))
    rows, pages = {}, 0
    for folder in args.cache:
        for path in folder.glob("*.json.gz"):
            with gzip.open(path, "rt", encoding="utf-8") as handle:
                record = json.load(handle)
            url, page = record.get("url", ""), record.get("text") or ""
            if "emoryhealthcare.org/providers/" not in url:
                continue
            pages += 1
            ids = index.get(person_on(page), [])
            section = SECTION.search(page)
            if len(ids) != 1 or not section:
                continue
            for line in lines_of(section.group(1)):
                matched = [key for key, rule in RULES if rule.search(line)]
                stated = re.sub(r"\bFl\.? (\d)", r"Floor \1", line)
                for building in matched:
                    row = rows.setdefault((ids[0], building), {"id": ids[0], "building": building, "floor": None,
                                                               "room": "", "date": record.get("fetched", ""), "source": url})
                    if len(matched) == 1 and row["floor"] is None:
                        row["floor"], row["room"] = floor_in(building, stated), room_in(building, stated)
    (HERE / "data" / "ehc_places.json").write_text(json.dumps(list(rows.values()), indent=1), encoding="utf-8")
    print(pages, "provider pages |", len(rows), "placements |", len({i for i, _ in rows}), "people |",
          sum(r["floor"] is not None for r in rows.values()), "with a floor")


if __name__ == "__main__":
    main()
