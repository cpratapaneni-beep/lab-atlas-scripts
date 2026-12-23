"""Shared plumbing for the offline sources in pipeline/sources/.

- Http: one client for every source. Per-host rate limit, retries with backoff, and a disk cache of every response
  under pipeline/.cache/http/ (keyed by method + URL + body), so a rerun is free and an interrupted run resumes.
- Atlas: the current src/data blocks, unpacked once (pack.unpack), plus name lookups.
- Diff: the added / updated / stale / dead counts each source reports in --dry-run.
- script_defs: import selected functions from an existing script in scripts/ whose module body has side effects
  (several scripts/pubmed/*.py run on import), without running that body.

Never put a user's email or a student's name in a request, a cache key, an output file or a log line.
"""
from __future__ import annotations

import ast
import base64
import collections
import hashlib
import json
import os
import re
import sys
import threading
import time
import types
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CACHE = HERE / ".cache"
OUT = HERE / "out"
sys.path.insert(0, str(HERE))
import pack  # noqa: E402

UA = "Mozilla/5.0 (compatible; emory-lab-atlas-pipeline/1; offline research directory refresh)"
# seconds between requests, per host (NCBI allows 3/s without a key; Emory sites get ~1/s)
RATE = {"eutils.ncbi.nlm.nih.gov": 0.34, "api.reporter.nih.gov": 1.1}
DEFAULT_RATE = 1.0


class Http:
    def __init__(self, cache_dir: Path = CACHE / "http", offline: bool = False, refresh: bool = False):
        self.dir = Path(cache_dir)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.offline, self.refresh = offline, refresh
        self.lock = threading.Lock()
        self.last: dict[str, float] = {}
        self.stats = collections.Counter()

    def _key(self, method, url, body):
        h = hashlib.sha256(f"{method} {url}\n".encode() + (body or b"")).hexdigest()
        return self.dir / h[:2] / f"{h}.json"

    def _wait(self, host):
        gap = RATE.get(host, DEFAULT_RATE)
        with self.lock:
            now = time.time()
            t = max(now, self.last.get(host, 0) + gap)
            self.last[host] = t
        if t > now:
            time.sleep(t - now)

    def request(self, url, data=None, method=None, headers=None, tries=4, timeout=60, binary=False) -> dict:
        """Returns {"status", "url" (final), "body" (str), "cached"}. Network errors come back as status 0 and are
        not cached; HTTP errors (404, 410, 500...) are cached as answers (a dead link is a fact to record)."""
        body = data if isinstance(data, (bytes, type(None))) else json.dumps(data).encode()
        method = method or ("POST" if body else "GET")
        f = self._key(method + ("+bin" if binary else ""), url, body)
        if f.exists() and not self.refresh:
            self.stats["cache"] += 1
            r = json.loads(f.read_text(encoding="utf-8"))
            r["cached"] = True
            return r
        if self.offline:
            self.stats["offline-miss"] += 1
            return {"status": 0, "url": url, "body": "", "error": "offline and not cached", "cached": False}
        host = urllib.parse.urlsplit(url).hostname or ""
        h = {"User-Agent": UA, "Accept": "*/*"}
        if body and not isinstance(data, bytes):
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        wait, err = 2.0, ""
        for attempt in range(tries):
            self._wait(host)
            try:
                req = urllib.request.Request(url, data=body, method=method, headers=h)
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    raw = resp.read()
                    out = {"status": resp.status, "url": resp.geturl(),
                           "body": base64.b64encode(raw).decode() if binary else raw.decode("utf-8", "replace")}
                break
            except urllib.error.HTTPError as e:
                if e.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                    time.sleep(wait)
                    wait *= 2
                    continue
                out = {"status": e.code, "url": e.geturl() or url, "body": e.read().decode("utf-8", "replace")[:4000]}
                break
            except Exception as e:  # noqa: BLE001  (URLError, timeouts, TLS)
                err = str(e)[:200]
                if attempt < tries - 1:
                    time.sleep(wait)
                    wait *= 2
                    continue
                self.stats["error"] += 1
                return {"status": 0, "url": url, "body": "", "error": err, "cached": False}
        self.stats["net"] += 1
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
        out["cached"] = False
        return out

    def get(self, url, **kw):
        return self.request(url, **kw)

    def get_bytes(self, url, **kw) -> tuple[int, bytes]:
        r = self.request(url, binary=True, **kw)
        return r["status"], (base64.b64decode(r["body"]) if r["status"] == 200 else b"")

    def get_json(self, url, **kw):
        r = self.request(url, **kw)
        try:
            r["json"] = json.loads(r["body"]) if r["status"] == 200 else None
        except ValueError:
            r["json"] = None
        return r


# ---------------------------------------------------------------- the current data
class Atlas:
    """src/data as the page sees it (unpacked), loaded lazily."""

    def __init__(self, data_dir: Path = pack.DATA_DIR):
        self.dir = Path(data_dir)
        self._c = {}

    def block(self, name):
        if name not in self._c:
            obj = pack.load_json(self.dir / f"{name}.json")
            self._c[name] = pack.unpack(obj) if name == "atlasdata" else obj
        return self._c[name]

    @property
    def D(self):
        return self.block("atlasdata")

    @property
    def pis(self):
        return self.D["pis"]

    def links(self, i):
        lp = self.block("atlaslinks").get("people") or []
        return lp[i] if i < len(lp) else {}

    def write(self, name, obj):
        if name == "atlasdata":
            old = pack.load_json(self.dir / "atlasdata.json")
            obj = pack.repack_like(obj, old)
        pack.write_json(self.dir / f"{name}.json", obj)


def fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in s if not unicodedata.combining(c)).lower()


def html_text(h: str) -> str:
    """HTML fragment -> plain text with paragraph breaks (no bs4 needed for simple fragments)."""
    if not h:
        return ""
    h = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", h)
    h = re.sub(r"(?i)<br\s*/?>", "\n", h)
    h = re.sub(r"(?i)</(p|div|li|h[1-6])>", "\n\n", h)
    h = re.sub(r"(?i)<li[^>]*>", "• ", h)
    h = re.sub(r"<[^>]+>", "", h)
    import html as _h
    t = re.sub(r"<[^>]+>", "", _h.unescape(h)).replace("\xa0", " ")  # bios that arrive entity-escaped
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r" *\n *", "\n", t)
    return re.sub(r"\n{3,}", "\n\n", t).strip()


def norm_text(s: str) -> str:
    return re.sub(r"\s+", " ", fold(s or "")).strip()


# ---------------------------------------------------------------- reports
class Diff:
    """Per-source change counts against src/data. Keys follow run_all's table."""

    KINDS = ("checked", "added", "updated", "unchanged", "stale", "dead", "unmatched", "errors")

    def __init__(self, source):
        self.source = source
        self.n = collections.Counter()
        self.examples = collections.defaultdict(list)
        self.notes: list[str] = []

    def add(self, kind, example=None, n=1):
        self.n[kind] += n
        if example is not None and len(self.examples[kind]) < 5:
            self.examples[kind].append(example)

    def row(self):
        return {k: self.n.get(k, 0) for k in self.KINDS}

    def as_dict(self):
        return {"source": self.source, "counts": dict(self.n), "examples": dict(self.examples), "notes": self.notes}


def write_staging(source: str, obj) -> Path:
    OUT.mkdir(exist_ok=True)
    f = OUT / f"{source}.json"
    f.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")
    return f


# ---------------------------------------------------------------- reuse of scripts/
def script_defs(path: Path, names: list[str], extra_globals: dict | None = None) -> types.SimpleNamespace:
    """Load only the imports, constants and named functions/classes of a script, skipping its top-level code.
    Used for scripts/pubmed/fetch.py and friends, which do their work at import time."""
    path = Path(path)
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    keep = []
    for node in tree.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            keep.append(node)
        elif isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name in names:
            keep.append(node)
        elif isinstance(node, ast.Assign) and all(isinstance(t, ast.Name) and t.id.isupper() for t in node.targets):
            keep.append(node)
    mod = ast.Module(body=keep, type_ignores=[])
    g = {"__name__": f"_defs_{path.stem}", "__file__": str(path)}
    g.update(extra_globals or {})
    sys.path.insert(0, str(path.parent))
    try:
        exec(compile(mod, str(path), "exec"), g)  # noqa: S102 - our own repository's code
    finally:
        sys.path.remove(str(path.parent))
    missing = [n for n in names if n not in g]
    if missing:
        raise ImportError(f"{path.name}: {missing} not found")
    return types.SimpleNamespace(**{n: g[n] for n in names}, _globals=g)


def import_script(path: Path):
    """Import a script that has a __main__ guard (nih_reporter_verify, etd_honors, gdbbs_scrape, symposium_scrape)."""
    import importlib.util
    path = Path(path)
    sys.path.insert(0, str(path.parent))
    spec = importlib.util.spec_from_file_location(f"_script_{path.stem}", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def pick_ids(atlas: Atlas, limit: int | None, ids: str | None, seed: int = 7, pred=None) -> list[int]:
    """A reproducible sample of investigator ids (or explicit --ids 1,2,3)."""
    if ids:
        return [int(x) for x in ids.split(",") if x.strip()]
    pool = [i for i, p in enumerate(atlas.pis) if pred is None or pred(i, p)]
    if not limit or limit >= len(pool):
        return pool
    import random
    return sorted(random.Random(seed).sample(pool, limit))


def env_flag(name):
    return os.environ.get(name, "").lower() in ("1", "true", "yes")
