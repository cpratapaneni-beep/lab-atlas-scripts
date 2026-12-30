"""Lab-link finder: ownership rules, source registry and the page patch. Synthetic names only."""
import json
from collections import Counter

import pytest

from lab_links.apply_lab_links import OPEN, apply
from lab_links.core import Candidate, judge, url_key

SURNAMES = Counter({'quill': 1, 'harbor': 1, 'li': 9})


def verdict(url, head, body, name='Jane Quill', **kw):
    cand = Candidate(0, url, kw.pop('source', 'directory_record'), **kw)
    return judge(cand, name, head, body, url, SURNAMES)[0]


def test_own_lab_is_accepted():
    assert verdict('https://quilllab.org/', 'Quill Lab', 'The Quill Lab studies cells. Jane Quill, PhD')
    assert verdict('https://cellwork.org/', 'Cell Lab', 'Jane Quill, PhD Principal Investigator')
    assert verdict('https://cellwork.org/', 'Cell Lab', 'Jane Quill works here', label='Lab website', declared=True)


@pytest.mark.parametrize('url,head,body', [
    ('https://harborlab.org/', 'Harbor Lab', 'Harbor Lab members: Jane Quill, postdoc'),       # member
    ('https://cellwork.org/', 'Cell Lab', 'Our team: Jane Quill'),                            # no leadership
    ('https://med.emory.edu/departments/medicine/', 'Department of Medicine lab', 'Jane Quill, principal investigator'),
    ('https://cellwork.org/', 'Cell Lab', 'John Harbor studies cells'),                       # not named
    ('https://www.linkedin.com/in/quilllab', 'Quill Lab', 'Jane Quill'),
])
def test_not_their_lab(url, head, body):
    assert not verdict(url, head, body, label='Lab', declared=False)


def test_shared_surname_needs_full_name():
    assert not verdict('https://lilab.org/', 'Li Lab', 'The Li Lab. Ming Li, PI', name='Wei Li')
    assert verdict('https://lilab.org/', 'Li Lab', 'The Li Lab. Wei Li, PhD', name='Wei Li')


def test_url_key():
    assert url_key('http://www.a.org/lab/index.html') == url_key('https://a.org/lab/?p=4')


def page(pis):
    return '<html>' + OPEN + json.dumps({'pis': pis, 'depts': []}) + '</script></html>'


def test_apply_changes_only_lab_links():
    pis = [{'n': 'Jane Quill', 'lu': ['https://old.org/a']}, {'n': 'John Harbor', 'x': 1}]
    fixes = [{'id': '0', 'name': 'Jane Quill', 'current_url': 'https://old.org/a', 'action': 'replace',
              'proposed_url': 'https://new.org/a'}]
    links = [{'id': '1', 'name': 'John Harbor', 'url': 'https://harborlab.org/'}]
    out, stats = apply(page(pis), fixes, links)
    assert stats == {'records_changed': 2, 'people_with_lab_link': 2, 'links': 2}
    assert 'https://new.org/a' in out and 'old.org' not in out
    with pytest.raises(AssertionError):
        apply(out, fixes, [])  # the fix target is gone: stop, do not guess
    with pytest.raises(AssertionError):
        apply(page(pis), [], [{'id': '1', 'name': 'Jane Quill', 'url': 'https://x.org/'}])


def test_two_people_with_one_name_are_told_apart_by_the_directory_link():
    from lab_links.sources import whose_page
    a = {'netid': 'JQUILL2', 'profiles': [], 'depts': ['Radiology']}
    b = {'netid': 'JQUILL3', 'profiles': [], 'depts': ['Urology']}
    assert whose_page([a, b], 'href="https://med.emory.edu/directory/profile/?u=JQUILL3"') is b
    assert whose_page([a, b], 'Department of Urology') is b
    assert whose_page([a, b], 'Jane Quill') is None
    assert whose_page([a], 'href="https://med.emory.edu/directory/profile/?u=SOMEONE9"') is None
