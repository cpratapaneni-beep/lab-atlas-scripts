#!/usr/bin/env python3
"""Publications for the current humanities faculty, from OpenAlex (the humanities stand-in for PubMed).

An OpenAlex author counts only when the first and last name match, Emory is on the author's affiliations, and most of
the author's topics are in the Social Sciences domain (which holds Arts & Humanities). Works outside that domain are
dropped, so a same-named physician's papers cannot come through. Cached in cache/; writes humanities_papers.json."""
import collections, hashlib, json, re, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from common import ascii_fold, clean_name, name_key, people

HERE = Path(__file__).resolve().parent
API, EMORY = "https://api.openalex.org", "I150468666"
lock, state, stats = threading.Lock(), {"t": 0}, collections.Counter()
# common names whose OpenAlex author merges several scholars: keep none, or only works with an Emory affiliation
NONE = {"Ji-Eun Lee", "Jieun Lee", "Yun Kim"}
MIXED = {"Elizabeth A. Wilson", "Carla Freeman", "Jinsook Kim", "Kristin Phillips", "Jason Ashe"}
PARA = re.compile(r"^(introduction|preface|foreword|index|acknowledg|contents|notes?|bibliography|front ?matter|back ?matter|review|book review|reviews|contributors|editor'?s? note|errat|correction)\b|book review|^review of", re.I)

def get(path, **q):
    url = f"{API}/{path}?" + urllib.parse.urlencode(q)
    f = HERE / "cache" / ("oa_" + hashlib.sha1(url.encode()).hexdigest() + ".json")
    if f.exists():
        return json.loads(f.read_text("utf-8"))
    for n in range(5):
        with lock:
            state["t"] = t = max(time.time(), state["t"] + 0.13)
        time.sleep(max(0, t - time.time()))
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "faculty-directory-reader/1.0"}), timeout=30) as r:
                body = json.load(r)
            f.write_text(json.dumps(body), "utf-8"); stats["fetched"] += 1
            return body
        except urllib.error.HTTPError as e:
            stats[f"HTTP {e.code}"] += 1
            if e.code not in (429, 500, 502, 503): return None
        except Exception as e:
            stats[type(e).__name__] += 1
        time.sleep(2 * 2 ** n)
    stats["gave up"] += 1
    return None

def one(person):
    key, rows = person
    name = clean_name(rows[0]["name"])
    out = {"name": name, "authors": [], "papers": [], "why": ""}
    if name in NONE:
        out["why"] = "common name, mixed author"; return key, out
    A = get("authors", search=ascii_fold(name), filter=f"affiliations.institution.id:{EMORY}", **{"per-page": 15,
            "select": "id,display_name,display_name_alternatives,topics,works_count"})
    if A is None:
        out["why"] = "request failed"; return key, out
    same = [a for a in A["results"] if key in {name_key(x) for x in [a["display_name"]] + (a.get("display_name_alternatives") or [])}]
    if not same:
        out["why"] = "no Emory author by that name"; return key, out
    for a in same:
        w = collections.Counter()
        for t in a.get("topics") or []:
            w[t["domain"]["display_name"]] += t["count"]
        if w and w["Social Sciences"] / sum(w.values()) >= .5:
            out["authors"].append(a["id"].rsplit("/", 1)[-1])
    if not out["authors"]:
        out["why"] = "same name, other field"; return key, out
    W = get("works", filter=f"author.id:{'|'.join(out['authors'][:5])},type:article|book|book-chapter|review,is_paratext:false",
            sort="publication_date:desc", **{"per-page": 100, "select": "id,doi,title,publication_year,primary_location,primary_topic,type,authorships"})
    if W is None:
        out["why"] = "request failed"; return key, out
    seen = set()
    for x in W["results"]:
        t = re.sub(r"<[^>]+>", "", re.sub(r"\s+", " ", x.get("title") or "")).strip()
        top = ((x.get("primary_topic") or {}).get("domain") or {}).get("display_name")
        k = re.sub(r"\W", "", t.lower())
        mine = [a for a in x.get("authorships") or [] if (a["author"]["id"] or "").rsplit("/", 1)[-1] in out["authors"]]
        if name in MIXED and not any(i["id"].endswith(EMORY) for a in mine for i in a.get("institutions") or []):
            continue
        if len(t.split()) < 3 or PARA.search(t) or k in seen or (top and top != "Social Sciences"):
            continue
        seen.add(k)
        src = ((x.get("primary_location") or {}).get("source") or {}).get("display_name") or {"book": "Book", "book-chapter": "Book chapter"}.get(x["type"], "OpenAlex")
        out["papers"].append([t, src, x.get("publication_year"), x["id"].rsplit("/", 1)[-1]])
    if not out["papers"]:
        out["why"] = "author found, no usable works"
    return key, out

if __name__ == "__main__":
    cur, _ = people(json.load(open(HERE / "humanities_raw.json", encoding="utf-8")))
    with ThreadPoolExecutor(6) as ex:
        R = dict(ex.map(one, cur))
    (HERE / "humanities_papers.json").write_text(json.dumps({"|".join(k): v for k, v in R.items()}, ensure_ascii=False), "utf-8")
    n = [len(v["papers"]) for v in R.values()]
    print("people", len(cur), "| with papers", sum(x > 0 for x in n), "| papers", sum(n), "| max", max(n))
    print("why none", dict(collections.Counter(v["why"] for v in R.values() if v["why"])), "|", dict(stats))
