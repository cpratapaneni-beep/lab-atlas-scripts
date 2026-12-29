"""Rule-based approval of NIH investigator profiles, written into the NIH collector's decision log.

The collector confirms a grant only through a profile decision. A run starts with an
empty database, so without this step it confirms nothing. The rule approves a
(faculty, NIH profile) pair when all of these hold:

  1. the collector already linked them as a name-compatible contact/other PI;
  2. at least one of the profile's grants is held at Emory (organization name);
  3. it is the only Emory profile linked to that faculty member;
  4. no other faculty member is linked to the same profile;
  5. there is no earlier decision (human or automatic) for this faculty/profile pair.

Ambiguous cases (rules 3/4) stay unresolved for human review. The collector's own
rebuild re-checks name agreement and single ownership before it confirms a grant.
Live 300-person check: 127 profiles approved, 84% of page grant titles recovered,
0 page NIH-ID receipts assigned to the wrong person.
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict

REVIEWER = 'atlas-auto-approve'
RATIONALE = ('Automatic rule: name-compatible PI, NIH profile holds an Emory grant, only Emory profile '
             'for this person, claimed by no other Atlas person. Review CHANGES.md; reject to override.')


def approve(db_path, collector_src):
    """Write profile decisions for every pair that passes the rule; returns counts for the run log."""
    sys.path.insert(0, str(collector_src))
    from nih_grants.identity import rebuild
    from nih_grants.store import Store

    store = Store(db_path)
    rebuild(store)
    linked = store.rows("SELECT DISTINCT faculty_id, profile_id FROM associations "
                        "WHERE role IN ('contact_pi','other_listed_pi') AND profile_id != ''")
    by_faculty, by_profile = defaultdict(set), defaultdict(set)
    for row in linked:
        by_faculty[row['faculty_id']].add(row['profile_id'])
        by_profile[row['profile_id']].add(row['faculty_id'])

    # One Emory grant per candidate profile, found in a single pass over investigators.
    store.db.execute('CREATE TEMP TABLE candidate_profiles(profile_id TEXT PRIMARY KEY)')
    store.db.executemany('INSERT INTO candidate_profiles VALUES (?)', [(pid,) for pid in by_profile])
    emory_grant = {}
    for row in store.rows("SELECT i.profile_id, r.appl_id, r.document_id, i.raw_json AS pi FROM investigators i "
                          "JOIN records r ON r.appl_id = i.appl_id "
                          "WHERE i.profile_id IN (SELECT profile_id FROM candidate_profiles) "
                          "AND upper(json_extract(r.raw_json, '$.organization.org_name')) LIKE '%EMORY%'"):
        emory_grant.setdefault(row['profile_id'], row)

    decided = {(row['faculty_id'], row['target']) for row in store.latest_decisions() if row['scope'] == 'profile'}
    counts = {'approved': 0, 'several_emory_profiles': 0, 'profile_shared': 0, 'already_decided': 0}
    for faculty_id, profiles in sorted(by_faculty.items()):
        emory_profiles = sorted(pid for pid in profiles if pid in emory_grant)
        if not emory_profiles:
            continue
        if len(emory_profiles) > 1:
            counts['several_emory_profiles'] += 1
            continue
        profile_id = emory_profiles[0]
        if len(by_profile[profile_id]) > 1:
            counts['profile_shared'] += 1
            continue
        if (faculty_id, profile_id) in decided:
            counts['already_decided'] += 1
            continue
        grant = emory_grant[profile_id]
        with store.db:
            evidence = store.evidence(faculty_id, 'reviewed_person_link', grant['document_id'],
                                      f'records[{grant["appl_id"]}].principal_investigators', grant['pi'],
                                      RATIONALE, 'profile', profile_id)
        store.decide(faculty_id, 'profile', profile_id, 'confirmed', evidence, REVIEWER, RATIONALE)
        counts['approved'] += 1
    # No second rebuild: the collector's export rebuilds associations from these decisions.
    store.db.commit()
    print('NIH auto-approve: ' + json.dumps(counts), flush=True)
    return counts
