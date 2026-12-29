"""Look for openly posted floor plans on Emory-related sites.

    python find_floorplans.py --cache <saved page folders>

Three places, no logins: links inside pages already saved by earlier scrapers, each site's
sitemap, and pages reached from the home page or sitemap (up to 200 a site) (space, safety,
facilities, maps, moving in). One request a second per site, following robots.txt.
Writes data/floorplan_candidates.csv for a person to check.
"""
import argparse
import concurrent.futures
import csv
import gzip
import http.client
import json
import pathlib
import re
import time
import urllib.request
import urllib.robotparser
from urllib.parse import quote, urljoin, urlparse

HERE = pathlib.Path(__file__).parent
AGENT = "LabAtlas"
SITES = ["med.emory.edu", "pedsresearch.org", "sph.emory.edu", "www.nursing.emory.edu", "campserv.emory.edu",
         "ehso.emory.edu", "emergency.emory.edu", "cores.emory.edu", "www.cores.emory.edu", "biomed.emory.edu",
         "winshipcancer.emory.edu", "psychology.emory.edu", "chemistry.emory.edu", "biology.emory.edu",
         "physics.emory.edu", "math.emory.edu", "bme.gatech.edu", "library.emory.edu", "libraries.emory.edu",
         "enprc.emory.edu", "vaccines.emory.edu", "cellbio.emory.edu", "genetics.emory.edu",
         "microbiology.emory.edu", "pharm.emory.edu", "physiology.emory.edu", "biochem.emory.edu"]
WANTED = re.compile(r"floor[-_ %20]?plan|floorplan|floor[-_ %20]?map|evacuation|room[-_ %20]?map|building[-_ %20]?map|"
                    r"wayfinding|seating[-_ %20]?chart|move[-_ %20]?in", re.I)
FILE = re.compile(r"\.(pdf|png|jpe?g|svg|pptx?)($|\?)", re.I)
RELEVANT_PAGE = re.compile(r"space|safety|facilit|floor|map|direction|visit|move|building|location|onboard|new-", re.I)
LINK = re.compile(r"""href\s*=\s*["']([^"'#]+)["'][^>]*>(.{0,600}?)</a>""", re.I | re.S)


def links(html, base):
    for href, text in LINK.findall(html):
        yield urljoin(base, href.strip()), re.sub(r"<[^>]+>|\s+", " ", text).strip()


def interesting(url, text):
    return bool(WANTED.search(url) or (WANTED.search(text) and FILE.search(url)))


class Site:
    def __init__(self, host):
        self.host, self.refused = host, 0
        self.robots = urllib.robotparser.RobotFileParser()
        body = self.get(f"https://{host}/robots.txt", check=False)
        self.robots.parse(body.splitlines())
        self.maps = re.findall(r"(?im)^sitemap:\s*(\S+)", body) or [f"https://{host}/sitemap.xml"]

    def get(self, url, check=True):
        if self.refused >= 3 or (check and not self.robots.can_fetch(AGENT, url)):
            return ""
        time.sleep(1.0)
        try:
            request = urllib.request.Request(quote(url, safe=":/?&=%+,;@()!~*'-._$"), headers={"User-Agent": AGENT})
            with urllib.request.urlopen(request, timeout=20) as response:
                if not re.search("html|xml|text", response.headers.get("content-type", "")):
                    return ""
                return response.read(3_000_000).decode("utf-8", "replace")
        except OSError as error:
            self.refused += getattr(error, "code", 0) in (403, 429)
            return ""
        except (ValueError, http.client.HTTPException):
            return ""


def same_site(url, host):
    return urlparse(url).netloc.removeprefix("www.") == host.removeprefix("www.")


def crawl(host):
    site, found, pages = Site(host), [], []
    queue, read = list(site.maps), 0
    while queue and read < 40:
        body = site.get(queue.pop(0))
        read += 1
        for url in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", body):
            if url.endswith(".xml") or "sitemap" in url.rsplit("/", 1)[-1]:
                queue.append(url)
            elif interesting(url, ""):
                found.append((url, "", "sitemap of " + host))
            elif same_site(url, host) and RELEVANT_PAGE.search(urlparse(url).path):
                pages.append(url)
    # Sitemaps are often missing or wrong, so also follow relevant links from page to page.
    queue, seen = [f"https://{host}/", *pages], set()
    while queue and len(seen) < 200:
        page = queue.pop(0)
        if page in seen:
            continue
        seen.add(page)
        for url, text in links(site.get(page), page):
            if interesting(url, text):
                found.append((url, text, page))
            elif same_site(url, host) and not FILE.search(url):
                # Every page on the site is read, the relevant-sounding ones first.
                if RELEVANT_PAGE.search(urlparse(url).path) or RELEVANT_PAGE.search(text):
                    queue.insert(0, url)
                else:
                    queue.append(url)
    print(host, "pages", len(seen), "candidates", len(found), "refused", site.refused, flush=True)
    return found


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cache", nargs="*", default=[], type=pathlib.Path)
    args = cli.parse_args()
    found = []
    for folder in args.cache:
        for path in folder.glob("*.json.gz"):
            try:
                with gzip.open(path, "rt", encoding="utf-8") as handle:
                    record = json.load(handle)
                base = record.get("url", "")
                found += [(url, text, base) for url, text in links(record.get("text", ""), base)
                          if interesting(url, text)]
            except (OSError, ValueError):
                continue
    print("from saved pages:", len(found), flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for result in pool.map(crawl, SITES):
            found += result
    unique = {}
    for url, text, where in found:
        unique.setdefault(url, (url, text, where, "file" if FILE.search(url) else "page"))
    (HERE / "data").mkdir(exist_ok=True)
    with open(HERE / "data" / "floorplan_candidates.csv", "w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["url", "link_text", "found_on", "kind"])
        writer.writerows(sorted(unique.values(), key=lambda row: (row[3] != "file", row[0])))
    print("candidates", len(unique))


if __name__ == "__main__":
    main()
