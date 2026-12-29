"""List the PIs in the Atlas and look for a building on their own profile and lab pages.

    python profiles.py --page <Atlas page.html> --directory som_api_cache_0*.zip --cache <dirs...>

A PI here is anyone with a grant or a lab website on the Atlas, or a professor title on the
Atlas or in the directory. Pages already saved by earlier scrapers (--cache, read only) are
reused; only missing ones are fetched, one request a second per site, following robots.txt.
Writes data/pi_list.csv and data/profile_places.json.
"""
import argparse
import collections
import concurrent.futures
import csv
import gzip
import hashlib
import json
import pathlib
import re
import time
import urllib.error
import urllib.request
import urllib.robotparser
from html.parser import HTMLParser
from urllib.parse import urlparse

from collect_labs import RULES, atlas_people, directory_users, email_index, floor_in, name_index, name_key

HERE = pathlib.Path(__file__).parent
CACHE = HERE / "data" / "cache" / "pages"
AGENT = "LabAtlas"
# Clinical provider pages list where patients are seen, not where research happens.
# Goizueta refused earlier scrapers, so it is left alone.
SKIP_HOSTS = {"www.emoryhealthcare.org", "www.choa.org", "goizueta.emory.edu", "scholarblogs.emory.edu"}


class Lines(HTMLParser):
    """Visible text lines, without menus, headers, footers and scripts."""
    DROP = {"script", "style", "nav", "header", "footer", "noscript", "svg", "aside"}
    BREAK = {"p", "div", "li", "br", "tr", "h1", "h2", "h3", "h4", "address", "section", "dd", "dt"}

    def __init__(self):
        super().__init__()
        self.dropped = 0
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in self.DROP:
            self.dropped += 1
        if tag in self.BREAK:
            self.parts.append("\n" if tag != "br" else " ")

    def handle_endtag(self, tag):
        if tag in self.DROP and self.dropped:
            self.dropped -= 1
        if tag in self.BREAK:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.dropped:
            self.parts.append(data)


def lines_of(html):
    parser = Lines()
    parser.feed(html)
    return [re.sub(r"\s+", " ", line).strip() for line in "".join(parser.parts).split("\n") if line.strip()]


def web_links(value):
    for item in value if isinstance(value, list) else [value]:
        if isinstance(item, dict):
            item = item.get("u") or item.get("url")
        if isinstance(item, str) and item.startswith("http"):
            yield item


def saved(url, folders):
    name = hashlib.sha1(url.encode()).hexdigest() + ".json.gz"
    for folder in [CACHE, *folders]:
        try:
            with gzip.open(folder / name, "rt", encoding="utf-8") as handle:
                return json.load(handle)
        except (OSError, ValueError):
            continue
    return None


def fetch_host(urls, folders):
    """Fetch one site's pages in order, one a second; stop if the site refuses."""
    host = urlparse(urls[0]).netloc
    robots = urllib.robotparser.RobotFileParser()
    try:
        request = urllib.request.Request(f"https://{host}/robots.txt", headers={"User-Agent": AGENT})
        with urllib.request.urlopen(request, timeout=20) as response:
            robots.parse(response.read().decode("utf-8", "replace").splitlines())
    except (OSError, ValueError):
        robots.parse([])
    pages, refused = {}, 0
    for url in urls:
        record = saved(url, folders)
        if record is None and refused < 3 and robots.can_fetch(AGENT, url):
            record = {"url": url, "fetched": time.strftime("%Y-%m-%d"), "status": -1, "text": ""}
            try:
                request = urllib.request.Request(url, headers={"User-Agent": AGENT})
                with urllib.request.urlopen(request, timeout=20) as response:
                    if "html" in response.headers.get("content-type", ""):
                        record.update(status=response.status,
                                      text=response.read(1_500_000).decode("utf-8", "replace"))
            except urllib.error.HTTPError as error:
                record["status"] = error.code
                refused += error.code in (403, 429)
            except (OSError, ValueError, UnicodeError):
                pass
            with gzip.open(CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".json.gz"), "wt",
                           encoding="utf-8") as handle:
                json.dump(record, handle)
            time.sleep(1.0)
        if record and str(record.get("status")) == "200":
            pages[url] = record.get("text", "")
    return pages


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--page", required=True)
    cli.add_argument("--directory", nargs="*", default=[])
    cli.add_argument("--cache", nargs="*", default=[], type=pathlib.Path)
    args = cli.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    people = atlas_people(args.page)

    reasons = collections.defaultdict(set)
    for person_id, person in enumerate(people):
        if person.get("nih") or person.get("fund") or person.get("gx"):
            reasons[person_id].add("grant")
        if person.get("lu"):
            reasons[person_id].add("lab website")
        if re.search(r"\bprofessor\b", str(person.get("ttl") or ""), re.I):
            reasons[person_id].add("professor")
    index, emails = name_index(people), email_index(people)
    for user in directory_users(args.directory):
        ids = list(emails.get((user.get("eMail") or "").strip().lower(), []))
        if len(ids) != 1:
            key = name_key(user.get("firstName") or "", user.get("lastName") or "")
            ids = index.get(key, []) if key else []
        if len(ids) == 1 and re.search(r"\bprofessor\b", str(user.get("position") or ""), re.I):
            reasons[ids[0]].add("professor")

    owners = {}
    for person_id in sorted(range(len(people)), key=lambda i: i not in reasons):
        person = people[person_id]
        for url in [*web_links(person.get("lu")), *web_links(person.get("u"))]:
            parts = urlparse(url)
            if parts.netloc in SKIP_HOSTS or "/directory/profile/?u=" in url:
                continue
            if parts.netloc.endswith("emory.edu") or url in set(web_links(person.get("lu"))):
                owners.setdefault(url, set()).add(person_id)
    by_host = collections.defaultdict(list)
    for url in owners:
        by_host[urlparse(url).netloc].append(url)
    print("PIs", len(reasons), "| pages to read", len(owners), "on", len(by_host), "sites", flush=True)
    pages = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for result in pool.map(lambda urls: fetch_host(urls, args.cache), by_host.values()):
            pages.update(result)

    text = {url: lines_of(html) for url, html in pages.items()}
    # A line found on many pages of one site is its page furniture, not one person's office.
    on_site = collections.Counter()
    size = collections.Counter(urlparse(url).netloc for url in text)
    for url, lines in text.items():
        on_site.update((urlparse(url).netloc, line) for line in set(lines))
    found = []
    for url, lines in text.items():
        host = urlparse(url).netloc
        # A page shared by several people says nothing about one of them.
        if len(owners[url]) != 1:
            continue
        person_id = next(iter(owners[url]))
        for line in lines:
            if len(line) > 400 or on_site[(host, line)] > max(3, size[host] * 0.08):
                continue
            matched = [key for key, rule in RULES if rule.search(line)]
            for building in matched:
                floor = floor_in(building, line) if len(matched) == 1 else None
                found.append({"id": person_id, "building": building, "floor": floor, "source": url,
                              "line": line[:200]})
    (HERE / "data" / "profile_places.json").write_text(json.dumps(found, indent=1), encoding="utf-8")
    with open(HERE / "data" / "pi_list.csv", "w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["atlas_id", "name", "why_counted_as_pi"])
        for person_id in sorted(reasons):
            writer.writerow([person_id, people[person_id]["n"], "; ".join(sorted(reasons[person_id]))])
    print("pages read", len(pages), "| people with a building on their page", len({f["id"] for f in found}))


if __name__ == "__main__":
    main()
