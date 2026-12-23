#!/usr/bin/env python3
"""Merge people entered twice: python3 tools/merge_people.py DUPLICATE_ID:KEPT_ID ...  (grew out of scripts/patches/p128). The duplicate's papers, awards and departments join the kept
record; the last humanities records then move into the freed ids, so no other id changes. """
import json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]; sys.path.insert(0, str(ROOT / "pipeline"))
import pack                                                                                     # noqa: E402
D = ROOT / "src/data"; rd = lambda n: json.loads((D / n).read_text("utf-8"))
old = rd("atlasdata.json"); U = pack.unpack(old); P = U["pis"]
L, X, K, S = rd("atlaslinks.json"), rd("atlasphys.json"), rd("atlaskw.json"), rd("surehist.json")
PAIRS = {int(a.split(":")[0]): (int(a.split(":")[1]), P[int(a.split(":")[0])]["n"], "") for a in sys.argv[1:]}
for d, (k, n, _) in PAIRS.items(): print("merging", d, n, "into", k, P[k]["n"])
for dup, (keep, a, _) in PAIRS.items():
    q, p = P[dup], P[keep]
    have = {t[0].lower().strip(". ") for t in p["p"]}
    p["p"] += [t for t in q["p"] if t[0].lower().strip(". ") not in have]
    for k in ("d", "i"): p[k] += [x for x in q[k] if x not in p[k]]
    for k in ("nih", "m", "a", "gx", "gn", "t"):
        if q.get(k) and not p.get(k): p[k] = q[k]
    p.setdefault("merge_aliases", []).append(a)
    if q.get("e") and q["e"] != p.get("e"): p.setdefault("email_aliases", []).append(q["e"])
    if not (L["people"][keep] or {}).get("fd") and L["people"][dup].get("fd"): L["people"][keep] = L["people"][dup]
n = len(P); tail = [i for i in range(n - 1, 0, -1) if i not in PAIRS][:len(PAIRS)]
to = {d: k for d, (k, _, _) in PAIRS.items()}
for slot, src in zip(sorted(PAIRS), sorted(tail)):
    P[slot], L["people"][slot], X["people"][slot] = P[src], L["people"][src], X["people"][src]; to[src] = slot
del P[n - len(PAIRS):], L["people"][n - len(PAIRS):], X["people"][n - len(PAIRS):]
g = lambda i: to.get(i, i)
for me, p in enumerate(P):
    seen, out = {me}, []
    for s in p["s"]:
        j = g(s[0])
        if j not in seen: seen.add(j); out.append([j] + s[1:])
    p["s"] = out
for k in ("pubs", "grants"):
    m = {}
    for a, b, ix in U[k]:
        a, b = sorted((g(a), g(b)))
        if a != b: m.setdefault((a, b), set()).update(ix)
    U[k] = [[a, b, sorted(v)] for (a, b), v in sorted(m.items())]
def both(a, b):
    """two halves of one mentoring history"""
    r = {json.dumps(x, sort_keys=True): x for x in a.get("records", []) + b.get("records", [])}
    r = sorted(r.values(), key=lambda x: -int(x.get("y") or 0))
    o = {**b, **a, "records": r, "y": sorted({*(a.get("y") or []), *(b.get("y") or [])}, reverse=(a.get("y") or [0])[0] > (a.get("y") or [0])[-1])}
    if "RECENT" in (a.get("tier"), b.get("tier")): o["tier"] = "RECENT"
    for k in ("sure", "honors"):
        if a.get(k) or b.get(k): o[k] = a.get(k) or b.get(k)
    if "n" in a or "n" in b: o["n"] = (a.get("n") or 0) + (b.get("n") or 0)
    return o
for T in (K["people"], S["pis"]):
    for d in list(T):
        if int(d) in to:
            v, k = T.pop(d), str(to[int(d)])
            T[k] = both(T[k], v) if T is S["pis"] and k in T else T.get(k, v)
for m in S["mentors"]:
    if m.get("pi_id") is not None: m["pi_id"] = g(m["pi_id"])
for d in U["depts"]: d["c"] = 0
for p in P:
    for d in p["d"]: U["depts"][d]["c"] += 1
pack.write_json(D / "atlasdata.json", pack.repack_like(U, old))
for f, v in (("atlaslinks", L), ("atlasphys", X), ("atlaskw", K), ("surehist", S)): pack.write_json(D / (f + ".json"), v)
print("people", n, "->", len(P), "moved", {k: v for k, v in to.items() if k in tail}, "sure", len(S["pis"]))
for _, (k, _, _) in PAIRS.items(): print(P[k]["n"], [U["depts"][d]["n"] for d in P[k]["d"]], len(P[k]["p"]), P[k].get("m"))
# the Mentors view: one row per person as well
S = rd("surehist.json"); by, out = {}, []
for m in S["mentors"]:
    i = m.get("pi_id")
    if i is not None and i in {k for k, _, _ in PAIRS.values()} and i in by:
        o = by[i]
        o["records"] = sorted(o["records"] + m["records"], key=lambda r: -int(r.get("y") or 0))
        o["years"] = sorted({*o["years"], *m["years"]}); o["n_students"] += m["n_students"]
        o["programs"] = list(dict.fromkeys(o["programs"] + m["programs"]))
    else: by[i] = m; out.append(m)
S["mentors"] = out; pack.write_json(D / "surehist.json", S); print("mentors", len(out), "students", sum(m["n_students"] for m in out))
