"""Practice addresses for Atlas people from the public US provider registry (NPPES).

    python scrape_npi.py --page <Atlas page.html>

A record is used only when the Atlas name is unique, the registry has exactly one Georgia
person with that first and last name and a campus address, and the address is one of the
buildings in buildings.py. Every answer is cached, so a stopped run carries on.
Writes data/npi_places.json.
"""
import argparse
import concurrent.futures
import gzip
import hashlib
import json
import time
import urllib.parse
import urllib.request

from collect_labs import HERE, RULES, atlas_people, floor_in, fold, name_index, room_in

API = "https://npiregistry.cms.hhs.gov/api/?"
CACHE = HERE / "data" / "cache" / "npi"


def ask(first, last):
    query = urllib.parse.urlencode({"version": "2.1", "enumeration_type": "NPI-1", "state": "GA",
                                    "first_name": first, "last_name": last, "limit": 50})
    saved = CACHE / (hashlib.sha1(query.encode()).hexdigest() + ".json.gz")
    if saved.exists():
        with gzip.open(saved, "rt", encoding="utf-8") as handle:
            return json.load(handle)
    for attempt in range(4):
        time.sleep(0.5 + attempt * 5)
        try:
            request = urllib.request.Request(API + query, headers={"User-Agent": "LabAtlas"})
            with urllib.request.urlopen(request, timeout=40) as response:
                body = json.load(response)
        except (OSError, ValueError):
            continue
        with gzip.open(saved, "wt", encoding="utf-8") as handle:
            json.dump(body, handle)
        return body
    return None


def places_for(person_id, first, last):
    body = ask(first, last)
    if body is None:
        return None
    hits = []
    for record in body.get("results", []):
        basic = record.get("basic", {})
        if fold(basic.get("first_name", "")).split()[:1] != [first] or fold(basic.get("last_name", "")).split()[-1:] != [last]:
            continue
        found = []
        for address in record.get("addresses", []) + record.get("practiceLocations", []):
            if address.get("address_purpose") == "MAILING":
                continue
            line = ", ".join(filter(None, (address.get("address_1"), address.get("address_2"))))
            matched = [key for key, rule in RULES if rule.search(line)]
            found += [(key, line, len(matched) == 1) for key in matched]
        if found:
            hits.append((record, found))
    if len(hits) != 1:
        return []
    record, found = hits[0]
    specialty = next((t.get("desc", "") for t in record.get("taxonomies", []) if t.get("primary")), "")
    rows = {}
    for building, line, single in found:
        rows[building] = {"id": person_id, "building": building, "floor": floor_in(building, line) if single else None,
                          "room": room_in(building, line) if single else "", "date": record["basic"].get("last_updated", ""),
                          "specialty": specialty,
                          "source": "https://npiregistry.cms.hhs.gov/provider-view/%s" % record["number"]}
    return list(rows.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page", required=True)
    args = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    names = [(ids[0], *key) for key, ids in name_index(atlas_people(args.page)).items()
             if len(ids) == 1 and len(key[0]) > 1]
    rows, failed = [], 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for count, result in enumerate(pool.map(lambda item: places_for(*item), names), 1):
            failed += result is None
            rows += result or []
            if count % 250 == 0:
                print(count, "of", len(names), "| placements", len(rows), "| failed", failed, flush=True)
    (HERE / "data" / "npi_places.json").write_text(json.dumps(rows, indent=1), encoding="utf-8")
    print("done", len(names), "names |", len(rows), "placements |", len({r["id"] for r in rows}), "people | failed", failed)


if __name__ == "__main__":
    main()
