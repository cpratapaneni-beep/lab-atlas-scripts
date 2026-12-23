#!/usr/bin/env python3
"""Meaning-search vectors: src/data/atlasvec.b64 + src/data/atlasvec.meta.json.

One int8 vector per investigator, in PIS order (the index is the id), base64 on one line, no newline.
The page (src/core/features.js, v95Vectors) refuses the block unless meta.count == PIS.length and meta.namesHash
equals sha256 of the names joined by "\\n" (see pack.vec_name).

Document text recipe (reconstructed; no generator was in the repo). Verified against the vectors shipped since v111
by re-embedding people from the v111 data: see FEATURE_SPECS.md, "atlasvec".

    ". ".join(x for x in [
        " ".join(DEPTS[j].n for j in p.d),          # units, space-joined
        " ".join(INSTS[j].label for j in p.i),      # institutions (full labels), space-joined
        " ".join(p.t or []),                        # declared topics, space-joined
        facultyDesc(p),                             # atlaslinks.people[id].fd or ""
        " ".join(p.gn or []),                       # grant titles, space-joined
        ". ".join(title for title, *_ in p.p),      # paper titles in stored order, ". "-joined
    ] if x)

Embedding: Xenova/bge-small-en-v1.5, q8 ONNX, @huggingface/transformers 3.8.1, CLS pooling, L2-normalized,
int8 = clamp(round(x * 127)). No instruction prefix for documents (the page prefixes queries).

    python3 pipeline/vectors.py build   [--dry-run] [--append]    # write atlasvec.b64 + atlasvec.meta.json
    python3 pipeline/vectors.py verify  [--sample 50] [--html OLD.html]   # cosine agreement with stored vectors
    python3 pipeline/vectors.py meta                              # print the data-meta the current files imply

Embeddings are cached by sha256(text) in pipeline/.cache/vec_cache.json, so a rebuild only embeds changed texts.
Requires: node >= 18 and `npm install --prefix pipeline/vectors` (pins @huggingface/transformers 3.8.1); the model
(~34 MB) downloads from huggingface.co into pipeline/.cache/hf on first use.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import random
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pack  # noqa: E402

HERE = Path(__file__).resolve().parent
CACHE = HERE / ".cache"
VEC_CACHE = CACHE / "vec_cache.json"
EMBED = HERE / "vectors" / "embed.mjs"
DIMS, SCALE = 384, 127
MODEL = "Xenova/bge-small-en-v1.5"
LIBRARY = "@huggingface/transformers@3.8.1"
DTYPE = "q8"
RECIPE = ("atlasvec-doc-v1|units.n:' '|insts.label:' '|t:' '|facultyDesc|gn:' '|p.title:'. '|parts:'. '|"
          "bge-small-en-v1.5 q8 cls normalize|int8 round(x*127)")


# ---------------------------------------------------------------- recipe
def doc_text(p: dict, depts: list, insts: list, fd: str) -> str:
    parts = [
        " ".join(depts[j]["n"] for j in p.get("d") or []),
        " ".join(insts[j]["label"] for j in p.get("i") or []),
        " ".join(p.get("t") or []),
        fd or "",
        " ".join(p.get("gn") or []),
        ". ".join(e[0] for e in p.get("p") or []),
    ]
    return ". ".join(x for x in parts if x)


def fdesc(links_people: list, i: int) -> str:
    x = links_people[i] if i < len(links_people) else {}
    return str(x.get("fd")) if x and x.get("fd") else ""


def texts_for(U: dict, links: dict) -> list[str]:
    lp = links.get("people") or []
    return [doc_text(p, U["depts"], U["insts"], fdesc(lp, i)) for i, p in enumerate(U["pis"])]


def desc_hash(U: dict, links: dict) -> str:
    """sha256(JSON.stringify(PIS.map(facultyDesc))) - reproduces the shipped descHash on the v111 data."""
    lp = links.get("people") or []
    arr = [fdesc(lp, i) for i in range(len(U["pis"]))]
    return hashlib.sha256(json.dumps(arr, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def recipe_hash() -> str:
    return hashlib.sha256(RECIPE.encode()).hexdigest()


def model_revision() -> str | None:
    """sha256 of the q8 ONNX file, as recorded in the shipped meta's modelRevision."""
    for f in (CACHE / "hf").glob("**/onnx/model_quantized.onnx"):
        return hashlib.sha256(f.read_bytes()).hexdigest()
    return None


# ---------------------------------------------------------------- embedding
def _sha(t: str) -> str:
    return hashlib.sha256(t.encode()).hexdigest()


def load_cache() -> dict:
    try:
        return json.loads(VEC_CACHE.read_text())
    except Exception:  # noqa: BLE001
        return {}


def embed(texts: list[str], cache: dict | None = None) -> list[bytes]:
    """Embed texts (int8 bytes each), using and filling the sha256(text) cache."""
    cache = load_cache() if cache is None else cache
    todo = sorted({t for t in texts if _sha(t) not in cache})
    if todo:
        if not (HERE / "vectors" / "node_modules" / "@huggingface" / "transformers").exists():
            raise SystemExit("blocked: run `npm install --prefix pipeline/vectors` first (needs registry.npmjs.org)")
        with tempfile.TemporaryDirectory() as td:
            fin, fout = Path(td) / "in.json", Path(td) / "out.bin"
            fin.write_text(json.dumps(todo, ensure_ascii=False))
            print(f"embedding {len(todo)} texts with {MODEL} ({DTYPE}) ...", file=sys.stderr)
            subprocess.run(["node", str(EMBED), str(fin), str(fout), "--cache", str(CACHE / "hf")], check=True)
            raw = fout.read_bytes()
        for k, t in enumerate(todo):
            cache[_sha(t)] = base64.b64encode(raw[k * DIMS:(k + 1) * DIMS]).decode()
        CACHE.mkdir(exist_ok=True)
        VEC_CACHE.write_text(json.dumps(cache))
    return [base64.b64decode(cache[_sha(t)]) for t in texts]


def cosine_i8(a: bytes, b: bytes) -> float:
    va = [x - 256 if x > 127 else x for x in a]
    vb = [x - 256 if x > 127 else x for x in b]
    dot = sum(x * y for x, y in zip(va, vb))
    na, nb = math.sqrt(sum(x * x for x in va)), math.sqrt(sum(x * x for x in vb))
    return dot / (na * nb) if na and nb else 0.0


# ---------------------------------------------------------------- IO
def read_current(data_dir: Path):
    P = pack.load_json(data_dir / "atlasdata.json")
    U = pack.unpack(P)
    links = pack.load_json(data_dir / "atlaslinks.json")
    raw = base64.b64decode((data_dir / "atlasvec.b64").read_text().strip())
    meta = pack.load_vec_meta(data_dir)
    return U, links, raw, meta


def blocks_from_html(path: Path) -> dict:
    h = path.read_text(encoding="utf-8")
    out = {}
    for m in re.finditer(r'<script id="([^"]+)" type="application/(json|octet-stream)"[^>]*>', h):
        body = h[m.end():h.index("</script>", m.end())]
        out[m.group(1)] = body if m.group(2) == "octet-stream" else json.loads(body)
    return out


def make_meta(U, links, count) -> dict:
    return {"model": MODEL, "modelRevision": model_revision() or "unknown", "library": LIBRARY, "dtype": DTYPE,
            "dims": DIMS, "count": count, "scale": SCALE, "namesHash": pack.names_hash(U["pis"]),
            "recipeHash": recipe_hash(), "descHash": desc_hash(U, links)}


# ---------------------------------------------------------------- commands
def cmd_build(a):
    dd = Path(a.data_dir)
    U, links, raw, meta = read_current(dd)
    n = len(U["pis"])
    texts = texts_for(U, links)
    old_n = (meta or {}).get("count", 0)
    prefix_ok = bool(meta) and len(raw) == old_n * DIMS and \
        pack.names_hash(U["pis"][:old_n]) == meta.get("namesHash")
    keep = old_n if (a.append and prefix_ok) else 0
    cache = load_cache()
    missing = sum(1 for t in texts[keep:] if _sha(t) not in cache)
    print(f"investigators {n}; vectors on file {old_n} (names prefix {'matches' if prefix_ok else 'differs'}); "
          f"mode {'append' if keep else 'full'}; to embed {missing} (cached {n - keep - missing})")
    if a.dry_run:
        return 0
    vecs = embed(texts[keep:], cache)
    out = raw[:keep * DIMS] + b"".join(vecs)
    assert len(out) == n * DIMS
    (dd / "atlasvec.b64").write_text(base64.b64encode(out).decode())
    m = make_meta(U, links, n)
    if keep:
        m["descHash"] = desc_hash(U, links)  # descriptions of the whole current set
    (dd / "atlasvec.meta.json").write_text(json.dumps(m, indent=1) + "\n")
    print(f"wrote {dd / 'atlasvec.b64'} ({n} x {DIMS}) and atlasvec.meta.json")
    print(json.dumps(m))
    return 0


def cmd_verify(a):
    """Re-embed a sample with the recipe and compare to the stored vectors (from src/data or an old page)."""
    if a.html:
        b = blocks_from_html(Path(a.html))
        U, links = pack.unpack(b["atlasdata"]), b["atlaslinks"]
        raw = base64.b64decode(b["atlasvec"].strip())
    else:
        U, links, raw, _ = read_current(Path(a.data_dir))
    n = len(raw) // DIMS
    rnd = random.Random(a.seed)
    ids = sorted(rnd.sample(range(n), min(a.sample, n)))
    texts = texts_for(U, links)
    vecs = embed([texts[i] for i in ids])
    cos = sorted((cosine_i8(v, raw[i * DIMS:(i + 1) * DIMS]), i) for v, i in zip(vecs, ids))
    xs = [c for c, _ in cos]
    print(f"sample {len(xs)} of {n}: mean cos {sum(xs) / len(xs):.4f}, median {xs[len(xs) // 2]:.4f}, "
          f"min {xs[0]:.4f}; >=0.995: {sum(x >= 0.995 for x in xs)}, >=0.99: {sum(x >= 0.99 for x in xs)}")
    print("lowest:", ", ".join(f"{i}:{c:.3f}" for c, i in cos[:5]))
    return 0


def cmd_meta(a):
    dd = Path(a.data_dir)
    U, links, raw, meta = read_current(dd)
    print(json.dumps({"on_file": meta, "current_data": make_meta(U, links, len(raw) // DIMS)}, indent=1))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=str(pack.DATA_DIR))
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("build")
    s.add_argument("--dry-run", action="store_true")
    s.add_argument("--append", action="store_true", help="keep the vectors on file, embed only new ids")
    s.set_defaults(fn=cmd_build)
    s = sub.add_parser("verify")
    s.add_argument("--sample", type=int, default=50)
    s.add_argument("--seed", type=int, default=20261216)
    s.add_argument("--html", help="an older atlas page whose data the stored vectors were built from")
    s.set_defaults(fn=cmd_verify)
    s = sub.add_parser("meta")
    s.set_defaults(fn=cmd_meta)
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
