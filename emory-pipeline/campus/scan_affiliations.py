"""Save every Emory author address on Europe PMC since 2023 (public API).

Writes data/cache/affiliations.jsonl.gz, one line per (article, author, address):
[source, id, date, first name, last name, address]. Re-run to refresh.
"""
import gzip
import json
import pathlib
import time
import urllib.parse
import urllib.request

HERE = pathlib.Path(__file__).parent
API = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
QUERY = 'AFF:"Emory" AND (FIRST_PDATE:[2023-01-01 TO 2030-12-31])'
OUT = HERE / "data" / "cache" / "affiliations.jsonl.gz"


def fetch(cursor):
    params = {"query": QUERY, "format": "json", "resultType": "core", "pageSize": 1000, "cursorMark": cursor}
    request = urllib.request.Request(API + "?" + urllib.parse.urlencode(params),
                                     headers={"User-Agent": "LabAtlas/1.0"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                return json.load(response)
        except (OSError, ValueError):
            if attempt == 4:
                raise
            time.sleep(10 * (attempt + 1))


def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    part = OUT.with_suffix(".part")
    cursor, articles, rows = "*", 0, 0
    with gzip.open(part, "wt", encoding="utf-8") as out:
        while True:
            data = fetch(cursor)
            results = data.get("resultList", {}).get("result", [])
            for article in results:
                for author in article.get("authorList", {}).get("author", []):
                    details = author.get("authorAffiliationDetailsList", {}).get("authorAffiliation", [])
                    for detail in details:
                        text = detail.get("affiliation", "")
                        # A very long string is usually every author's address pasted together.
                        if "emory" not in text.lower() or len(text) > 600:
                            continue
                        out.write(json.dumps([article.get("source"), article.get("id"),
                                              article.get("firstPublicationDate", ""),
                                              author.get("firstName", ""), author.get("lastName", ""), text]) + "\n")
                        rows += 1
            articles += len(results)
            print(articles, "of", data.get("hitCount"), "articles,", rows, "addresses", flush=True)
            following = data.get("nextCursorMark")
            if not results or not following or following == cursor:
                break
            cursor = following
    part.replace(OUT)


if __name__ == "__main__":
    main()
