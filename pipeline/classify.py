#!/usr/bin/env python3
"""Wet / dry / hybrid classification: consistency checks, structured evidence, and a guarded re-run of the model.

The model itself is ml/wetdry.py (model wd-2026.10.1; see ml/README.md). This wrapper does not change it and
never writes src/data. It imports its rules (band, MIX, STATE, BANDS, CONF_CAP, _margin) so the checks and the
evidence card use the exact same definitions.

    python3 pipeline/classify.py check     [--data-dir src/data]   # every stored setting re-derived from its evidence
    python3 pipeline/classify.py evidence  [--ids 1,2] [--out pipeline/out/evidence.json]
    python3 pipeline/classify.py predict   [--out pipeline/out/wetdry_predictions.json]
        # refits wetdry.py on the gold labels against the CURRENT data and reports how many settings would change.
        # Reporting only: v118 re-collected papers, so a refit moves people whose titles changed; publishing that is
        # a model release (ml/README.md), not a pipeline step.

Stored fields per investigator (pis[i]), written by ml/apply_wetdry.py:
  l    setting: 0 unclassified, 1 wet, 2 dry, 3 hybrid, 4 leans wet, 5 leans dry (LAB in src/core/state.js)
  c    P(wet) as a percentage (null when unclassified); cf confidence the call is right, percent (null when
       unclassified or corrected); cr provenance string; l31 the old keyword score's setting; l0/c0 upstream label
  ev   evidence: model, P, n_titles, n_grants, title_mean, wet_titles, most_wet [title, p], most_dry [title, p],
       wet_terms / dry_terms (3 words, side the call landed on; both for hybrid), mix [n_bench, n_dry, n_pure_bench],
       dry_method_title, nudge {unit, r01, from}, why_unclassified, added (provenance note)
  cf0, cap  thin-evidence hold: when n_titles + n_grants <= 2, cf is held to 65% (<= 1 item) or 80% (2 items);
       cf0 keeps the model's own figure, cap = max(items, 1)
  fx   a correction by someone who knows the lab: {why, by, on, ml (model's setting), mcf (model's confidence)}
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pack  # noqa: E402

ROOT = HERE.parent
LAB_NAME = {0: "Unclassified", 1: "Wet", 2: "Dry", 3: "Hybrid", 4: "Leans wet", 5: "Leans dry"}
SIDE = {1: "wet", 4: "wet", 3: "hybrid", 2: "dry", 5: "dry", 0: None}


def wetdry_rules():
    """ml/wetdry.py's banding and confidence rules, imported without numpy/sklearn when they are missing."""
    try:
        sys.path.insert(0, str(ROOT / "ml"))
        import wetdry  # type: ignore
        return wetdry.band, wetdry.MIX, wetdry.STATE, wetdry.CONF_CAP
    except ImportError:
        # same definitions, copied from ml/wetdry.py (kept in sync by `check`, which fails if they drift)
        STATE = {"none": 0, "wet": 1, "dry": 2, "hybrid": 3, "lean_wet": 4, "lean_dry": 5}
        MIX = {"hybrid_dry_share": 0.30, "hybrid_bench_floor": 0.25, "lean_share": 0.10, "min_titles": 2}

        def band(p, b, m):
            if b["dry_side"] < p < b["wet_side"]:
                return STATE["hybrid"]
            if p >= b["wet_side"]:
                if (m["dry_share"] >= MIX["hybrid_dry_share"] and m["n_dry"] >= MIX["min_titles"]
                        and m["bench_share"] >= MIX["hybrid_bench_floor"]):
                    return STATE["hybrid"]
                if m["dry_share"] >= MIX["lean_share"] and m["n_dry"] >= MIX["min_titles"]:
                    return STATE["lean_wet"]
                return STATE["wet"]
            if m["pure_bench_share"] >= MIX["lean_share"] and m["n_pure_bench"] >= MIX["min_titles"]:
                return STATE["lean_dry"]
            return STATE["dry"]
        return band, MIX, STATE, 0.99


def conf_from(P: float, state: int, conf: dict) -> int | None:
    """The stored cf for a model call: the page's confAt(), from wd.conf (curve on |logit P|, hybrid share, cap)."""
    if not state:
        return None
    if state == 3:
        c = conf["hybrid"]
    else:
        q = min(max(P, 1e-4), 1 - 1e-4)
        m = min(abs(math.log(q / (1 - q))), 8.0)
        c = 1 / (1 + math.exp(-(conf["curve"][0] + conf["curve"][1] * m)))
    return int(round(100 * round(min(c, conf.get("cap", 0.99)), 2)))


# Thin-evidence hold: a call resting on k = n_titles + n_grants <= 2 items shows at most this confidence; the model's
# own figure stays in cf0 and cap = max(k, 1) records why (profile: "Held to 65% because the call rests on only...").
THIN_CAP = {0: 65, 1: 65, 2: 80}


def held(cf0: int | None, ev: dict) -> tuple[int | None, int | None]:
    """(cf, cap) after the thin-evidence hold; cap is None when nothing was held."""
    if cf0 is None:
        return None, None
    k = (ev.get("n_titles") or 0) + (ev.get("n_grants") or 0)
    lim = THIN_CAP.get(k)
    if lim is not None and cf0 > lim:
        return lim, max(k, 1)
    return cf0, None


def conf_level(cf, levels):
    if cf is None:
        return None
    return "high" if cf >= 100 * levels["high"] else "moderate" if cf >= 100 * levels["moderate"] else "low"


def mix_of(ev: dict) -> dict | None:
    n = ev.get("n_titles") or 0
    if not n or not ev.get("mix"):
        return None
    b, d, pb = ev["mix"]
    return {"n": n, "n_bench": b, "n_dry": d, "n_pure_bench": pb, "bench_share": b / n, "dry_share": d / n,
            "pure_bench_share": pb / n}


def derive(p: dict, wd: dict, band, STATE) -> int:
    """The model's setting re-derived from the stored evidence (before any correction)."""
    ev = p.get("ev") or {}
    P = ev.get("P")
    if ev.get("why_unclassified") or P is None:
        return 0
    m = mix_of(ev)
    if m is None:  # no titles: profile/grants only, and only a clear call
        return STATE["wet"] if P >= wd["bands"]["wet_side"] else STATE["dry"]
    return band(P, wd["bands"], m)


def card(i: int, p: dict, wd: dict) -> dict:
    """Structured evidence for the profile's wet/dry card. Pure data; Phase 2 views render it."""
    ev = p.get("ev") or {}
    fx = p.get("fx")
    levels = (wd.get("conf") or {}).get("levels", {"high": 0.9, "moderate": 0.7})
    m = mix_of(ev)
    out = {
        "id": i, "setting": p["l"], "setting_name": LAB_NAME[p["l"]], "side": SIDE[p["l"]],
        "p_wet": ev.get("P"), "confidence": p.get("cf"), "confidence_level": conf_level(p.get("cf"), levels),
        "held": None if not p.get("cap") else {"model_confidence": p.get("cf0"), "items": max(
            1, (ev.get("n_titles") or 0) + (ev.get("n_grants") or 0))},
        "model": ev.get("model"), "basis": "titles" if m else ("profile or grants" if p["l"] else "none"),
        "n_titles": ev.get("n_titles", 0), "n_grants": ev.get("n_grants", 0),
        "title_mean": ev.get("title_mean"), "wet_titles": ev.get("wet_titles"),
        "mix": None if not m else {"bench": m["n_bench"], "dry_method": m["n_dry"], "bench_only": m["n_pure_bench"],
                                   "bench_share": round(m["bench_share"], 3), "dry_share": round(m["dry_share"], 3)},
        "most_wet": ev.get("most_wet"), "most_dry": ev.get("most_dry"), "dry_method_title": ev.get("dry_method_title"),
        "wet_terms": ev.get("wet_terms", []), "dry_terms": ev.get("dry_terms", []),
        "nudge": ev.get("nudge"), "why_unclassified": ev.get("why_unclassified"),
        "correction": None if not fx else {"by": fx.get("by"), "on": fx.get("on"), "why": fx.get("why"),
                                           "model_setting": fx.get("ml"), "model_confidence": fx.get("mcf")},
        "previous": {"keyword_v31": p.get("l31"), "upstream": p.get("l0")},
        "note": ev.get("added"),
    }
    return out


def cmd_check(a):
    U = pack.unpack(pack.load_json(Path(a.data_dir) / "atlasdata.json"))
    wd = U["wd"]
    band, MIX, STATE, CAP = wetdry_rules()
    bad, info = collections.Counter(), collections.Counter()
    ex = collections.defaultdict(list)
    if MIX != wd.get("mix", MIX) and {k: wd["mix"][k] for k in MIX} != MIX:
        bad["mix rules differ from wd.mix"] += 1
    for i, p in enumerate(U["pis"]):
        ev, fx = p.get("ev") or {}, p.get("fx")
        model_l = fx["ml"] if fx else p["l"]
        d = derive(p, wd, band, STATE)
        if d != model_l:
            bad["setting differs from its evidence"] += 1
            ex["setting"].append((i, model_l, d))
        if p["l"] and ev.get("P") is not None and p.get("c") is not None and abs(p["c"] - 100 * ev["P"]) > 0.051:
            bad["c != 100*ev.P"] += 1
            ex["c"].append((i, p["c"], ev["P"]))
        cf0 = None if fx else conf_from(ev.get("P") or 0, p["l"], wd["conf"])
        want, cap = held(cf0, ev)
        if p.get("cf") != want and ev.get("added"):
            info["v118 additions whose cf comes from classify_new.py's refit curve, not wd.conf"] += 1
        elif p.get("cf") != want and not (want is not None and p.get("cf") is not None and abs(p["cf"] - want) <= 1):
            bad["cf differs from the confidence curve and thin-evidence hold"] += 1
            ex["cf"].append((i, p.get("cf"), want))
        if p.get("cap") != cap or (cap and abs(p.get("cf0", -9) - cf0) > 1):
            bad["cap/cf0 differ from the thin-evidence hold"] += 1
            ex["cap/cf0"].append((i, p.get("cap"), cap))
        if not p["l"] and not ev.get("why_unclassified") and not fx:
            bad["unclassified without a reason"] += 1
    n = len(U["pis"])
    print(f"investigators {n}; corrections {sum(1 for p in U['pis'] if p.get('fx'))}; "
          f"settings {dict(sorted(collections.Counter(p['l'] for p in U['pis']).items()))}")
    if not bad:
        print("every stored setting, P(wet), confidence and thin-evidence hold re-derives from its evidence: OK")
    for k, v in info.items():
        print(f"  note: {v} {k}")
    for k, v in bad.items():
        print(f"  {v:5d}  {k}   e.g. {ex.get(k.split()[0], [])[:5]}")
    return 1 if bad else 0


def cmd_evidence(a):
    U = pack.unpack(pack.load_json(Path(a.data_dir) / "atlasdata.json"))
    ids = [int(x) for x in a.ids.split(",")] if a.ids else range(len(U["pis"]))
    cards = [card(i, U["pis"][i], U["wd"]) for i in ids]
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"schema": "wdcard-1", "model": U["wd"]["model"], "cards": cards}, ensure_ascii=False))
    print(f"wrote {len(cards)} evidence cards to {out}")
    if a.ids:
        print(json.dumps(cards[:2], ensure_ascii=False, indent=1))
    return 0


def cmd_predict(a):
    """Refit ml/wetdry.py on the current data (packed atlas JSON is accepted by its load_data) and compare."""
    data = Path(a.data_dir) / "atlasdata.json"
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        # wetdry.load_data reads unpacked JSON or a page; give it the unpacked object
        tmp = Path(td) / "atlas.json"
        tmp.write_text(json.dumps(pack.unpack(pack.load_json(data)), ensure_ascii=False))
        cmd = [sys.executable, str(ROOT / "ml" / "wetdry.py"), "predict", "--data", str(tmp),
               "--split", str(ROOT / "ml" / "split.json"), "--labels", str(ROOT / "ml" / "gold_labels.csv"),
               "--out", str(out)]
        extra = ROOT / "ml" / "gold_labels_dept.csv"
        if extra.exists():
            cmd += ["--extra", str(extra)]
        rc = subprocess.run(cmd).returncode
        if rc:
            return rc
    pred = json.loads(out.read_text())
    U = pack.unpack(pack.load_json(data))
    same = collections.Counter()
    for p, q in zip(U["pis"], pred["people"]):
        model_l = p["fx"]["ml"] if p.get("fx") else p["l"]
        same["setting same" if q["l"] == model_l else "setting differs"] += 1
        same["P within 0.01" if abs((p["ev"].get("P") or 0) - q["ev"]["P"]) <= 0.01 else "P moved"] += 1
    print(dict(same))
    print("Nothing was written to src/data. Publishing a refit is a model release (ml/README.md).")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn in (("check", cmd_check), ("evidence", cmd_evidence), ("predict", cmd_predict)):
        s = sub.add_parser(name)
        s.add_argument("--data-dir", default=str(pack.DATA_DIR))
        s.set_defaults(fn=fn)
        if name == "evidence":
            s.add_argument("--ids")
            s.add_argument("--out", default=str(HERE / "out" / "evidence.json"))
        if name == "predict":
            s.add_argument("--out", default=str(HERE / "out" / "wetdry_predictions.json"))
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
