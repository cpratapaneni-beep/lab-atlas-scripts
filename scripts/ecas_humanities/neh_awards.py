#!/usr/bin/env python3
"""National Endowment for the Humanities awards made to Emory, matched to people in the atlas.

Source: NEH's public CSV files, one per decade (https://catalog.data.gov, "NEH grant data"), CC0. An award counts only when NEH lists
Emory as the institution and a participant's first and last name fit exactly one person in the atlas; Emory College wins a tie.
Writes pis[].neh = [title, application number, year, program, dollars, end date][], newest first.
  python3 neh_awards.py [--apply]"""
import collections, csv, json, re, sys, urllib.request
from pathlib import Path
from common import ascii_fold, name_key                                                         # this folder's, before pipeline's
HERE = Path(__file__).resolve().parent; ROOT = HERE.parents[1]
sys.path.insert(1, str(ROOT / "pipeline"))
import pack                                                                                     # noqa: E402
BASE = "https://nehopendatastorage.blob.core.windows.net/nehopendata/NEH_Grants{}.csv"
csv.field_size_limit(10**9)
C = HERE / "cache/neh"; C.mkdir(parents=True, exist_ok=True)
rows = []
for d in ("1990s", "2000s", "2010s", "2020s"):
    f = C / f"{d}.csv"
    if not f.exists(): f.write_bytes(urllib.request.urlopen(BASE.format(d), timeout=120).read())
    rows += [r for r in csv.DictReader(f.open(encoding="utf-8-sig", errors="replace")) if "emory university" in r["Institution"].lower()]
F = ROOT / "src/data/atlasdata.json"; old = json.loads(F.read_text("utf-8")); U = pack.unpack(old); P = U["pis"]
by = collections.defaultdict(list)
for i, p in enumerate(P):
    for n in [p["n"]] + (p.get("merge_aliases") or []): by[name_key(n)].append(i)
got, miss = collections.defaultdict(list), []
for r in rows:
    for part in re.split(r";", r["Participants"]):
        m = re.match(r"\s*(.+?)\s*\[(.+?)\]", part)
        if not m: continue
        ids = sorted(set(by.get(name_key(m[1]), [])))
        if len(ids) > 1: ids = [i for i in ids if 5 in P[i]["i"]]
        if len(ids) != 1 or 5 not in P[ids[0]]["i"] and r["Division"] not in ("Research",): miss.append((m[1], r["YearAwarded"], len(ids))); continue
        usd = lambda k: float(r[k] or 0)
        got[ids[0]].append([re.sub(r"\s+", " ", r["ProjectTitle"]).strip(), r["AppNumber"], int(r["YearAwarded"]), r["Program"], int(usd("AwardOutright") + usd("AwardMatching")),
                            "-".join(x.zfill(2) for x in (lambda d: (d[2], d[0], d[1]))(r["EndGrant"].split(" ")[0].split("/"))) if r["EndGrant"] else ""])
print("Emory awards", len(rows), "| matched people", len(got), "| awards matched", sum(map(len, got.values())), "| not in the atlas", len(miss))
for i, g in sorted(got.items(), key=lambda x: -max(a[2] for a in x[1])): print("  ", P[i]["n"], [U["depts"][d]["n"] for d in P[i]["d"]][:2], [(a[2], a[0][:44], a[4]) for a in g][:2])
if "--apply" in sys.argv:
    for p in P: p.pop("neh", None)
    for i, g in got.items(): P[i]["neh"] = sorted(g, key=lambda a: -a[2])
    pack.write_json(F, pack.repack_like(U, old)); print("written")
