#!/usr/bin/env python3
"""Link mentors already on file to investigators added since: python3 scripts/match_mentors.py [--write]

The mentor list keeps people the symposium books name but the atlas did not have at the time. When new people are added,
some of those mentors now have a record. This matches them by name with the symposium script's matcher (unique matches only)
and rebuilds the per-investigator history. Run it after every batch of new people; it needs no network."""
import json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "pipeline"), str(ROOT / "scripts")]
import pack                                                                                     # noqa: E402
from symposium_scrape import Names, tokens                                                      # noqa: E402
# read against the project title and found to be a different person
NOT_THE_SAME = {("Hannah Song", "Hanna Song")}

path = ROOT / "src/data/surehist.json"
P = pack.unpack(json.loads((ROOT / "src/data/atlasdata.json").read_text("utf-8")))["pis"]
for i, p in enumerate(P): p["id"] = i
H = json.loads(path.read_text("utf-8")); names = Names(P)
at = {m["pi_id"]: m for m in H["mentors"] if m.get("pi_id") is not None}
linked, joined, touched, drop = 0, 0, set(), []
for m in H["mentors"]:
    if m.get("pi_id") is not None: continue
    pid, how = names.match(m["name"])
    if pid is None or (m["name"], P[pid]["n"]) in NOT_THE_SAME: continue
    if how == "spelling" and tokens(m["name"])[0] != tokens(P[pid]["n"])[0]: continue
    print(f"{m['name']} -> {P[pid]['n']} ({how}), {m['n_students']} students")
    touched.add(pid)
    if pid in at:                                                    # two spellings of one person
        k = at[pid]; k["records"] += m["records"]; k["n_students"] += m["n_students"]; drop.append(id(m)); joined += 1
    else:
        m["pi_id"], m["name"] = pid, P[pid]["n"]; at[pid] = m; linked += 1
H["mentors"] = [m for m in H["mentors"] if id(m) not in drop]
for pid in touched:
    m = at[pid]; r = m["records"] = sorted(m["records"], key=lambda x: (-x["y"], x.get("title") or ""))
    m["programs"] = sorted({x["program"] for x in r}, key=lambda g: (g == "Honors", g)); m["years"] = ys = sorted({x["y"] for x in r})
    H["pis"][str(pid)] = dict(y=ys, t=sorted({x["term"] for x in r}), n=len(r), tier="RECENT" if ys[-1] >= H["ref_year"] - 3 else "PAST",
                              sure=any(x["program"] == "SURE" for x in r), honors=any(x["program"] == "Honors" for x in r), records=r)
H["mentors"].sort(key=lambda m: (-m["n_students"], m["name"]))
print(f"{linked} mentors linked to a profile, {joined} joined to one already listed; {len(H['mentors'])} mentors, "
      f"{sum(m['n_students'] for m in H['mentors'])} students, {len(H['pis'])} investigators with a record")
if "--write" in sys.argv: pack.write_json(path, H)
