"""PubMed (NCBI E-utilities): publications, recency and co-authorship, per investigator.

Wraps the v118 pipeline in scripts/pubmed/ instead of rewriting it:
  names.query        the per-person search: (Surname, Given*[FAU]) AND (Emory[ad] OR CHOA[ad] OR Yerkes[ad] OR Winship[ad])
  fetch.parse        PubMed XML -> {pmid, title, year, journal, doi, authors[[last, fore, initials, [affs]]]}
                     (loaded with common.script_defs, because fetch.py runs its crawl at import)
  verify.author_match + verify.EMORY
                     keep a paper only when one author is this person by name AND that author's own affiliation is
                     Emory or a partner
Requests go through common.Http (cached under pipeline/.cache/http, <= 3 requests/s, the NCBI limit without a key).

Per investigator it reports: verified PMIDs, the ones not on file (added), the most recent year (recency), and
co-author pairs inside the sample (two atlas people on one verified paper), compared with src/data pubs edges.
Same-name disambiguation (scripts/pubmed/disambig.py) and the merge into atlasdata (merge.py) stay the v118
full-run steps documented in FEATURE_SPECS.md; this source stages its findings in pipeline/out/pubmed.json.
"""
from __future__ import annotations

import collections
import json
import urllib.parse

from common import ROOT, Atlas, Diff, Http, pick_ids, script_defs

NAME = "pubmed"
EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"
SP = ROOT / "scripts" / "pubmed"


def _libs():
    names = script_defs(SP / "names.py", ["ascii_", "parts", "query"])
    fetch = script_defs(SP / "fetch.py", ["txt", "parse"])
    verify = script_defs(SP / "verify.py", ["norm", "given_ok", "author_match"], {"parts": names.parts})
    return names, fetch, verify


def esearch(http: Http, term: str) -> list[int]:
    body = urllib.parse.urlencode({"db": "pubmed", "retmode": "json", "retmax": 10000, "term": term}).encode()
    r = http.request(EUTILS + "esearch.fcgi", data=body, method="POST",
                     headers={"Content-Type": "application/x-www-form-urlencoded"})
    if r["status"] != 200:
        raise RuntimeError(f"esearch HTTP {r['status']} {r.get('error', '')}")
    return [int(x) for x in json.loads(r["body"])["esearchresult"].get("idlist", [])]


def efetch(http: Http, fetch, pmids: list[int]) -> dict[str, dict]:
    out = {}
    for k in range(0, len(pmids), 150):
        ch = sorted(pmids[k:k + 150])
        body = urllib.parse.urlencode({"db": "pubmed", "retmode": "xml", "id": ",".join(map(str, ch))}).encode()
        r = http.request(EUTILS + "efetch.fcgi", data=body, method="POST",
                         headers={"Content-Type": "application/x-www-form-urlencoded"}, timeout=120)
        if r["status"] != 200:
            raise RuntimeError(f"efetch HTTP {r['status']}")
        for rec in fetch.parse(r["body"].encode("utf-8")):
            out[str(rec["pmid"])] = rec
    return out


def run(atlas: Atlas, http: Http, limit=None, ids=None, **_):
    names, fetch, verify = _libs()
    import re
    emory = re.compile(r"emory|children'?s healthcare of atlanta|choa\b|yerkes|winship|grady (memorial|health)|"
                       r"rollins school of public health|atlanta va|atlanta veterans", re.I)
    d = Diff(NAME)
    sel = pick_ids(atlas, limit or 25, ids)
    rows, by_pmid = {}, collections.defaultdict(set)
    for i in sel:
        p = atlas.pis[i]
        d.add("checked")
        q = names.query(p["n"])
        pr = names.parts(p["n"])
        if not q or not pr:
            d.add("unmatched", p["n"])
            continue
        try:
            found = esearch(http, q)
            recs = efetch(http, fetch, found)
        except Exception as e:  # noqa: BLE001
            d.add("errors", f"{i}: {e}")
            continue
        last, firsts = pr
        keep, years = [], []
        for pm in found:
            rec = recs.get(str(pm))
            if not rec:
                continue
            hits = verify.author_match(rec, last, firsts)
            own = [af for a in hits for af in a[3]]
            if hits and any(emory.search(af) for af in own):
                keep.append(pm)
                if rec.get("year"):
                    years.append(rec["year"])
                by_pmid[pm].add(i)
        on_file = {int(e[2]) for e in p.get("p") or [] if e[2].isdigit()}
        on_years = [int(m.group(1)) for e in p.get("p") or [] for m in [re.search(r", (\d{4})$", e[1])] if m]
        new = sorted(set(keep) - on_file)
        rows[i] = {"q": q, "found": len(found), "verified": keep, "new": new,
                   "latest": max(years) if years else None, "latest_on_file": max(on_years) if on_years else None}
        if new and not on_file:
            d.add("added", f"{i}: {len(new)} papers (none on file)")
        elif new:
            d.add("updated", f"{i}: +{len(new)} papers")
        else:
            d.add("unchanged")
        if on_file and not set(keep) & on_file and keep:
            d.add("stale", f"{i}: none of the {len(on_file)} PMIDs on file came back verified")
    # co-authorship inside the sample, against the pubs edges on file
    edges = {(min(a, b), max(a, b)) for a, b, _ in atlas.D["pubs"]}
    pairs = collections.Counter()
    for pm, who in by_pmid.items():
        w = sorted(who)
        for x in range(len(w)):
            for y in range(x + 1, len(w)):
                pairs[(w[x], w[y])] += 1
    new_pairs = [k for k in pairs if k not in edges]
    d.notes.append(f"co-author pairs in sample: {len(pairs)} ({len(new_pairs)} not in pubs edges); "
                   f"http {dict(http.stats)}")
    return d, {"schema": "pubmed-1", "rows": rows,
               "pairs": [[a, b, n] for (a, b), n in sorted(pairs.items())]}
