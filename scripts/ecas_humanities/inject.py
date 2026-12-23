#!/usr/bin/env python3
"""Write humanities_atlas.json into src/data. Append only: existing ids never move, and a re-run adds only what is new.
New people and departments are appended; people already in the atlas gain departments, schools and listed works. Then every
network link is rebuilt for the people touched: co-authored works and shared NEH awards with anyone in the atlas, the 18 most
similar people (both directions), and ties between departments. Afterwards: neh_awards.py --apply, vectors.py build, build.mjs."""
import collections, datetime, json, math, statistics, sys
from pathlib import Path
from transform_and_validate import terms, words                                                  # this folder's modules first
HERE = Path(__file__).resolve().parent; ROOT = HERE.parents[1]
sys.path.insert(1, str(ROOT / "pipeline"))
import pack                                                                                     # noqa: E402
DATA = ROOT / "src/data"
INSTS = {"ECAS": "Emory College of Arts and Sciences", "Candler": "Candler School of Theology", "Oxford": "Oxford College"}
rd = lambda n: json.loads((DATA / n).read_text("utf-8"))

def main():
    H = json.loads((HERE / "humanities_atlas.json").read_text("utf-8"))
    old = rd("atlasdata.json"); U, L, X = pack.unpack(old), rd("atlaslinks.json"), rd("atlasphys.json")
    P, D = U["pis"], U["depts"]; n0, d0 = len(P), len(D)
    I = {x["k"]: i for i, x in enumerate(U["insts"])}
    for k, label in INSTS.items():
        if k not in I: I[k] = len(U["insts"]); U["insts"].append({"k": k, "label": label})
        U["insts"][I[k]]["label"] = label
    dep = {(d["n"], d["i"]): i for i, d in enumerate(D)}
    for n, k in H["depts"]:
        if (n, I[k]) not in dep: dep[n, I[k]] = len(D); D.append({"i": I[k], "n": n, "c": 0})
    name = {n: dep[n, I[k]] for n, k in H["depts"]}
    V = {v: i for i, v in enumerate(U["vocab"])}
    for t in H["vocab_added"]:
        if t not in V: V[t] = len(U["vocab"]); U["vocab"].append(t)
    touched = set()
    for m in H["merges"] + H["updates"]:
        p = P[m["id"]]; a = (len(p["d"]), len(p["i"]), len(p["p"]))
        p["d"] += [name[d] for d in m["depts"] if name[d] not in p["d"]]
        p["i"] += [I[k] for k in m["insts"] if I[k] not in p["i"]]
        if m.get("papers") and not p["p"]: p["p"] = [[t, s, x, "r"] for t, s, x, _ in m["papers"]]; p["ev"]["n_titles"] = len(p["p"])
        if a != (len(p["d"]), len(p["i"]), len(p["p"])): touched.add(m["id"])
    here = {(p["n"], p.get("e")) for p in P}; today = datetime.date.today().isoformat(); added = 0
    for r in H["new"]:
        if (r["n"], r["e"]) in here: continue
        q = {k: v for k, v in r.items() if k[0] != "_"}
        q["i"], q["d"] = [I[k] for k in r["i"]], [name[d] for d in r["d"]]
        q["p"] = [[t, s, m, "r"] for t, s, m, _ in r["p"]]; q["s"] = []
        q["ev"]["added"] = f"Added from Emory's humanities directories, {today}"
        touched.add(len(P)); P.append(q); added += 1
        L["people"].append({"fu": r["_link"], "fsrc": "Emory humanities directory", "former": 0, "fd": r["_fd"] or None, "fds": "nonsom_scrape" if r["_fd"] else None})
        X["people"].append(None)
    fd = lambda i: (L["people"][i] or {}).get("fd") or ""
    # ---- topic vectors for everyone touched, over the whole atlas vocabulary
    text = lambda i: " . ".join([" . ".join(P[i].get("t") or []), fd(i), " . ".join(x[0] for x in P[i]["p"]), " . ".join(D[d]["n"] for d in P[i]["d"])])
    df = collections.Counter()
    for i in range(len(P)): df.update(set(terms(text(i))))
    people = {w for p in P if p["l"] == 6 for w in words(p["n"])}
    for i in touched:
        if P[i]["l"] not in (0, 6): continue
        c = collections.Counter(terms(text(i)))
        sc = [(round((1 + math.log(n)) * math.log(len(P) / (1 + df[t])) * (1.25 if " " in t else 1), 3), t) for t, n in c.items() if t in V and df[t] > 1 and not all(w in people for w in t.split())]
        P[i]["w"] = [y for v, t in sorted(sc, key=lambda x: (-x[0], x[1]))[:28] for y in (V[t], v)]
    vec = [dict(zip(p["w"][::2], p["w"][1::2])) for p in P]; nm = [math.sqrt(sum(x * x for x in v.values())) or 1 for v in vec]
    inv = collections.defaultdict(list)
    for i, v in enumerate(vec):
        for t, x in v.items(): inv[t].append((i, x / nm[i]))
    # every humanities record is re-ranked, so earlier people can now reach the new ones
    hum = [i for i, p in enumerate(P) if p["l"] == 6 or i in touched and p["l"] == 0]
    for me in hum:
        dot, sh = collections.Counter(), collections.defaultdict(list)
        for t, x in vec[me].items():
            for j, y in inv[t]:
                if j != me: dot[j] += x / nm[me] * y; sh[j].append((x * y, t))
        top = dot.most_common(18)
        P[me]["s"] = [[j, round(s / top[0][1], 2), [t for _, t in sorted(sh[j], reverse=True)[:6]]] for j, s in top if s > .02]
    # ---- co-authored works with anyone: the same title on two records, long enough not to be a coincidence
    by = collections.defaultdict(set); key = lambda t: "".join(ch for ch in t.lower() if ch.isalnum())
    for i, p in enumerate(P):
        for t in p["p"]:
            if len(t[0].split()) >= 4: by[key(t[0])].add((i, t[0]))
    have = {(a, b): set(ix) for a, b, ix in U["pubs"]}; pi = {}
    for i, t in enumerate(U["pnames"]): pi.setdefault(key(t), i)
    H6 = set(hum)
    for k, S in by.items():
        ids = sorted({i for i, _ in S})
        if not 1 < len(ids) <= 12 or not H6 & set(ids): continue
        if k not in pi: pi[k] = len(U["pnames"]); U["pnames"].append(next(iter(S))[1])
        for x, a in enumerate(ids):
            for b in ids[x + 1:]:
                if a in H6 or b in H6: have.setdefault((a, b), set()).add(pi[k])
    before = len(U["pubs"]); U["pubs"] = [[a, b, sorted(v)] for (a, b), v in sorted(have.items())]
    for d in D: d["c"] = 0
    for p in P:
        for d in p["d"]: D[d]["c"] += 1
    # ---- department ties: summed similarity between their people, on the scale of the ties already on file
    c = collections.Counter()
    for p in P:
        for s in p["s"]:
            for a in p["d"]:
                for b in P[s[0]]["d"]:
                    if a != b: c[min(a, b), max(a, b)] += s[1]
    HD = {i for i, d in enumerate(D) if i >= 107}
    keep = [e for e in U["dedges"] if not {e[0], e[1]} & HD]; k = statistics.median(w / c[min(a, b), max(a, b)] for a, b, w in keep if c.get((min(a, b), max(a, b))))
    U["dedges"] = keep + [[a, b, round(w * k, 1)] for (a, b), w in sorted(c.items()) if {a, b} & HD and w >= 2]
    L["counts"]["faculty_links"] += added
    pack.write_json(DATA / "atlasdata.json", pack.repack_like(U, old)); pack.write_json(DATA / "atlaslinks.json", L); pack.write_json(DATA / "atlasphys.json", X)
    deg = [len(P[i]["s"]) for i in hum]
    print("people", n0, "->", len(P), "| depts", d0, "->", len(D), "| schools", len(U["insts"]), "| co-author pairs", before, "->", len(U["pubs"]),
          "| dept ties", len(U["dedges"]), "| humanities", sum(p["l"] == 6 for p in P), "| without a network", sum(x == 0 for x in deg))

if __name__ == "__main__":
    main()
