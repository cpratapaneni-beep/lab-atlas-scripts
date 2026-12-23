#!/usr/bin/env python3
"""Pack, unpack, write and validate the atlas data blocks in src/data/.

The page reads src/data/atlasdata.json through `atlasUnpack` (src/core/state.js). This module is the exact
inverse, so offline steps can work on the plain (unpacked) object and write the packed form back:

    unpack(pack(D)) == D            for every unpacked D (key order included)
    pack(unpack(P)) == P            for the file in the repo (checked by `roundtrip`)

$pack format (version 1)
------------------------
    D.$pack = {"v": 1, "pnamesLen": N, "flag": "r", "labels": [...]}
    D.pnames                = the shared title table: the original pnames first (N of them), then every
                              other paper title in first-seen order across pis[].p
    pis[].p[k] (packed)     = [titleIdx, labelIdx, tail, pmid, flag?]
    pis[].p[k] (unpacked)   = [title, source, pmid(str), flag]
      source = labels[labelIdx]                    when tail is null
             = labels[labelIdx] + ", " + str(tail) otherwise
      tail   = int for a 4-digit year, str for any other suffix (split at the LAST ", ")
      pmid   = int when the string is a canonical decimal (no leading zero), else the string ("" for none)
      flag   = omitted when equal to $pack.flag

Serialization: every src/data/*.json file is written as
    json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
(the escape keeps the text safe inside <script type="application/json">). `dumps` below reproduces each file in
the repo byte for byte.

CLI
---
    python3 pipeline/pack.py roundtrip [--data src/data/atlasdata.json]
    python3 pipeline/pack.py validate  [--data-dir src/data] [--json]
    python3 pipeline/pack.py canon     [--data-dir src/data]   # every JSON file re-serializes byte-identically
"""
from __future__ import annotations

import argparse
import base64
import copy
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "src" / "data"
YEAR = re.compile(r"^\d{4}$")
PMID = re.compile(r"^[1-9]\d*$")


# ---------------------------------------------------------------- serialization
def dumps(obj) -> str:
    """The canonical text of a src/data JSON block (byte-identical to the files in the repo)."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def load_json(path) -> object:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path, obj) -> None:
    Path(path).write_text(dumps(obj), encoding="utf-8")


# ---------------------------------------------------------------- $pack
def unpack(P: dict) -> dict:
    """Python port of atlasUnpack (src/core/state.js). Returns a new object; P is not modified."""
    D = copy.deepcopy(P)
    pack = D.get("$pack")
    if not pack:
        return D
    if pack.get("v") != 1:
        raise ValueError(f"atlasdata pack version not supported: {pack.get('v')}")
    titles, labels, dflag = D["pnames"], pack["labels"], pack["flag"]

    def entry(e):
        src = labels[e[1]] if e[2] is None else labels[e[1]] + ", " + str(e[2])
        pmid = str(e[3]) if isinstance(e[3], int) else e[3]
        flag = e[4] if len(e) > 4 else dflag
        return [titles[e[0]], src, pmid, flag]

    for p in D["pis"]:
        if p.get("p"):
            p["p"] = [entry(e) for e in p["p"]]
    D["pnames"] = titles[: pack["pnamesLen"]]
    del D["$pack"]
    return D


def split_source(src: str):
    """source string -> (label, tail); the inverse of the label/tail join in atlasUnpack."""
    i = src.rfind(", ")
    if i < 0:
        return src, None
    label, tail = src[:i], src[i + 2:]
    if YEAR.match(tail):
        return label, int(tail)
    return label, tail


def pack(U: dict, flag: str = "r", labels_hint: list | None = None) -> dict:
    """Pack an unpacked atlasdata object. `labels_hint` (the previous $pack.labels) keeps label indices stable
    so a small data change produces a small diff; labels no longer used are dropped only when no hint is given."""
    D = copy.deepcopy(U)
    if "$pack" in D:
        raise ValueError("already packed")
    titles = list(D["pnames"])
    n_orig = len(titles)
    tindex: dict[str, int] = {}
    for i, t in enumerate(titles):
        tindex.setdefault(t, i)
    labels = list(labels_hint or [])
    lindex = {l: i for i, l in enumerate(labels)}

    def t_idx(t):
        if t not in tindex:
            tindex[t] = len(titles)
            titles.append(t)
        return tindex[t]

    def l_idx(l):
        if l not in lindex:
            lindex[l] = len(labels)
            labels.append(l)
        return lindex[l]

    for p in D["pis"]:
        if not p.get("p"):
            continue
        out = []
        for title, src, pmid, f in p["p"]:
            label, tail = split_source(src)
            pm = int(pmid) if isinstance(pmid, str) and PMID.match(pmid) else pmid
            e = [t_idx(title), l_idx(label), tail, pm]
            if f != flag:
                e.append(f)
            out.append(e)
        p["p"] = out
    D["pnames"] = titles
    D["$pack"] = {"v": 1, "pnamesLen": n_orig, "flag": flag, "labels": labels}
    return D


def repack_like(U: dict, P_old: dict) -> dict:
    """Pack U reusing P_old's label table and flag (the normal way an offline step writes atlasdata.json)."""
    pk = P_old.get("$pack") or {}
    return pack(U, flag=pk.get("flag", "r"), labels_hint=pk.get("labels"))


# ---------------------------------------------------------------- names hash (atlasvec data-meta)
NO_FIRST = re.compile(r"^\(no\s*first\s*name\)\s*", re.I)


def vec_name(p: dict) -> str:
    """Name as v95NamesHash (src/core/features.js) reads it."""
    return NO_FIRST.sub("", str(p.get("n") or "")).strip() or "Name not recorded"


def names_hash(pis: list) -> str:
    return hashlib.sha256("\n".join(vec_name(p) for p in pis).encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- validation
REQUIRED_PI = {"n": str, "i": list, "d": list, "l": int, "cr": str, "p": list, "ev": dict, "w": list, "s": list,
               "l0": (int, type(None)), "l31": (int, type(None)), "c": (float, int, type(None)),
               "c0": (float, int, type(None)), "cf": (int, type(None))}
OPTIONAL_PI = {"e": str, "g": str, "u": str, "b": str, "cf0": int, "cap": int, "gn": list, "nih": list, "m": int,
               "a": int, "status": str, "designation": str, "lp": int, "t": list, "v118": str, "v118names": list,
               "merge_aliases": list, "email_aliases": list, "fx": dict, "gx": list, "neh": list}
EV_KEYS = {"model", "P", "n_titles", "n_grants", "title_mean", "wet_titles", "most_wet", "most_dry", "mix",
           "dry_terms", "wet_terms", "dry_method_title", "why_unclassified", "nudge", "added"}


class Report:
    def __init__(self):
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.stats: dict = {}

    def err(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        self.warnings.append(msg)


def _rng(r: Report, what, x, n):
    if not isinstance(x, int) or isinstance(x, bool) or not (0 <= x < n):
        r.err(f"{what}: index {x!r} out of range 0..{n - 1}")


def validate_packed(P: dict, r: Report) -> None:
    pk = P.get("$pack")
    if not pk:
        r.err("atlasdata: $pack missing (the page expects the packed form)")
        return
    for k in ("v", "pnamesLen", "flag", "labels"):
        if k not in pk:
            r.err(f"$pack.{k} missing")
    nt, nl = len(P["pnames"]), len(pk["labels"])
    if not (0 <= pk["pnamesLen"] <= nt):
        r.err(f"$pack.pnamesLen {pk['pnamesLen']} > len(pnames) {nt}")
    for id_, p in enumerate(P["pis"]):
        for k, e in enumerate(p.get("p") or []):
            w = f"pis[{id_}].p[{k}]"
            if not isinstance(e, list) or len(e) not in (4, 5):
                r.err(f"{w}: packed entry must be [title, label, tail, pmid, flag?]")
                continue
            _rng(r, w + " title", e[0], nt)
            _rng(r, w + " label", e[1], nl)
            if not (e[2] is None or isinstance(e[2], (int, str))):
                r.err(f"{w}: tail must be null, int or str")
            if not isinstance(e[3], (int, str)):
                r.err(f"{w}: pmid must be int or str")


def validate(U: dict, r: Report, links=None, vec_meta=None, vec_bytes=None) -> None:
    """Validate the UNPACKED atlasdata object (+ optional sibling blocks)."""
    for k in ("insts", "dedges", "depts", "pis", "grants", "gnames", "pubs", "pnames", "vocab", "gdbbs", "wd"):
        if k not in U:
            r.err(f"atlasdata.{k} missing")
    pis, depts, insts = U["pis"], U["depts"], U["insts"]
    NP, ND, NI, NV = len(pis), len(depts), len(insts), len(U["vocab"])
    NPN, NGN = len(U["pnames"]), len(U["gnames"])
    r.stats.update(pis=NP, depts=ND, insts=NI, vocab=NV, pnames=NPN, gnames=NGN, pubs=len(U["pubs"]),
                   grants=len(U["grants"]), dedges=len(U["dedges"]))
    for j, d in enumerate(depts):
        _rng(r, f"depts[{j}].i (institution)", d.get("i"), NI)
        if not d.get("n"):
            r.err(f"depts[{j}] has no name")
    for a, b, w in U["dedges"]:
        _rng(r, "dedges a", a, ND)
        _rng(r, "dedges b", b, ND)
    for nm, tbl, nt in (("pubs", U["pubs"], NPN), ("grants", U["grants"], NGN)):
        for k, (a, b, xs) in enumerate(tbl):
            _rng(r, f"{nm}[{k}] a", a, NP)
            _rng(r, f"{nm}[{k}] b", b, NP)
            for x in xs:
                _rng(r, f"{nm}[{k}] title", x, nt)
    names = {}
    for id_, p in enumerate(pis):
        w = f"pis[{id_}]"
        for k, t in REQUIRED_PI.items():
            if k not in p:
                r.err(f"{w}: missing {k}")
            elif not isinstance(p[k], t) or isinstance(p[k], bool):
                r.err(f"{w}.{k}: wrong type {type(p[k]).__name__}")
        for k, v in p.items():
            if k in REQUIRED_PI:
                continue
            if k not in OPTIONAL_PI:
                r.warn(f"{w}: unknown key {k}")
            elif not isinstance(v, OPTIONAL_PI[k]):
                r.err(f"{w}.{k}: wrong type {type(v).__name__}")
        if not str(p.get("n", "")).strip():
            r.err(f"{w}: empty name")
        names.setdefault(p.get("n"), []).append(id_)
        for x in p.get("i", []):
            _rng(r, w + ".i", x, NI)
        for x in p.get("d", []):
            _rng(r, w + ".d", x, ND)
        if p.get("l") not in range(7):
            r.err(f"{w}.l: {p.get('l')} not a LAB index 0..6")
        if p.get("l31") not in (None, 0, 1, 2, 3):
            r.err(f"{w}.l31: {p.get('l31')}")
        for k in ("c", "c0", "cf", "cf0"):
            v = p.get(k)
            if v is not None and not (0 <= v <= 100):
                r.err(f"{w}.{k}: {v} outside 0..100")
        if p.get("e") and not re.match(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", p["e"], re.I):
            r.warn(f"{w}.e malformed")
        for k, e in enumerate(p.get("p") or []):
            if not (isinstance(e, list) and len(e) == 4 and all(isinstance(x, str) for x in e)):
                r.err(f"{w}.p[{k}]: unpacked entry must be 4 strings")
            elif e[2] and not e[2].isdigit():
                r.err(f"{w}.p[{k}]: pmid {e[2]!r} not numeric")
        wv = p.get("w") or []
        if len(wv) % 2:
            r.err(f"{w}.w: odd length")
        for k in range(0, len(wv) - 1, 2):
            _rng(r, w + ".w term", wv[k], NV)
        for k, s in enumerate(p.get("s") or []):
            if not (isinstance(s, list) and len(s) == 3):
                r.err(f"{w}.s[{k}] must be [id, score, [vocab]]")
                continue
            _rng(r, w + ".s id", s[0], NP)
            for x in s[2]:
                _rng(r, w + ".s term", x, NV)
        ev = p.get("ev") or {}
        for k in ev:
            if k not in EV_KEYS:
                r.warn(f"{w}.ev: unknown key {k}")
        if "P" in ev and not (0 <= ev["P"] <= 1):
            r.err(f"{w}.ev.P {ev['P']} outside 0..1")
        for g in p.get("nih") or []:
            if not (isinstance(g, list) and len(g) == 8):
                r.err(f"{w}.nih entry must have 8 fields")
            elif g[7] not in ("active", "recent_ended", "ended"):
                r.warn(f"{w}.nih status {g[7]!r}")
    dup = {n: ids for n, ids in names.items() if len(ids) > 1}
    r.stats["duplicate_names"] = len(dup)
    if links is not None:
        lp = links.get("people") or []
        if len(lp) != NP:
            r.err(f"atlaslinks.people has {len(lp)} entries, atlasdata.pis has {NP}")
    if vec_meta is not None:
        if vec_meta.get("count") != NP:
            r.warn(f"atlasvec: meta.count {vec_meta.get('count')} != {NP} investigators (meaning search refuses it)")
        if vec_meta.get("namesHash") != names_hash(pis):
            r.warn("atlasvec: namesHash does not match PIS names")
        if vec_bytes is not None and len(vec_bytes) != vec_meta.get("count", 0) * vec_meta.get("dims", 0):
            r.err(f"atlasvec: {len(vec_bytes)} bytes != count*dims")


def load_vec_meta(data_dir: Path):
    """The current data-meta: src/data/atlasvec.meta.json if present, else the one in build.manifest.json."""
    f = data_dir / "atlasvec.meta.json"
    if f.exists():
        return load_json(f)
    import html
    man = load_json(ROOT / "build.manifest.json")
    for e in man["entries"]:
        m = re.search(r"<script id=\"atlasvec\"[^>]*data-meta='([^']*)'", e.get("text", ""))
        if m:
            return json.loads(html.unescape(m.group(1)))
    return None


# ---------------------------------------------------------------- CLI
def cmd_roundtrip(a):
    path = Path(a.data)
    text = path.read_text(encoding="utf-8")
    P = json.loads(text)
    U = unpack(P)
    P2 = repack_like(U, P)
    same_obj = P2 == P
    same_text = dumps(P2) == text
    U2 = unpack(P2)
    print(f"unpack->repack equal object: {same_obj}; byte-identical text: {same_text}; "
          f"unpack(repack) == unpack: {U2 == U}")
    fresh = pack(U)
    print(f"fresh pack (no label hint) equals input: {fresh == P}")
    return 0 if (same_obj and same_text and U2 == U) else 1


def cmd_validate(a):
    dd = Path(a.data_dir)
    r = Report()
    P = load_json(dd / "atlasdata.json")
    validate_packed(P, r)
    U = unpack(P)
    links = load_json(dd / "atlaslinks.json")
    meta = load_vec_meta(dd)
    vb = base64.b64decode((dd / "atlasvec.b64").read_text().strip())
    validate(U, r, links=links, vec_meta=meta, vec_bytes=vb)
    for f in sorted(dd.glob("*.json")):
        try:
            load_json(f)
        except Exception as e:  # noqa: BLE001
            r.err(f"{f.name}: invalid JSON ({e})")
    if a.json:
        print(json.dumps({"errors": r.errors, "warnings": r.warnings, "stats": r.stats}, indent=1))
    else:
        print("stats:", json.dumps(r.stats))
        print(f"{len(r.errors)} errors, {len(r.warnings)} warnings")
        for e in r.errors[:50]:
            print("  ERROR", e)
        for w in r.warnings[:50]:
            print("  warn ", w)
    return 1 if r.errors else 0


def cmd_canon(a):
    bad = 0
    for f in sorted(Path(a.data_dir).glob("*.json")):
        if f.name == "atlasvec.meta.json":  # handoff file for the orchestrator, not a page block
            continue
        t = f.read_text(encoding="utf-8")
        ok = dumps(json.loads(t)) == t
        bad += not ok
        print(f"{'ok ' if ok else 'DIFF'} {f.name}")
    return 1 if bad else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("roundtrip")
    s.add_argument("--data", default=str(DATA_DIR / "atlasdata.json"))
    s.set_defaults(fn=cmd_roundtrip)
    s = sub.add_parser("validate")
    s.add_argument("--data-dir", default=str(DATA_DIR))
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_validate)
    s = sub.add_parser("canon")
    s.add_argument("--data-dir", default=str(DATA_DIR))
    s.set_defaults(fn=cmd_canon)
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
