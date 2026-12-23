"""Mentoring and training rosters: symposium books (SURE / URP / SIRE), Emory College honors theses, GDBBS programs.

Wraps the existing scripts (imported, not copied):
  scripts/symposium_scrape.py   SOURCES (the Emory-hosted books), PARSERS / parse_table (book -> presentations with
                                mentor names), Names (unique-match name matcher against the atlas)
  scripts/etd_honors.py         fields (an ETD record page -> metadata, never the student's name), advisor (the
                                advisor's name), the sitemap at etd.library.emory.edu
  GDBBS                         the faculty feed the program directories render from (gdbbs-faculty.json);
                                scripts/gdbbs_scrape.py / collect_gdbbs.js read the rendered pages instead

Dry-run compares with src/data/surehist.json (mentor records; "pis" mentor index) and atlasdata.gdbbs:
  symposium   presentations per book now vs on file for that book; mentors that match an atlas investigator but
              have no record from that book (added); names that match nobody (unmatched)
  honors      sitemap size vs honors records on file; a sample of N record pages (default 30) read and classified
  gdbbs       per program, roster names now vs on file (added / no longer listed = stale)

Never keeps a student's name: presentations are reduced to mentor, title, year and book before anything is written.
Full refresh (hours, ~1 req/s): `python3 scripts/etd_honors.py crawl` then `merge`, and
`python3 scripts/symposium_scrape.py --fetch --write-atlas`, run against a page composed from src/data
(see FEATURE_SPECS.md, "Mentoring").
"""
from __future__ import annotations

import collections
import re
import tempfile
from pathlib import Path

from common import CACHE, ROOT, Atlas, Diff, Http, fold, import_script

NAME = "mentoring"


def _label(s: str) -> str:
    """Book labels on file were later copy-edited ("programme" -> "program"); compare them loosely."""
    return re.sub(r"programme", "program", (s or "").lower()).strip()


def symposium(atlas: Atlas, http: Http, d: Diff, rows: dict):
    sy = import_script(ROOT / "scripts" / "symposium_scrape.py")
    H = atlas.block("surehist")
    pis = [dict(id=i, n=p["n"]) for i, p in enumerate(atlas.pis)]
    names = sy.Names(pis, atlas.D.get("vocab", []))
    on_file = collections.Counter()
    who_on_file = collections.defaultdict(set)
    for m in H["mentors"]:
        for r in m["records"]:
            on_file[_label(r.get("source", ""))] += 1
            if m.get("pi_id") is not None:
                who_on_file[_label(r.get("source", ""))].add(m["pi_id"])
    tmp = Path(tempfile.mkdtemp(prefix="symp", dir=str(CACHE)))
    for s in sy.SOURCES:
        st, raw = http.get_bytes(s["url"], timeout=120)
        d.add("checked")
        if st != 200:
            d.add("dead" if st in (404, 410) else "errors", f"{s['label']}: HTTP {st} {s['url']}")
            continue
        path = tmp / s["file"]
        path.write_bytes(raw)
        try:
            if s["kind"] == "table":
                recs, y = sy.parse_table(str(path), s)
            else:
                recs, y = sy.PARSERS[s["kind"]](str(path), s), s["y"]
        except Exception as e:  # noqa: BLE001 (pdftotext missing, layout change)
            d.add("errors", f"{s['label']}: parse failed ({e})")
            continue
        label = s["label"].format(y=y or s["y"])
        key = _label(label)
        matched, unmatched = set(), set()
        for r in recs:
            r.pop("student", None)  # never kept
            for m in r.get("mentors") or []:
                pid, _how = names.match(m)
                (matched.add(pid) if pid is not None else unmatched.add(m))
        new = matched - who_on_file.get(key, set())
        rows[label] = {"presentations": len(recs), "on_file": on_file.get(key, 0), "mentors_matched": len(matched),
                       "mentors_new": sorted(new), "unmatched_names": len(unmatched)}
        d.add("added", f"{label}: {len(new)} mentors not on file for this book", n=len(new))
        d.add("unmatched", n=len(unmatched))
        if len(recs) != on_file.get(key, 0):
            d.add("updated", f"{label}: {on_file.get(key, 0)} -> {len(recs)} presentations")
        else:
            d.add("unchanged")


def honors(atlas: Atlas, http: Http, d: Diff, rows: dict, limit: int):
    et = import_script(ROOT / "scripts" / "etd_honors.py")
    H = atlas.block("surehist")
    have = {r["url"].rsplit("/", 1)[-1] for m in H["mentors"] for r in m["records"]
            if r.get("program") == "Honors" and r.get("url")}
    r = http.get(et.ETD + "/sitemap.xml", headers={"User-Agent": et.UA}, timeout=90)
    if r["status"] != 200:
        d.add("errors", f"ETD sitemap HTTP {r['status']}")
        return
    ids = re.findall(r"<loc>" + re.escape(et.ETD) + r"/concern/etds/([a-z0-9]+)</loc>", r["body"])
    rows["etd_sitemap"] = len(ids)
    rows["honors_on_file"] = len(have)
    sample = [i for i in ids if i not in have][:limit] + [i for i in ids if i in have][: max(1, limit // 5)]
    kinds = collections.Counter()
    for i in sample:
        d.add("checked")
        pg = http.get(f"{et.ETD}/concern/etds/{i}?locale=en", headers={"User-Agent": et.UA}, timeout=40)
        if pg["status"] != 200:
            d.add("dead" if pg["status"] in (404, 410) else "errors", f"etd {i}: HTTP {pg['status']}")
            continue
        f = et.fields(pg["body"])
        hon = any("Honors" in x for x in f.get("submission") or []) and any("Emory College" in x for x in f.get("school") or [])
        kinds["honors" if hon else "other"] += 1
        if not hon:
            continue
        adv = [et.advisor(c)[0] for c in f.get("chair") or []]
        if i in have:
            d.add("unchanged")
        else:
            d.add("added", f"etd {i}: honors thesis {f.get('year') or f.get('term')}, advisors {len(adv)}")
    rows["honors_sample"] = dict(kinds)


GDBBS_FEED = "https://biomed.emory.edu/static/gdbbs-faculty.json"   # what the directory pages render from
MEMBERSHIP = {"Full Member": "full", "Affiliate Member": "affiliate", "Emeritus Member": "emeritus",
              "Adjunct Member": "adjunct"}


def _pkey(first, last):
    f = fold((first or "").split()[0] if (first or "").split() else "")
    return re.sub(r"[^a-z ]", "", f + " " + fold((last or "").split()[-1] if (last or "").split() else ""))


def gdbbs(atlas: Atlas, http: Http, d: Diff, rows: dict):
    """Program memberships from the GDBBS faculty feed (the JSON the program directories render in the browser;
    scripts/collect_gdbbs.js reads the rendered pages instead). Compared by first-name + surname key."""
    G = atlas.D.get("gdbbs") or {}
    on_file = collections.defaultdict(dict)          # program -> key -> membership
    for n, v in (G.get("people") or {}).items():
        t = n.replace(",", " ").split()
        for prog in v.get("p") or []:
            on_file[prog][_pkey(t[0] if t else "", t[-1] if t else "")] = (v.get("m") or {}).get(prog, "")
    r = http.get_json(GDBBS_FEED, timeout=90)
    d.add("checked")
    if not isinstance(r.get("json"), list):
        d.add("errors", f"GDBBS feed HTTP {r['status']}; fall back to scripts/collect_gdbbs.js in a browser")
        return
    now = collections.defaultdict(dict)
    for person in r["json"]:
        k = _pkey(person.get("nameFirst"), person.get("nameLast"))
        for pi in person.get("programInfo") or []:
            if pi.get("dateEnd"):
                continue
            now[pi.get("programInitials")][k] = MEMBERSHIP.get(pi.get("membership"), pi.get("membership") or "")
    pis_keys = collections.Counter(_pkey(*(lambda t: (t[0], t[-1]) if len(t) > 1 else ("", ""))(p["n"].split()))
                                   for p in atlas.pis)
    for code in sorted(set(now) | set(on_file)):
        a, b = now.get(code, {}), on_file.get(code, {})
        new = [k for k in a if k not in b and pis_keys.get(k) == 1]   # only people the atlas holds, uniquely
        gone = [k for k in b if k not in a]
        changed = [k for k in a if k in b and b[k] and a[k] != b[k]]
        rows[code] = {"listed_now": len(a), "on_file": len(b), "new_in_atlas": len(new), "gone": len(gone),
                      "membership_changed": len(changed)}
        d.add("checked", n=len(a))
        for kind, xs, what in (("added", new, "atlas investigators newly listed"),
                               ("stale", gone, "on file no longer listed"), ("updated", changed, "membership changes")):
            if xs:
                d.add(kind, f"{code}: {len(xs)} {what}", n=len(xs))
        d.add("unchanged", n=len(a) - len(new) - len(changed))
        d.add("unmatched", n=sum(1 for k in a if k not in b and pis_keys.get(k) != 1))


def run(atlas: Atlas, http: Http, limit=None, ids=None, parts=("symposium", "honors", "gdbbs"), **_):
    d = Diff(NAME)
    rows = {}
    for part, fn in (("symposium", lambda: symposium(atlas, http, d, rows)),
                     ("honors", lambda: honors(atlas, http, d, rows, limit or 30)),
                     ("gdbbs", lambda: gdbbs(atlas, http, d, rows))):
        if part in parts:
            try:
                fn()
            except Exception as e:  # noqa: BLE001 - one roster failing must not hide the others
                d.add("errors", f"{part}: {type(e).__name__}: {e}")
    d.notes.append(f"http {dict(http.stats)}")
    return d, {"schema": "mentoring-1", "rows": rows}
