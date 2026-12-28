"""Author addresses on Emory works since 2023 from OpenAlex, which covers fields PubMed misses.

    python scrape_openalex.py

Reads the OpenAlex key from ~/.openalex_key and never prints it. Writes
data/cache/openalex_affiliations.jsonl.gz in the same shape as scan_affiliations.py.
"""
import gzip
import json
import pathlib
import time
import urllib.parse
import urllib.request

HERE = pathlib.Path(__file__).parent
OUT = HERE / "data" / "cache" / "openalex_affiliations.jsonl.gz"
EMORY = "I150468666"


def page(cursor, key):
    query = urllib.parse.urlencode({
        "filter": f"authorships.institutions.lineage:{EMORY},from_publication_date:2023-01-01",
        "select": "id,doi,publication_date,authorships", "per-page": 200, "cursor": cursor, "api_key": key})
    for attempt in range(5):
        try:
            request = urllib.request.Request("https://api.openalex.org/works?" + query, headers={"User-Agent": "LabAtlas"})
            with urllib.request.urlopen(request, timeout=90) as response:
                return json.load(response)
        except OSError as error:
            # The message carries no URL, so the key cannot reach the log.
            print("retry after", type(error).__name__, getattr(error, "code", ""), flush=True)
            time.sleep(10 * (attempt + 1))
    raise SystemExit("OpenAlex kept failing; nothing more was read")


def main():
    key = (pathlib.Path.home() / ".openalex_key").read_text(encoding="utf-8").strip()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    cursor, works, lines = "*", 0, 0
    partial = OUT.with_suffix(".part")
    with gzip.open(partial, "wt", encoding="utf-8") as out:
        while cursor:
            body = page(cursor, key)
            for work in body["results"]:
                works += 1
                for author in work.get("authorships", []):
                    words = (author.get("raw_author_name") or "").split()
                    if "," in (author.get("raw_author_name") or ""):
                        last, _, first = author["raw_author_name"].partition(",")
                        words = first.split() + last.split()
                    if len(words) < 2:
                        continue
                    for text in author.get("raw_affiliation_strings") or []:
                        out.write(json.dumps(["openalex", work.get("doi") or work["id"], work.get("publication_date", ""),
                                              words[0], words[-1], text]) + "\n")
                        lines += 1
            cursor = body["meta"].get("next_cursor") if body["results"] else None
            if works % 5000 < 200:
                print(works, "of", body["meta"].get("count"), "works |", lines, "addresses", flush=True)
            time.sleep(0.2)
    partial.replace(OUT)
    print("done", works, "works |", lines, "addresses")


if __name__ == "__main__":
    main()
