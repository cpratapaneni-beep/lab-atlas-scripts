#!/usr/bin/env python3
"""Add honors-thesis advisors that departments and faculty publish themselves: python3 scripts/honors_lists.py [--write]

The thesis repository no longer answers scripts, so `honors_lists.json` holds what is openly posted elsewhere: the honors lists
of Anthropology and German Studies, and honors theses that faculty list on their own CVs as advisor, co-advisor, chair or
director (committee members, unfinished theses, undated entries and work at other universities are left out). No student names.
Rerunning replaces what it added before. A thesis the atlas already has, by title or by a same-year repository record when the
source gives no title, is not added again."""
import json, re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "pipeline"), str(ROOT / "scripts")]
import pack                                                                                     # noqa: E402
from symposium_scrape import Names, fold                                                        # noqa: E402
path = ROOT / "src/data/surehist.json"
P = pack.unpack(json.loads((ROOT / "src/data/atlasdata.json").read_text("utf-8")))["pis"]
for i, p in enumerate(P): p["id"] = i
H = json.loads(path.read_text("utf-8")); names = Names(P); rows = json.loads((ROOT / "scripts/honors_lists.json").read_text("utf-8"))
norm = lambda t: re.sub(r"[^a-z0-9]", "", fold(t).lower())[:38]
for m in H["mentors"]:
    old = [x for x in m["records"] if x.get("via")]
    m["records"] = [x for x in m["records"] if not x.get("via")]; m["n_students"] -= len(old)
at = {m["pi_id"]: m for m in H["mentors"] if m.get("pi_id") is not None}
missing, dup, add, new, touched = {}, 0, 0, 0, set()
for r in sorted(rows, key=lambda r: not r["title"]):                                             # titled first, so blanks can be compared
    pid, how = names.match(r["advisor"])
    if pid is None or how == "spelling": missing[r["advisor"]] = missing.get(r["advisor"], 0) + 1; continue
    m = at.get(pid)
    if not m:
        m = at[pid] = {"name": P[pid]["n"], "pi_id": pid, "programs": [], "years": [], "n_students": 0, "records": []}; H["mentors"].append(m); new += 1
    hon = [x for x in m["records"] if x["program"] == "Honors"]
    if r["title"]: same = any(norm(x["title"]) == norm(r["title"]) and abs(x["y"] - r["year"]) <= 1 for x in hon)
    else:                                                                                        # no title: it may be one already listed that year
        pool = [x for x in hon if x["y"] == r["year"] and x.get("via") != r["via"] and not x.get("_used")]
        same = bool(pool)
        if same: pool[0]["_used"] = 1
    if same: dup += 1; continue
    m["records"].append({"y": r["year"], "term": "", "program": "Honors", "title": r["title"], "source": "Honors thesis" + (", " + r["dept"] if r["dept"] else "") + " (" + r["via"] + ")",
                         "ns": 1, "url": r["url"], "via": r["via"]}); m["n_students"] += 1; add += 1
H["mentors"] = [m for m in H["mentors"] if m["records"]]
for m in H["mentors"]:
    pid, rs = m.get("pi_id"), m["records"]
    for x in rs: x.pop("_used", None)
    rs.sort(key=lambda x: (-x["y"], x.get("title") or ""))
    m["programs"] = sorted({x["program"] for x in rs}, key=lambda g: (g == "Honors", g)); m["years"] = ys = sorted({x["y"] for x in rs})
    if pid is not None and (pid in at): H["pis"][str(pid)] = dict(y=ys, t=sorted({x["term"] for x in rs}), n=len(rs), tier="RECENT" if ys[-1] >= H["ref_year"] - 3 else "PAST",
        sure=any(x["program"] == "SURE" for x in rs), honors=any(x["program"] == "Honors" for x in rs), records=rs)
H["mentors"].sort(key=lambda m: (-m["n_students"], m["name"]))
print("not in the atlas:", missing)
print(f"{len(rows)} rows: {add} theses added, {dup} already there; {new} people new to the list; {len(H['mentors'])} mentors, {sum(m['n_students'] for m in H['mentors'])} students")
if "--write" in sys.argv: pack.write_json(path, H)
