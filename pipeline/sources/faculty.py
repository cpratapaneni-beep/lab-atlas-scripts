"""Faculty directories: profile health, title, department, bio, emeritus/former status, lab links.

Input: every investigator's profile URL in src/data/atlaslinks.json (`people[id].fu`), which the v97b link pass
resolved for the 9 institutions. Two kinds of profile:

- School of Medicine (`med.emory.edu/directory/profile/?u=NETID`, ~6,400 people). The page is a JavaScript shell;
  its data comes from Emory's directory API, `api.app.emory.edu/api/user/NETID` (the same call the page's own
  cfprofile-detail.js makes). An empty answer means the profile no longer exists. Fields read: position,
  department, overview (the bio; it is what atlaslinks calls fds="som_overview"), isCurrentStaff,
  academicAppointments, webAddress (lab and personal sites). The photo, email and phone in the answer are dropped.
- Everything else (RSPH, Nursing, Emory College departments, Winship, EPC, Vaccine Center...): the profile page
  itself. Fields read: HTTP status and final URL (dead-link detection), <title>/<h1>, meta description, and whether
  the page calls the person emeritus.

Dry-run comparison with src/data: bio added/updated vs atlaslinks.fd, status changes vs pis[].status, profiles
gone (stale), dead links vs atlaslinkhealth.json.
"""
from __future__ import annotations

import re
import urllib.parse

from common import Atlas, Diff, Http, html_text, norm_text, pick_ids

NAME = "faculty"
SOM_API = "https://api.app.emory.edu/api/user/"
MIN_BIO = 80  # shorter "bios" are placeholders
EMERITUS = re.compile(r"\bemerit(us|a|i)\b", re.I)


def som_netid(url: str) -> str | None:
    u = urllib.parse.urlsplit(url or "")
    if u.hostname == "med.emory.edu" and u.path.startswith("/directory/profile"):
        q = urllib.parse.parse_qs(u.query).get("u")
        return q[0] if q else None
    return None


def parse_som(rec: dict) -> dict:
    ur = rec.get("userRecord") or {}
    apps = [a for a in ur.get("academicAppointments") or [] if not a.get("endDate")]
    web = [w.get("webAddressURL") or w.get("url") or w.get("webAddress") for w in ur.get("webAddress") or []]
    pos = rec.get("position") or ""
    codes = rec.get("allDepartmentCodeDescriptions") or ""
    return {
        "title": pos,
        "department": rec.get("department") or "",
        "bio": html_text(rec.get("overview") or ""),
        "current": bool(rec.get("isCurrentStaff")),
        "faculty": rec.get("employeeType") == "Faculty",
        "emeritus": bool(EMERITUS.search(pos)) or "Retiree" in codes,
        "appointments": sorted({a.get("position") for a in apps if a.get("position")}),
        "lab_urls": [w for w in web if w],
    }


def parse_page(body: str) -> dict:
    from bs4 import BeautifulSoup  # pinned in requirements.txt
    s = BeautifulSoup(body, "html.parser")
    title = (s.title.get_text(" ", strip=True) if s.title else "")
    h1 = s.find("h1")
    desc = s.find("meta", attrs={"name": "description"}) or s.find("meta", attrs={"property": "og:description"})
    main = s.find("main") or s.body or s
    text = main.get_text(" ", strip=True) if main else ""
    links = []
    for a in main.find_all("a", href=True) if main else []:
        t = a.get_text(" ", strip=True).lower()
        if "lab" in t and a["href"].startswith("http"):
            links.append(a["href"])
    return {
        "title": (h1.get_text(" ", strip=True) if h1 else title)[:200],
        "department": "",
        "bio": (desc.get("content") or "").strip() if desc else "",
        "current": True,
        "emeritus": bool(EMERITUS.search(text[:4000])),
        "appointments": [],
        "lab_urls": sorted(set(links))[:5],
    }


def check(http: Http, url: str) -> dict:
    nid = som_netid(url)
    if nid:
        r = http.get_json(SOM_API + urllib.parse.quote(nid))
        if r["status"] == 200 and isinstance(r.get("json"), list):
            if not r["json"]:
                return {"kind": "som", "http": 200, "health": "gone"}
            return dict(parse_som(r["json"][0]), kind="som", http=200, health="live")
        return {"kind": "som", "http": r["status"], "health": "unknown", "error": r.get("error", "")}
    r = http.get(url)
    st, final = r["status"], r["url"]
    if st == 0:
        return {"kind": "page", "http": 0, "health": "unknown", "error": r.get("error", "")}
    if st in (404, 410):
        return {"kind": "page", "http": st, "health": "dead"}
    if st >= 400:
        return {"kind": "page", "http": st, "health": "unknown"}
    out = parse_page(r["body"])
    moved = urllib.parse.urlsplit(final).path.rstrip("/") != urllib.parse.urlsplit(url).path.rstrip("/")
    home = urllib.parse.urlsplit(final).path.strip("/") in ("", "index.html")
    out.update(kind="page", http=st, health="dead" if (moved and home) else ("redirect" if moved else "live"),
               final=final if moved else None)
    return out


def run(atlas: Atlas, http: Http, limit=None, ids=None, **_):
    d = Diff(NAME)
    health = atlas.block("atlaslinkhealth")
    known_dead = set((health.get("dead") or {}).keys())
    sel = pick_ids(atlas, limit, ids)
    rows = {}
    for i in sel:
        p, L = atlas.pis[i], atlas.links(i)
        url = L.get("fu")
        d.add("checked")
        if not url:
            d.add("unmatched", p["n"])
            continue
        res = check(http, url)
        res["url"] = url
        rows[i] = res
        h = res["health"]
        if h == "unknown":
            d.add("errors", f"{i}: HTTP {res.get('http')} {res.get('error', '')}")
            continue
        if h in ("dead", "gone"):
            d.add("dead" if url not in known_dead else "unchanged", f"{i}: {url} ({h})")
            if h == "gone" and not L.get("former"):
                d.add("stale", f"{i}: SOM profile gone, atlas shows a current member")
            continue
        changed, added = [], False
        old_bio, new_bio = norm_text(L.get("fd") or ""), norm_text(res.get("bio") or "")
        if len(new_bio) < MIN_BIO:  # placeholders such as "Bio coming soon."
            new_bio = ""
        if new_bio and not old_bio:
            d.add("added", f"{i}: bio ({len(res['bio'])} chars)")
            added = True
        elif new_bio and new_bio != old_bio and res["kind"] == "som":
            changed.append("bio")
        if res.get("emeritus") and p.get("status") != "emeritus":
            changed.append("emeritus")
        if res["kind"] == "som" and not res.get("current") and not L.get("former"):
            d.add("stale", f"{i}: directory says not current staff")
        if res["kind"] == "som" and res.get("faculty") is False:
            changed.append("directory lists a non-faculty role")
        if res.get("title") and p.get("designation") and norm_text(res["title"]) != norm_text(p["designation"]):
            changed.append("title")
        if changed:
            d.add("updated", f"{i}: {', '.join(changed)}")
        elif not added:
            d.add("unchanged")
        if h == "redirect":
            d.add("dead", f"{i}: {url} -> {res.get('final')} (moved)", n=0)
    d.notes.append(f"profiles checked {len(rows)}; http {dict(http.stats)}")
    return d, {"schema": "faculty-1", "rows": rows}
