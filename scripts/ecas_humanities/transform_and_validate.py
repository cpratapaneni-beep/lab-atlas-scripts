#!/usr/bin/env python3
"""Map scraped humanities faculty onto the atlas's investigator schema, merge people already in it, validate.

Writes humanities_atlas.json: {depts, new[], merges[], shared[], review[]}. Departments are names here; inject.py turns
them into indexes. Setting code 6 = Humanities: these people never enter the wet/dry model, its bars or its accuracy.
New people get: name, degrees, email, bio, topics, publications, a topic vector `w` over the atlas vocabulary (plus new
humanities terms), the 18 most similar people `s`, and co-author ties. Student names are removed from bios."""
import collections, json, math, re, sys
from pathlib import Path
from common import clean_name, is_social, name_key, people, role

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import pack                                                                                     # noqa: E402

BIO_SEC = re.compile(r"^(bio|biograph|about|overview|profile|research(?! interests?$)|statement)", re.I)
TOPIC_SEC = re.compile(r"interest|areas|specializ|specialt|fields|expertise|teaching/research", re.I)
STUDENT = re.compile(r"\b(students?|advis(?:es|ed|ing|ees?)|dissertations?|mentees?|mentor(?:s|ed|ing)?|ph\.?d\.? candidates?)\b", re.I)
PROPER = re.compile(r"\b[A-Z][a-zà-ÿ’'-]+\s+(?:[A-Z]\.?\s+)?[A-Z][a-zà-ÿ’'-]+")
KNOWN = re.compile(r"Emory|University|College|Professor|Department|Studies|School|Award|Program|Institute|Center|Laney|Graduate|Director|American|History|United States|New York", re.I)
PHONE = re.compile(r"\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b")
DEG = [("PhD", r"\bPh\.?\s?D\b|\bD\.?Phil\b|doctorate"), ("MFA", r"\bM\.?F\.?A\b"), ("DMA", r"\bD\.?M\.?A\b"), ("JD", r"\bJ\.?D\b"),
       ("EdD", r"\bEd\.?D\b"), ("ThD", r"\bTh\.?D\b"), ("MDiv", r"\bM\.?Div\b"), ("MM", r"\bM\.?M\b"), ("MA", r"\bM\.?A\b"), ("BFA", r"\bB\.?F\.?A\b"), ("BA", r"\b[AB]\.?[AB]\b")]
STOP = set("""a an and are as at be been being both but by can could did do does for from had has have he her hers him his how i if in into is it its me more most my no
nor not of on or other our over own she so some such than that the their them then there these they this those through to under until up upon very was we were what when where which while who
whom why will with within would you your also among between across during since toward towards about after before one two three first second new work works working worked book books article
articles essay essays published publication publications publishing press journal journals university emory college professor associate assistant department faculty program programs course courses teaching teaches taught
teach research researches student students ph phd ma ba mfa degree received current currently including include includes recent recently well many several project projects fellowship award awards
director studies study author authored co editor edited edition forthcoming vol volume pp chapter chapters review reviews year years interests interest areas field fields focus focuses focused
atlanta usa york ed eds may see page www http https org com edu member served serves serving national international american association society center institute school
dr mr ms joined holds held part time next last like us use used using et al de la le les der die und el los en du des""".split())

# same name, different or missing address, checked by hand: one person with a joint post
SAME = {("arri", "eisen"): 7109, ("phillip", "wolff"): 7190, ("brianna", "yamasaki"): 6393, ("jessica", "cooper"): 1025, ("maria", "alvarado"): 6469,
        ("ami", "klin"): 2878, ("joya", "anderson"): 191}

NO_OPENALEX = {"Ji-Eun Lee", "Jieun Lee", "Yun Kim"}

def fix(s):
    return re.sub(r"\s+([,.;:!?])", r"\1", re.sub(r"\s+", " ", s.replace("\u00a0", " ").replace("\u200b", ""))).strip()

def bio_of(rows, stats):
    """The longest bio among this person's listings, without sentences that name students or give phone numbers."""
    best = ""
    for r in rows:
        S = r.get("sections") or {}
        t = " ".join(x for k, v in S.items() if BIO_SEC.search(k) for x in v)
        best = max(best, fix(t), key=len)
    keep = []
    for s in re.split(r"(?<=[.!?])\s+(?=[A-Z“\"])", best):
        named = [m for m in PROPER.findall(s) if not KNOWN.search(m)]
        if (STUDENT.search(s) and named) or PHONE.search(s):
            stats["bio sentences removed"] += 1
            continue
        keep.append(s)
    out = ""
    for s in keep:
        if len(out) + len(s) > 3000 and out: break
        out = (out + " " + s).strip()
    return out

def topics_of(rows):
    out = []
    for r in rows:
        for k, v in (r.get("sections") or {}).items():
            if TOPIC_SEC.search(k):
                for x in v:
                    if len(x) > 400: continue
                    out += [fix(y).strip(" .;:•-") for y in re.split(r"[;,•\n]| and (?=[A-Z])", x)]
    seen, keep = set(), []
    for t in out:
        if 3 < len(t) <= 60 and t.lower() not in seen and not STUDENT.search(t) and len(t.split()) <= 7:
            seen.add(t.lower()); keep.append(t)
    return keep[:12]

PUB_SEC = re.compile(r"publication|^books?\b|books published|articles|selected works|bibliograph|monograph", re.I)

def listed_works(rows):
    """Works named on the person's own page, for people OpenAlex does not have. Title: what is in quotes, else the text before
    the publisher; year: the last one in the entry."""
    out, seen = [], set()
    for r in rows:
        for k, v in (r.get("sections") or {}).items():
            if not PUB_SEC.search(k): continue
            for x in v:
                x = fix(x)
                if not 15 < len(x) < 700 or STUDENT.search(x): continue
                m = re.search(r"[“\"]([^”\"]{8,220})[”\"]", x)
                t = m[1] if m else re.split(r"\s*(?:\(|\. |, (?=[A-Z][\w&. ]+(?:Press|Books|University|Publish))|, (?=\d{4})|; )", re.sub(r"^\d{4}[.:]?\s*", "", x))[0]
                t = re.sub(r"^(?:co-?)?(?:author|editor|contributor|translator)(?: and (?:co-?)?(?:author|editor))?,\s*", "", t.strip(" .,;:*•–-"), flags=re.I)
                t = re.sub(r",?\s+(?:eds?|trans)$", "", t)
                if t.isupper() or re.match(r"(editor|author)\b", t, re.I) or re.search(r"\b[A-Z][a-z]+ [A-Z]{1,2},", t): continue
                y = re.findall(r"\b(19[5-9]\d|20[0-3]\d)\b", x)
                key = re.sub(r"\W", "", t.lower())
                if len(t.split()) < 3 or len(t) > 220 or key in seen or re.match(r"(forthcoming|in progress|click|view|see|download|with)\b", t, re.I): continue
                seen.add(key); out.append([t, "Faculty page" + (f", {y[-1]}" if y else ""), "", ""])
    return out[:60]

SITE_INST = {"candler": "Candler", "oxford": "Oxford", "oxfordhss": "Oxford"}

def degrees_of(rows):
    t = " ".join(x for r in rows for k, v in (r.get("sections") or {}).items() if "education" in k or "degree" in k for x in v) + " " + " ".join(r["name"] for r in rows)
    got = [d for d, p in DEG if re.search(p, t)]
    return "; ".join(got[:4])

def words(t):
    return re.findall(r"[a-z]{3,}", t.lower())

def terms(t):
    w = words(t)
    return [x for x in w if x not in STOP] + [f"{a} {b}" for a, b in zip(w, w[1:]) if a not in STOP and b not in STOP]

def main():
    raw = json.load(open(HERE / "humanities_raw.json", encoding="utf-8"))
    pubs = json.load(open(HERE / "humanities_papers.json", encoding="utf-8"))
    U = pack.unpack(json.load(open(ROOT / "src/data/atlasdata.json", encoding="utf-8")))
    links = json.load(open(ROOT / "src/data/atlaslinks.json", encoding="utf-8"))["people"]
    P, st = U["pis"], collections.Counter()
    cur, dropped = people(raw)
    by_email = {e.lower(): i for i, p in enumerate(P) for e in [p.get("e")] + (p.get("email_aliases") or []) if e}
    by_name = collections.defaultdict(list)
    for i, p in enumerate(P):
        by_name[name_key(p["n"])].append(i)
    generic = collections.Counter(r["email"] for _, rows in cur for r in {(x["name"], x["email"]): x for x in rows}.values() if r["email"])
    new, merges, review, idx_of = [], [], [], {}
    updates = []
    for key, rows in cur:
        rows.sort(key=lambda r: ["core", "visiting", "postdoc", "affiliated", "emeritus"].index(role(r)))
        depts = list(dict.fromkeys(r["dept"] for r in rows))
        name = max((clean_name(r["name"]) for r in rows), key=lambda n: (n[:1].isupper(), len(n)))
        emails = list(dict.fromkeys(r["email"] for r in rows if re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]+", r["email"]) and generic[r["email"]] <= len(rows)))
        link = next((r["profile"] for r in rows if r.get("sections")), "") or next((r["profile"] for r in rows if r["profile"]), "") or rows[0]["listed"]
        title = max((r["title"] for r in rows), key=lambda t: (bool(re.search("professor|lecturer|instructor", t, re.I)), len(t)))
        hit = next((by_email[e] for e in emails if e in by_email), None)
        how = "email"
        if hit is None and SAME.get(key) in by_name.get(key, []):
            hit, how = SAME[key], "checked by hand"
        insts = list(dict.fromkeys(SITE_INST.get(r["site"], "ECAS") for r in rows))
        works = listed_works(rows)
        if hit is None:
            hum = [i for i in by_name.get(key, []) if P[i]["l"] == 6]
            if len(hum) == 1: hit, how = hum[0], "already a humanities record"
        if hit is None:
            col = [i for i in by_name.get(key, []) if {U["insts"][x]["k"] for x in P[i]["i"]} & set(insts)]
            if len(col) == 1: hit, how = col[0], "same name, same college"
            # an associated-faculty page that gives no email lists people whose home is another Emory unit
            elif len(by_name.get(key, [])) == 1 and not emails and all(r["listed"].endswith("faculty-other.html") or role(r) == "affiliated" for r in rows):
                hit, how = by_name[key][0], "associated faculty, one person by that name"
        if hit is not None and P[hit]["l"] == 6:
            idx_of[key] = hit
            updates.append({"id": hit, "name": P[hit]["n"], "depts": [d for d in depts if d not in {U["depts"][x]["n"] for x in P[hit]["d"]}], "insts": insts,
                            "papers": works if not P[hit]["p"] and P[hit]["n"] not in NO_OPENALEX or not P[hit]["p"] else []})
            continue
        if hit is None and by_name.get(key):
            # same first and last name, no shared address: joint appointments are few, so a person decides
            for i in by_name[key]:
                review.append({"why": "same name as an existing person, different email", "name": name, "existing": P[i]["n"], "id": i,
                               "depts": depts, "existing_depts": [U["depts"][d]["n"] for d in P[i]["d"]][:4], "emails": [emails[:1], P[i].get("e")]})
        elif hit is not None and name_key(P[hit]["n"])[1] != key[1]:
            review.append({"why": "same email, other surname", "name": name, "existing": P[hit]["n"], "id": hit}); hit = None
        if hit is not None:
            merges.append({"id": hit, "name": P[hit]["n"], "depts": depts, "insts": insts, "by": how}); idx_of[key] = hit
            continue
        bio = bio_of(rows, st)
        topics = topics_of(rows)
        fd = bio if title.lower()[:30] in bio.lower() else fix(f"{title}. {bio}")
        o = pubs.get("|".join(key), {})
        papers = [[fix(t), f"{src}{', ' + str(y) if y else ''}", "", ""] for t, src, y, _ in o.get("papers", [])]
        if not papers: papers = works
        anth = is_social(rows)                                         # the wet/dry model places social scientists
        rec = {"n": name, "i": insts, "d": depts, "l": 0 if anth else 6, "c": None, "cf": None, "cr": "wet/dry model wd-2026.10.1" if anth else "Humanities faculty: the wet/dry setting does not apply",
               "l0": None, "c0": None, "l31": None, "e": emails[0] if emails else "", "p": papers, "w": [], "s": [],
               "ev": {"model": "not applicable", "n_titles": len(papers), "n_grants": 0, "why_unclassified": "humanities faculty: the wet/dry setting does not apply"}}
        if topics: rec["t"] = topics
        g = degrees_of(rows)
        if g: rec["g"] = g
        rec["_link"], rec["_fd"], rec["_key"], rec["_works"] = link, fd, "|".join(key), [w[3] for w in o.get("papers", [])] if o.get("papers") else []
        idx_of[key] = len(P) + len(new)
        new.append(rec)
    # ---- topic vectors: tf-idf over the atlas vocabulary, adding terms two or more humanities people share
    def text(p, fd): return " . ".join([" . ".join(p.get("t") or []), fd or "", " . ".join(x[0] for x in p["p"])])
    docs = [collections.Counter(terms(text(r, r["_fd"]) + " . " + " . ".join(r["d"]))) for r in new]
    dfh = collections.Counter(t for d in docs for t in d)
    dfa = collections.Counter()
    for i, p in enumerate(P):
        dfa.update(set(terms(text(p, (links[i] or {}).get("fd")))))
    vocab = {v: k for k, v in enumerate(U["vocab"])}
    names = {w for r in new for w in words(r["n"])}
    N, added = len(P) + len(new), []
    for r, d in zip(new, docs):
        sc = []
        for t, n in d.items():
            if any(w in names and w not in vocab for w in t.split()) or (t not in vocab and dfh[t] < 2) or dfh[t] > .25 * len(new): continue
            sc.append((round((1 + math.log(n)) * math.log(N / (1 + dfa[t] + dfh[t])) * (1.25 if " " in t else 1), 3), t))
        for v, t in sorted(sc, key=lambda x: (-x[0], x[1]))[:28]:
            if t not in vocab:
                vocab[t] = len(vocab); added.append(t)
            r["w"] += [vocab[t], v]
    # ---- the 18 most similar people, over old and new alike
    vec = [dict(zip(p["w"][::2], p["w"][1::2])) for p in P] + [dict(zip(r["w"][::2], r["w"][1::2])) for r in new]
    norm = [math.sqrt(sum(x * x for x in v.values())) or 1 for v in vec]
    inv = collections.defaultdict(list)
    for i, v in enumerate(vec):
        for t, x in v.items(): inv[t].append((i, x / norm[i]))
    for j, r in enumerate(new):
        me, dot, sh = len(P) + j, collections.Counter(), collections.defaultdict(list)
        for t, x in vec[me].items():
            for i, y in inv[t]:
                if i != me: dot[i] += x / norm[me] * y; sh[i].append((x * y, t))
        top = dot.most_common(18)
        r["s"] = [[i, round(s / top[0][1], 2), [t for _, t in sorted(sh[i], reverse=True)[:6]]] for i, s in top if s > .02]
    # ---- co-authored works: the same OpenAlex record on two people
    byw = collections.defaultdict(set)
    title = {}
    for r in new:
        for w, p in zip(r["_works"], r["p"]): byw[w].add(idx_of[tuple(r["_key"].split("|"))]); title[w] = p[0]
    pairs = collections.defaultdict(list)
    for w, ids in byw.items():
        if 1 < len(ids) <= 8:
            L = sorted(ids)
            for a in range(len(L)):
                for b in L[a + 1:]: pairs[(L[a], b)].append(title[w])
    shared = [[a, b, t] for (a, b), t in sorted(pairs.items())]
    # ---- validation
    bad = []
    need = ["n", "i", "d", "l", "c", "cr", "ev", "p", "w", "s"]
    seen = collections.Counter(name_key(r["n"]) for r in new)
    for r in new:
        if any(k not in r for k in need) or not r["n"] or not r["d"] or not r["_link"]: bad.append(("missing", r["n"]))
        blob = json.dumps(r, ensure_ascii=False)
        if re.search("\ufffd|Ã[\u0080-\u00bf]|â€|&(?:amp|nbsp|#\\d+);|<[a-z/]", blob): bad.append(("broken text", r["n"]))
        if seen[name_key(r["n"])] > 1: bad.append(("duplicate name", r["n"]))
        if len(r["n"].split()) < 2 or re.search(r"\d|,", r["n"]): bad.append(("odd name", r["n"]))
        health = [p[0] for p in r["p"] if re.search(r"clinical|patients|disease|hiv|nutrition|cancer|surg|vaccin|hospital", p[0], re.I)]
        if len(health) >= 3 and len(health) > .25 * len(r["p"]): review.append({"why": "many health titles: check it is one person", "name": r["n"], "depts": r["d"], "n": f"{len(health)}/{len(r['p'])}"})
    out = {"updates": updates, "depts": sorted({(d, SITE_INST.get(next(r["site"] for r in raw if r["dept"] == d), "ECAS")) for r in new + merges + updates for d in (r["d"] if "d" in r else r["depts"])}), "vocab_added": added, "new": new, "merges": merges, "shared": shared, "review": review}
    (HERE / "humanities_atlas.json").write_text(json.dumps(out, ensure_ascii=False), "utf-8")
    json.loads((HERE / "humanities_atlas.json").read_text("utf-8"))
    print("current faculty", len(cur), "| new", len(new), "| merged joint appointments", len(merges), "| left out (affiliated, emeritus)", len(dropped))
    print("updated humanities records", len(updates), "gaining departments", sum(bool(u["depts"]) for u in updates), "gaining listed works", sum(bool(u["papers"]) for u in updates))
    print("departments", len(out["depts"]), "| with email", sum(bool(r["e"]) for r in new), "| with bio", sum(len(r["_fd"]) > 200 for r in new), "| with topics", sum("t" in r for r in new),
          "| with papers", sum(bool(r["p"]) for r in new), "| topic vector", sum(bool(r["w"]) for r in new), "| new vocabulary", len(added), "| co-author ties", len(shared))
    print("student or phone sentences removed", st["bio sentences removed"], "| ERRORS", len(bad), bad[:8])
    print("review", len(review), collections.Counter(r["why"] for r in review))
    for r in review[:20]: print("  ", {k: v for k, v in r.items() if k != "why"})
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main())
