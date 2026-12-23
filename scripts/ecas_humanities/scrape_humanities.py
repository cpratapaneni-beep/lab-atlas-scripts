#!/usr/bin/env python3
"""Read the public faculty pages of Emory's humanities and arts faculty: Emory College, Oxford College and Candler.

Every site uses the same Emory College template: a people page of .card-contact cards under h2 headings
(or tagged with data-tags), each linking to people/bios/<name>.html. This script reads the listing pages, then each bio.
Pages are cached in cache/ (gitignored), so a re-run fetches nothing. Output: humanities_raw.json.

Kept: faculty, including visiting, affiliated and emeritus (recorded in `role`, decided on in the transform step).
Never kept: students (including advisee lists inside a bio), alumni, staff, musicians, in-memoriam entries. Photo URLs are recorded, never downloaded.

  python3 scrape_humanities.py [--only english,history] [--refresh]
"""
import argparse, collections, hashlib, json, re, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, urljoin, urldefrag, urlparse
from bs4 import BeautifulSoup

from common import SOCIAL

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
OUT = HERE / "humanities_raw.json"
UA = "Mozilla/5.0 (compatible; faculty-directory-reader/1.0)"
GAP = 0.5   # seconds between requests to one host

# key: (department name as shown, [listing pages])
SITES = {
    "aas": ("African American Studies", ["people/index.html", "graduate/core-graduate-faculty.html"]),
    "ias": ("African Studies", ["people/index.html"]),
    "arthistory": ("Art History", ["people/index.html", "people/associated.html", "people/emeritus.html"]),
    "classics": ("Classics", ["people/index.html"]),
    "complit": ("Comparative Literature", ["people/index.html", "people/associated-faculty.html"]),
    "creativewriting": ("Creative Writing", ["people/index.html", "people/fellows.html"]),
    "dance": ("Dance & Movement Studies", ["people/index.html"]),
    "english": ("English", ["people/index.html"]),
    "filmandmedia": ("Film & Media", ["people/index.html", "people/faculty.html", "people/associated-faculty.html"]),
    "french": ("French & Italian", ["people/index.html"]),
    "german": ("German Studies", ["people/index.html"]),
    "history": ("History", ["people/index.html"]),
    "ila": ("Institute for the Liberal Arts", ["people/index.html", "people/faculty.html"]),
    "js": ("Jewish Studies", ["people/index.html", "people/faculty-core.html", "people/faculty-affiliated.html"]),
    "linguistics": ("Linguistics", ["faculty/index.html", "faculty/core.html"]),
    "mesas": ("Middle Eastern & South Asian Studies", ["people/index.html"]),
    "music": ("Music", ["people/index.html"]),
    "philosophy": ("Philosophy", ["people/index.html", "people/affiliated-visiting.html", "people/emeritus.html"]),
    "realc": ("Russian & East Asian Languages and Cultures", ["people/index.html"]),
    "religion": ("Religion", ["people/index.html", "people/faculty.html", "people/associated-faculty.html", "people/emeriti.html"]),
    "spanport": ("Spanish & Portuguese", ["people/index.html", "people/faculty.html"]),
    "theater": ("Theater Studies", ["people/index.html", "people/affiliated-emeritus.html"]),
    # social sciences: placed by the wet/dry model, not labelled Humanities (see SOCIAL in common.py)
    "anthropology": ("Anthropology", ["people/index.html", "people/associate-affiliate.html"]),
    "economics": ("Economics", ["people/faculty/index.html", "people/index.html", "people/faculty/visiting.html"]),
    "polisci": ("Political Science", ["people/faculty/index.html", "people/index.html", "people/faculty/associated.html", "people/faculty/affiliated.html"]),
    "psychology": ("Psychology", ["people/index.html", "people/faculty-other.html"]),
    "sociology": ("Sociology", ["people/index.html", "people/associated-adjunct-emeritus.html"]),
    "quantitative": ("Data & Decision Sciences", ["people/index.html"]),
    "envs": ("Environmental Science", ["people/faculty.html"]),
    "medieval": ("Medieval Studies", ["people/index.html"]),
    "writingprogram": ("Writing Program", ["people/index.html"]),
    "wgss": ("Women's, Gender & Sexuality Studies", ["people/index.html", "people/associated-faculty.html"]),
}
# directories with their own page layout, read by candler() and oxford() below
OTHER = {"candler": "Theology", "oxford": "Oxford Humanities", "oxfordhss": "Oxford History & Social Sciences"}
SKIP = re.compile(r"\bstaff\b|student|alumn|memoriam|musicians|librarian|administrat(?:ive|ion$)|positions", re.I)
# a post that is not faculty, read from the title when the page gives no heading
FACULTY = re.compile(r"professor|lecturer|instructor|fellow|scholar|artist|faculty|director|chair|provost|dean|teaching|writer|poet|emerit|in residence|affiliate", re.I)
STAFF = re.compile(r"\b(?:administrat|coordinator|assistant to|office manager|business manager|accountant|technician|specialist|production manager|program manager|librarian|accompanist|operations|advis(?:e|o)r$)", re.I)

# sections of a bio that are never saved: student names, phone numbers and office addresses
DROP = re.compile(r"student|advisee|dissertation|thes[ie]s|alumn|placement|contact|office|phone|mentee|course", re.I)

lock, last, stats = threading.Lock(), {}, collections.Counter()
failed = []

def fetch(url, refresh=False, optional=False):
    f = CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".html")
    if f.exists() and not refresh:
        stats["cached"] += 1
        return f.read_text("utf-8")
    host, err = urlparse(url).netloc, None
    for attempt in range(4):
        with lock:
            t = max(time.time(), last.get(host, 0) + GAP)
            last[host] = t
        time.sleep(max(0, t - time.time()))
        try:
            with urllib.request.urlopen(urllib.request.Request(quote(url, safe="%/:=&?~#+!$,;'@()*[]"), headers={"User-Agent": UA}), timeout=25) as r:
                if r.geturl().endswith("/404.html"):
                    raise urllib.error.HTTPError(url, 404, "redirected to 404 page", None, None)
                body = r.read().decode("utf-8", "replace")
            CACHE.mkdir(exist_ok=True)
            f.write_text(body, "utf-8")
            stats["fetched"] += 1
            return body
        except urllib.error.HTTPError as e:
            err = f"HTTP {e.code}"
            if e.code in (403, 404, 410):
                break
        except Exception as e:
            err = type(e).__name__
        time.sleep(1.5 * 2 ** attempt)
    if not optional:
        failed.append((url, err))
    return None

def txt(el):
    return re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip() if el else ""

def role_of(*hints):
    s = " ".join(hints).lower()
    for pat, role in (("emerit", "emeritus"), ("visiting", "visiting"), ("post.?doc|fellow", "postdoc"),
                      ("affiliat|associated faculty|rotating|adjunct", "affiliated")):
        if re.search(pat, s):
            return role
    return "core"

def listing(key, page, refresh):
    base = f"https://{key}.emory.edu/"
    url = base + page
    body = fetch(url, refresh)
    if not body:
        return []
    main = BeautifulSoup(body, "html.parser").find("main")
    out, head = [], ""
    for el in main.find_all(["h2", "h3", "div"]) if main else []:
        if el.name in ("h2", "h3"):
            if not el.find_parent(class_="card-contact"):
                head = txt(el)
            continue
        if "card-contact" not in (el.get("class") or []):
            continue
        name = txt(el.select_one(".card-title"))
        title = " ".join(txt(x) for x in el.select(".card-subtitle"))
        if not name:
            continue
        tags = el.get("data-tags") or ""
        if SKIP.search(head) or (STAFF.search(title) and not re.search(r"professor|lecturer|instructor", title, re.I)):
            stats["skipped not faculty"] += 1
            continue
        if title and not FACULTY.search(title) and not re.search(r"faculty", head, re.I):
            stats["skipped not faculty"] += 1
            continue
        if key in SOCIAL and not re.search(r"professor|lecturer|instructor", title, re.I):
            stats["skipped not faculty"] += 1
            continue
        a = el.select_one("a[href*='.html']")
        m = el.select_one("a[href^='mailto:']")
        img = el.select_one(".contact__image img")
        link = urldefrag(urljoin(url, a["href"]))[0] if a else ""
        out.append({"name": name, "title": title, "email": m["href"][7:].split("?")[0].strip().lower() if m else "",
                    "profile": link, "photo": urljoin(url, img["src"]) if img and img.get("src") else "",
                    "section": head, "tags": tags, "role": role_of(title, head, page), "dept": SITES[key][0], "site": key, "listed": url})
    return out

def soup(html):
    s = BeautifulSoup(html, "html.parser")
    for x in s.select("script,style,nav,header,footer,.breadcrumbs-wrapper,.cookie-content"):
        x.decompose()
    return s

def candler(refresh):
    url = "https://candler.emory.edu/candler-faculty/faculty-directory/"
    out = []
    for x in soup(fetch(url, refresh) or "").select(".faculty-single"):
        name, title, a = txt(x.select_one(".label")), txt(x.select_one(".titles")), x.select_one("a[href]")
        if name and a and not re.search(r"staff", title, re.I):
            out.append({"name": name, "title": title, "email": "", "profile": a["href"], "photo": "", "section": "", "tags": "",
                        "role": role_of(title), "dept": OTHER["candler"], "site": "candler", "listed": url})
    return out

def candler_bio(rec, refresh):
    body = fetch(rec["profile"], refresh)
    if not body:
        return rec
    m = soup(body)
    m = m.find("main") or m
    a = m.select_one("a[href^='mailto:']")
    rec["email"] = a["href"][7:].split("?")[0].strip().lower() if a and "@" in a["href"] else ""
    heads = [txt(h).lower() for h in m.select(".tab-header")]
    sec = {}
    for h, t in zip(heads, m.select(".tab-content")):
        L = [txt(q) for q in t.find_all(["p", "li"]) if "subhead" not in (q.get("class") or []) and txt(q)]
        if h and not re.search(r"course|news|video|podcast", h): sec[h] = L
    lab = next((q for q in m.select("p.label") if txt(q) == "Degrees"), None)
    if lab and lab.find_next_sibling("p"): sec["education"] = [txt(lab.find_next_sibling("p"))]
    rec["sections"] = {k: v for k, v in sec.items() if not DROP.search(k)}
    rec["links"] = []
    return rec

OX_HUM = re.compile(r"history|anthropolog|religio|philosoph|classic|art\b|dance|music|theater|english|writing|language|spanish|french|arabic|chinese|latin|literature|film|ceramic|african|gender|humanit", re.I)
def oxford(refresh):
    url = "https://app.oxford.emory.edu/WebApps/Directory/index.cfm/search/%20/usertype/faculty"
    out = []
    for x in soup(fetch(url, refresh) or "").select(".one-person"):
        a, t = x.select_one("h3 a"), txt(x.select_one(".title"))
        dept = " ".join(txt(d) for d in x.select(".dept a"))
        hum = re.search(r"humanities|english|spanish|music|\bart\b", dept, re.I)
        hss = re.search(r"history|anthropology|political science", dept, re.I)
        dance = re.search(r"healthful living", dept, re.I) and re.search(r"of dance", t, re.I)
        if not a or not t or not (hum or hss or dance) or not FACULTY.search(t) or re.search(r"athletic|coach|adjunct .*nursing", t, re.I):
            continue
        m = x.select_one("a.email")
        key = "oxfordhss" if hss and not hum else "oxford"
        out.append({"name": txt(a), "title": t + ", Oxford College", "email": m["href"][7:].strip().lower() if m else "", "profile": urljoin(url, a["href"]), "photo": "",
                    "section": "", "tags": "", "role": role_of(t.replace("Adjunct", "")), "dept": OTHER[key], "site": key, "listed": url})
    return out

def oxford_bio(rec, refresh):
    body = fetch(rec["profile"], refresh)
    if not body:
        return rec
    L = []
    for q in soup(body).find_all("p"):
        t = txt(q)
        if len(t) > 60 and not q.find("p") and not re.search(r"copyright|oxfu-message|Emory University \d|Pierce St", t): L.append(t)
    rec["sections"], rec["links"] = ({"bio": L} if L else {}), []
    return rec

def bio(rec, refresh):
    if rec["site"] == "candler": return candler_bio(rec, refresh)
    if rec["site"].startswith("oxford"): return oxford_bio(rec, refresh)
    return college_bio(rec, refresh)

def college_bio(rec, refresh):
    body = fetch(rec["profile"], refresh) if "emory.edu" in urlparse(rec["profile"]).netloc else None
    if not body:
        return rec
    main = BeautifulSoup(body, "html.parser").find("main")
    if not main:
        return rec
    small = main.select_one("h1 small")
    if small and not rec["title"]:
        rec["title"] = txt(small)
    if not rec["email"]:
        m = main.select_one("a[href^='mailto:']")
        rec["email"] = m["href"][7:].split("?")[0].strip().lower() if m else ""
    col = main.select_one("#main-column") or main
    for x in col.select("script,style,nav,.breadcrumb,h1"):
        x.decompose()
    # headed sections (Education, Research interests, Publications...) and the running bio
    sec, cur = collections.OrderedDict(), "bio"
    for el in main.find_all(["h2", "h3", "h4", "p", "li"]):
        if el.find_parent(["nav", "footer"]) or el.find_parent("h1"):
            continue
        t = txt(el)
        if not t:
            continue
        if el.name in ("h2", "h3", "h4"):
            cur = t.lower().strip(": ")[:60]
            continue
        if el.name == "p" and el.find_parent("li"):
            continue
        sec.setdefault(cur, []).append(t)
    rec["sections"] = {k: v for k, v in sec.items() if not DROP.search(k)}
    rec["links"] = sorted({a["href"] for a in main.select("a[href^='http']")
                           if re.search(r"orcid|scholar\.google|academia\.edu|sites|scholarblogs|\.com|\.org", a["href"])})[:12]
    return rec

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only"); ap.add_argument("--refresh", action="store_true")
    a = ap.parse_args()
    keys = a.only.split(",") if a.only else list(SITES)
    recs = []
    with ThreadPoolExecutor(8) as ex:
        jobs = [(k, p) for k in keys for p in SITES[k][1]]
        for rows in ex.map(lambda j: listing(j[0], j[1], a.refresh), jobs):
            recs += rows
        if not a.only: recs += candler(a.refresh) + oxford(a.refresh)
        # one entry per person and department: the first listing wins (core pages come first)
        seen = {}
        for r in recs:
            k = (r["site"], re.sub(r"\W", "", r["name"].lower()))
            if k not in seen:
                seen[k] = r
                continue
            # listed twice (as chair, then as professor): keep the academic title and the first non-empty fields
            o = seen[k]
            if re.search(r"professor|lecturer", r["title"], re.I) and not re.search(r"professor|lecturer", o["title"], re.I):
                o["title"] = r["title"]
                o["role"] = r["role"]
            for f in ("email", "profile", "photo"):
                o[f] = o[f] or r[f]
        recs = list(ex.map(lambda r: bio(r, a.refresh), seen.values()))
    recs.sort(key=lambda r: (r["dept"], r["name"]))
    if not a.only:
        OUT.write_text(json.dumps(recs, ensure_ascii=False, indent=1), "utf-8")
    roles = ["core", "visiting", "postdoc", "affiliated", "emeritus"]
    print(f"{'department':46}{'all':>4} " + "".join(f"{r[:9]:>10}" for r in roles) + f"{'bio':>5}{'email':>6}")
    for k in keys + ([] if a.only else list(OTHER)):
        SITES.setdefault(k, (OTHER.get(k), []))
        R = [r for r in recs if r["site"] == k]
        c = collections.Counter(r["role"] for r in R)
        print(f"{SITES[k][0]:46}{len(R):>4} " + "".join(f"{c[r]:>10}" for r in roles)
              + f"{sum(1 for r in R if sum(map(len, sum(r.get('sections', {}).values(), []))) > 200):>5}{sum(1 for r in R if r['email']):>6}")
    print("listings", len(recs), "distinct emails", len({r["email"] for r in recs if r["email"]}), dict(stats))
    print("failed", len(failed), failed[:12])

if __name__ == "__main__":
    main()
