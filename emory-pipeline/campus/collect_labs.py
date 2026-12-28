"""Place Atlas people in campus buildings from sources that each keep a link to check.

1. Addresses on their own papers since 2023 (run scan_affiliations.py first).
2. Office addresses in saved School of Medicine directory records (optional).

    python collect_labs.py --page <Atlas page.html> [--directory som_api_cache_0*.zip]

3. If their scrapers have been run: OpenAlex author addresses (scrape_openalex.py), the
   provider registry (scrape_npi.py) and saved clinician pages (scan_clinician_pages.py).

Writes data/labs.json, with each person's title and department as the reason they are there.
A paper author is linked only when the full first and last name
match exactly one Atlas person; a directory record only when the email or the name does.
A room or suite number is kept when the address states one for that single building.
"""
import argparse
import collections
import datetime
import gzip
import json
import pathlib
import re
import unicodedata
import urllib.parse
import zipfile

from buildings import ROWS

HERE = pathlib.Path(__file__).parent
SINCE = 2023
RULES = [(row[0], re.compile(row[4], re.I)) for row in ROWS]
MAX_FLOOR = 12


def fold(text):
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]+", " ", text).strip()


def atlas_people(page_path):
    page = pathlib.Path(page_path).read_text(encoding="utf-8")
    found = re.search(r'<script[^>]*id="atlasdata"[^>]*>(.*?)</script>', page, re.S)
    if found is None:
        raise SystemExit("atlasdata block not found")
    return json.loads(found.group(1))["pis"]


def atlas_roles(page_path, people):
    """Title, departments and number of NIH grants, as the Atlas already records them."""
    page = pathlib.Path(page_path).read_text(encoding="utf-8")
    departments = json.loads(re.search(r'<script[^>]*id="atlasdata"[^>]*>(.*?)</script>', page, re.S).group(1))["depts"]
    roles = []
    for person in people:
        parts = [person.get("ttl") or person.get("designation") or ""]
        parts.append(", ".join(departments[i]["n"] for i in person.get("d") or []))
        grants = len(person.get("gx") or [])
        parts.append(f"{grants} NIH grant{'s' * (grants > 1)}" if grants else "")
        roles.append(". ".join(x for x in parts if x))
    return roles


def name_key(first, last):
    first, last = fold(first).split(), fold(last).split()
    if not first or not last or len(first[0]) < 2:
        return None
    return first[0], last[-1]


def name_index(people):
    index = {}
    for person_id, person in enumerate(people):
        parts = fold(re.sub(r'"[^"]*"|\([^)]*\)', " ", person.get("n", "").split(",")[0])).split()
        if len(parts) >= 2:
            index.setdefault((parts[0], parts[-1]), []).append(person_id)
    return index


def email_index(people):
    index = {}
    for person_id, person in enumerate(people):
        value = person.get("e") or []
        for address in value if isinstance(value, list) else [value]:
            if isinstance(address, str) and "@" in address:
                index.setdefault(address.strip().lower(), set()).add(person_id)
    return index


def floor_in(building, text):
    """A floor number, only when the address clearly states a floor or room."""
    if building == "hsrb2":
        room = re.search(r"\b([NSG])[- ]?(\d)\d\d[A-Z]?\b(?! ?Haygood)", text)
        if room:
            return -int(room.group(2)) if room.group(1) == "G" else int(room.group(2))
    named = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)[ -]Floor|\bFloor (\d{1,2})\b", text, re.I)
    if named:
        floor = int(named.group(1) or named.group(2))
    else:
        room = re.search(r"\b(?:Suite|Ste\.?|Room|Rm\.?)\s*#?\s*[A-Z]?-?(\d{3,4})[A-Z]?\b", text, re.I)
        if room is None:
            return None
        floor = int(room.group(1)[:-2])
    return floor if 1 <= floor <= MAX_FLOOR else None


# Animal and high-containment space is not mapped room by room.
NO_ROOMS = {"primate"}


def room_in(building, text):
    """The room or suite number as written, such as S440 or 5001."""
    if building in NO_ROOMS:
        return ""
    if building == "hsrb2":
        tower = re.search(r"\b([NSG])[- ]?(\d{3})[A-Z]?\b(?! ?Haygood)", text)
        if tower:
            return tower.group(1) + tower.group(2)
    found = re.search(r"\b(?:Suite|Ste\.?|Room|Rm\.?)\s*#?\s*([A-Z]?-?\d{3,4}[A-Z]?)\b", text, re.I)
    return found.group(1).upper() if found else ""


class Places:
    def __init__(self, people):
        self.people = people
        self.seen = {}

    def add(self, person_id, building, floor, date, source, kind, ref, room=""):
        slot = self.seen.get((person_id, building))
        if slot is None:
            slot = self.seen[(person_id, building)] = {
                "id": person_id, "name": self.people[person_id]["n"], "building": building,
                "floor": None, "floors": collections.Counter(), "rooms": collections.Counter(), "date": "", "source": "",
                "from": "", "papers": set()}
        if floor is not None:
            slot["floors"][floor] += 1
            if room:
                slot["rooms"][(floor, room)] += 1
        if kind == "paper":
            slot["papers"].add(ref)
        # Directory and profile pages describe today; they outrank any paper. Newest paper otherwise.
        rank = {"": 0, "paper": 1, "registry": 2, "clinic": 3, "profile": 4, "directory": 5}
        if rank[kind] > rank[slot["from"]] or (kind == slot["from"] and date >= slot["date"]):
            slot.update(date=date, source=source, **{"from": kind})

    def rows(self):
        out = []
        for slot in self.seen.values():
            floors = slot.pop("floors")
            slot["floor"] = floors.most_common(1)[0][0] if floors else None
            rooms = slot.pop("rooms")
            slot["room"] = next((room for (floor, room), _ in rooms.most_common() if floor == slot["floor"]), "")
            slot["papers"] = len(slot["papers"])
            out.append(slot)
        return sorted(out, key=lambda row: (row["building"], row["name"]))


def from_papers(places, index):
    folder = HERE / "data" / "cache"
    for cache in (folder / "affiliations.jsonl.gz", folder / "openalex_affiliations.jsonl.gz"):
        if cache.exists():
            from_cache(places, index, cache)


def from_cache(places, index, cache):
    with gzip.open(cache, "rt", encoding="utf-8") as lines:
        for line in lines:
            source, article, date, first, last, text = json.loads(line)
            matched = [key for key, rule in RULES if rule.search(text)]
            key = name_key(first, last)
            ids = index.get(key, []) if key else []
            if not matched or len(ids) != 1:
                continue
            link = article if source == "openalex" else "https://europepmc.org/article/%s/%s" % (source, article)
            for building in matched:
                # With several addresses in one line, a room cannot be tied to a building.
                floor = floor_in(building, text) if len(matched) == 1 else None
                room = room_in(building, text) if len(matched) == 1 else ""
                places.add(ids[0], building, floor, date, link, "paper", article, room)


def directory_users(archives):
    for archive in archives:
        with zipfile.ZipFile(archive) as bundle:
            for name in bundle.namelist():
                record = json.loads(bundle.read(name))
                if not re.search(r"/api/user/[^/?]+(\?|$)", record.get("url", "")):
                    continue
                body = json.loads(record.get("body") or "null")
                yield from body if isinstance(body, list) else [body] if body else []


def from_directory(places, index, emails, archives):
    today = datetime.date.today().isoformat()
    for user in directory_users(archives):
        addresses = (user.get("userRecord") or {}).get("userAddresses") or []
        ids = list(emails.get((user.get("eMail") or "").strip().lower(), []))
        if len(ids) != 1:
            key = name_key(user.get("firstName") or "", user.get("lastName") or "")
            ids = index.get(key, []) if key else []
        if len(ids) != 1:
            continue
        link = "https://med.emory.edu/directory/profile/?u=" + urllib.parse.quote(user.get("userName") or "")
        for address in addresses:
            if address.get("privacyLevel") == "Private":
                continue
            text = ", ".join(str(address.get(k) or "") for k in ("subOrganization", "name", "street"))
            matched = [key for key, rule in RULES if rule.search(text)]
            for building in matched:
                floor = floor_in(building, text) if len(matched) == 1 else None
                room = room_in(building, text) if len(matched) == 1 else ""
                places.add(ids[0], building, floor, today, link, "directory", None, room)


def from_profiles(places):
    """Buildings named on a person's own profile or lab page (written by profiles.py)."""
    saved = HERE / "data" / "profile_places.json"
    if not saved.exists():
        return
    today = datetime.date.today().isoformat()
    for row in json.loads(saved.read_text(encoding="utf-8")):
        room = room_in(row["building"], row.get("line", "")) if row["floor"] is not None else ""
        places.add(row["id"], row["building"], row["floor"], today, row["source"], "profile", None, room)


def from_scrape(places, name, kind):
    """Rows written by scrape_npi.py or scan_clinician_pages.py."""
    saved = HERE / "data" / name
    if not saved.exists():
        return
    for row in json.loads(saved.read_text(encoding="utf-8")):
        places.add(row["id"], row["building"], row["floor"], row["date"], row["source"], kind, None, row["room"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page", required=True)
    parser.add_argument("--directory", nargs="*", default=[])
    args = parser.parse_args()
    people = atlas_people(args.page)
    places = Places(people)
    index = name_index(people)
    from_papers(places, index)
    from_scrape(places, "npi_places.json", "registry")
    from_scrape(places, "ehc_places.json", "clinic")
    from_profiles(places)
    from_directory(places, index, email_index(people), args.directory)
    labs = places.rows()
    roles = atlas_roles(args.page, people)
    for row in labs:
        row["role"] = roles[row["id"]]
    placed = {row["id"] for row in labs}
    out = {"checked": datetime.date.today().isoformat(), "since": SINCE, "labs": labs,
           "people_in_atlas": len(people), "people_placed": len(placed)}
    (HERE / "data" / "labs.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    for row in ROWS:
        here = [lab for lab in labs if lab["building"] == row[0]]
        print(f"{len(here):5} {sum(lab['floor'] is not None for lab in here):4} with floor  {row[1]}")
    print("placed", len(placed), "of", len(people), "| directory entries",
          sum(row["from"] == "directory" for row in labs))


if __name__ == "__main__":
    main()
