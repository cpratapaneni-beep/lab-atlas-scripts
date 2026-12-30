import csv

from physician_profiles import extra_sources as extra


def person(number, name, dept, has_profile=False, degrees='MD'):
    return {'id': number, 'name': name, 'netid': '', 'email': '', 'degrees': degrees, 'depts': [dept],
            'has_profile': has_profile, 'phys': ''}


class Pages:
    def __init__(self, pages):
        self.pages = pages

    def get(self, url):
        return self.pages.get(url)


def test_wanted_skips_namesakes_and_profiled():
    everyone = [person(0, 'Ann Lee', 'Pediatrics'), person(1, 'Ann Lee', 'Surgery'),
                person(2, 'Bo Ray', 'Pediatrics', has_profile=True), person(3, 'Cy Fox', 'Pediatrics')]
    assert set(extra.wanted(everyone)) == {('cy', 'fox')}
    assert set(extra.wanted(everyone, all_physicians=True)) == {('cy', 'fox'), ('bo', 'ray')}


def test_choa_reads_training():
    url = 'https://www.choa.org/doctors/cy-fox'
    page = ('<title>Cy Fox | Children\'s</title><h1>Cy Fox, MD</h1>'
            '<h3>Primary Specialty</h3><p itemprop="name">Pediatric Cardiology</p><h3>Education</h3><dl>'
            '<dt>Residency:</dt><dd>One</dd><dd>One</dd><dt>Fellowship:</dt><dd>Two</dd></dl>')
    fetch = Pages({extra.CHOA_SITEMAP: f'<loc>{url}</loc>', url: page,
                   'https://www.choa.org/robots.txt': 'User-agent: *\nDisallow: /x/'})
    [(sure, row)] = list(extra.choa({('cy', 'fox'): person(3, 'Cy Fox', 'Pediatrics')}, fetch, {}))
    assert sure and (row['residency'], row['fellowship'], row['degree']) == ('One', 'Two', 'MD')


def test_refused_or_unreadable_robots_means_no():
    url = 'https://www.choa.org/doctors/cy-fox'
    assert not extra.allowed(url, Pages({}), {})
    rules = Pages({'https://www.choa.org/robots.txt': 'User-agent: *\nDisallow: /'})
    assert not extra.allowed(url, rules, {})


def test_alumni_line():
    url = 'https://med.emory.edu/departments/pediatrics/education/residency/alumni.html'
    fetch = Pages({extra.SOM_SITEMAP: f'<loc>{url}</loc>', url: '<h2>2020</h2><p>Cy Fox, M.D.<br>Somewhere</p>',
                   'https://med.emory.edu/robots.txt': 'User-agent: *\nDisallow: /qa/'})
    [(sure, row)] = list(extra.emory_alumni({('cy', 'fox'): person(3, 'Cy Fox', 'Pediatrics')}, fetch, {}))
    assert sure and row['residency'] == 'Emory pediatrics residency, listed under 2020'


def test_nppes_file_needs_emory_or_childrens_address(tmp_path):
    path = tmp_path / 'npidata_pfile.csv'
    row = {'NPI': '1', 'Entity Type Code': '1', 'Provider Last Name (Legal Name)': 'FOX',
           'Provider First Name': 'CY', 'Provider Business Practice Location Address State Name': 'GA',
           'Provider First Line Business Practice Location Address': '2220 N DRUID HILLS RD',
           'Healthcare Provider Taxonomy Code_1': '208000000X'}
    with open(path, 'w', newline='', encoding='utf-8') as handle:
        writer = csv.DictWriter(handle, row)
        writer.writeheader()
        writer.writerow(row)
    [(sure, found)] = list(extra.nppes_file({('cy', 'fox'): person(3, 'Cy Fox', 'Pediatrics')}, path))
    assert sure and found['npi'] == '1'
