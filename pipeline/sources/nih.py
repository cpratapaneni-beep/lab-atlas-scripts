"""NIH RePORTER: active and recently ended awards per investigator, totals and project links.

Wraps scripts/nih_reporter_verify.py (imported, not copied):
  fetch_all(fys, poster=...)   every Emory and CHOA record for the current and five previous NIH fiscal years, with the
                               count reconciled against the API's own total (requests go through common.Http, so
                               they are cached and spaced >= 1.1 s apart)
  build(records, people, today) per-project awards (latest fiscal year, parent records summed, active if the
                               project end date is today or later) and per-person attribution with its Matcher
                               (unique name matches only; a RePORTER profile that lands on two atlas people is
                               left unmatched)

It then writes each person's awards in the shape the profile reads today, pis[].nih:
  [title, appl_id, core_project_num, project_end (YYYY-MM-DD), IC abbreviation, activity code, amount (USD), status]
  status = "active" (end >= today) or "recent_ended" (ended within RECENT_DAYS before today; shown as "ended
  recently"). Links: https://reporter.nih.gov/project-details/<appl_id>.

Dry-run compares with pis[].nih on file: added (awards for someone with none on file), updated (set of core
projects changed), stale (an award on file as active whose project has ended), unmatched (RePORTER PIs with no
unique atlas match).
"""
from __future__ import annotations

import datetime as dt
import json

from common import ROOT, Atlas, Diff, Http, import_script

NAME = "nih"
RECENT_DAYS = 400


def run(atlas: Atlas, http: Http, limit=None, ids=None, today=None, **_):
    nv = import_script(ROOT / "scripts" / "nih_reporter_verify.py")
    today = today or dt.date.today().isoformat()
    fy = nv.current_fy(today)
    # six fiscal years: an award on an extension, or paid for several years at once, is active long after its last record
    fys = list(range(fy - 5, fy + 1))
    d = Diff(NAME)

    def poster(body):
        r = http.request(nv.API, data=body, method="POST", timeout=120)
        if r["status"] != 200:
            raise nv.StopRun(f"RePORTER answered HTTP {r['status']}: {r['body'][:200]}")
        return json.loads(r["body"])

    log = []
    records = nv.fetch_all(fys, log=log.append, poster=poster, sleep=0)
    R = nv.build(records, atlas.pis, today)
    # recently ended projects (build() keeps only active ones per person): attribute with the same matcher
    cut = (dt.date.fromisoformat(today) - dt.timedelta(days=RECENT_DAYS)).isoformat()
    m = nv.Matcher(atlas.pis)
    ended = {}
    for pr in R["projects"]:
        if pr["active"] or not pr["end"] or pr["end"] < cut or pr["only_components"]:
            continue
        for pi in pr["pis"]:
            aid, _ = m.match(pi, pr["title"])
            if aid is not None:
                ended.setdefault(aid, []).append(pr)
    proj = {p["core"]: p for p in R["projects"]}
    rows = {}
    for aid in sorted(set(R["people"]) | set(ended)):
        out = []
        for g in sorted(R["people"].get(aid, {}).get("grants", []), key=lambda x: -x["amount"]):
            pr = proj[g["core"]]
            out.append([g["title"], g["appl_id"], g["core"], pr["end"], pr["ic"], pr["activity"], g["amount"], "active"])
        for pr in ended.get(aid, []):
            out.append([pr["title"], pr["appl_id"], pr["core"], pr["end"], pr["ic"], pr["activity"], pr["amount"],
                        "recent_ended"])
        rows[aid] = out
    # RePORTER is read whole (about 20 requests); --ids narrows only the comparison
    sel = {int(x) for x in ids.split(",")} if ids else None
    for i, p in enumerate(atlas.pis):
        if sel is not None and i not in sel:
            continue
        old = {g[2]: g for g in p.get("nih") or []}
        new = {g[2]: g for g in rows.get(i, [])}
        if not old and not new:
            continue
        d.add("checked")
        if new and not old:
            d.add("added", f"{i}: {len(new)} awards")
        elif set(old) != set(new) or any(old[k][7] != new[k][7] or old[k][6] != new[k][6] for k in old if k in new):
            d.add("updated", f"{i}: {sorted(set(new) - set(old))[:3]} +, {sorted(set(old) - set(new))[:3]} -")
        else:
            d.add("unchanged")
        for k, g in old.items():
            if g[7] == "active" and g[3] and g[3] < today:
                d.add("stale", f"{i}: {k} ended {g[3]}")
    d.add("unmatched", n=len(R["unmatched"]))
    d.notes += log
    d.notes.append(f"fiscal years {fys}; {len(records)} records; {len(R['projects'])} projects; "
                   f"{R['active_projects']} active; people with active awards {len(R['people'])}; "
                   f"distinct total ${R['distinct_total']:,}; http {dict(http.stats)}")
    # the verified layer: active dollars and award count per person, and `gx`, the per-award record that lets a total
    # count a shared award once: [appl id, core project, amount, fiscal year, 'PI'|'component', PIs, [[component id, $]]]
    people = {aid: {"m": v["m"], "gx": [[x["appl_id"], x["core"], x["amount"], x["fy"], x["role"], x["n_pis"], x["comps"]]
                                        for x in sorted(v["grants"], key=lambda x: -x["amount"])]} for aid, v in R["people"].items()}
    layer = {"verified": True, "source": nv.API, "generated": today, "fiscal_years": fys, "distinct_total": R["distinct_total"],
             "per_person_sum": R["per_person_sum"], "active_projects": R["active_projects"], "people": len(R["people"])}
    return d, {"schema": "nih-2", "today": today, "fiscal_years": fys, "rows": rows, "people": people, "layer": layer,
               "summary": {k: R[k] for k in ("distinct_total", "emory_total", "per_person_sum", "active_projects")},
               "unmatched": R["unmatched"][:500], "conflicts": R["conflicts"]}
