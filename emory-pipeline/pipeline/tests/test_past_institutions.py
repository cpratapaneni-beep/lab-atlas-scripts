"""Past-institution extraction on invented people and records."""
from lib.past_institutions import clean_org, from_activities, from_api, from_text, key, merge, shown, strip_internal


def pairs(text):
    return {(r['institution'], r['kind']) for r in from_text(text, 'profile_text.fd')}


def test_degree_training_job():
    text = ('Dr. Roe received her PhD from Duke University in 2004. She completed a postdoctoral fellowship at '
            'Stanford University. Prior to joining Emory, she was on the faculty at the University of Michigan.')
    assert pairs(text) == {('Duke University', 'degree'), ('Stanford University', 'training'),
                           ('University of Michigan', 'job')}


def test_year_after_institution():
    [item] = from_text('He earned an MD from Baylor College of Medicine (1998).', 'profile_text.fd')
    assert (item['end_year'], item['start_year']) == (1998, None)
    assert item['sentence'].startswith('He earned')


def test_emory_and_current_post_are_not_past():
    assert pairs('She completed residency at Emory University.') == set()
    assert pairs('After residency at Duke University, he is a professor at Mercer University.') == {
        ('Duke University', 'training')}


def test_no_cue_no_record():
    assert pairs('Our lab studies samples from Boston Hospital patients.') == set()
    assert pairs('He previously collaborated with Harvard University.') == set()
    assert pairs('She is a Fellow of the American College of Surgeons, previously honoured.') == set()


def test_flattened_label_list():
    text = ('GenderFemaleLanguageEnglish Medical School:Example Medical UniversityResidency:Medical College of Georgia'
            'Fellowship:University of TexasBoard Certifications:Pediatrics')
    assert pairs(text) == {('Example Medical University', 'degree'), ('Medical College of Georgia', 'training'),
                           ('University of Texas', 'training')}


def test_campus_is_part_of_the_name():
    assert clean_org('University of California, Davis, California') == 'University of California, Davis'
    assert clean_org('Georgetown University, Washington, District of Columbia') == 'Georgetown University'
    assert key('The University of Texas at Austin') == key('University of Texas, Austin')


def test_api_lists_skip_emory_and_blank():
    user = {'degrees': [{'institutionAddressOrganization': 'Wayne State University', 'name': 'MD',
                         'endDate': '1999-01-01'},
                        {'institutionAddressOrganization': 'Emory University', 'name': 'BS'}],
            'nonAcademicEmployments': [{'employerAddressOrganization': None, 'position': 'Medic'}],
            'academicAppointments': [{'institutionAddressOrganization': 'Grady Health System', 'position': 'Chief'}]}
    found = from_api(user)
    assert [(r['institution'], r['kind'], r['local']) for r in found] == [
        ('Wayne State University', 'degree', False), ('Grady Health System', 'job', True)]
    assert found[0]['end_year'] == 1999


def test_activities_keep_only_places_the_person_was():
    activities = [{'type': 'Post Graduate Training', 'nameOfInstitution': 'Example College, Cuttack, INDIA',
                   'postGraduateTrainingCategory': 'Medical Student', 'startDate': 19820101},
                  {'type': 'Lectureship, Seminar and Visiting Professorship', 'nameOfInstitution': 'Yale University'}]
    assert [(r['institution'], r['kind'], r['start_year']) for r in from_activities(activities)] == [
        ('Example College', 'degree', 1982)]


def test_merge_prefers_structured_and_keeps_all_sources():
    text = from_text('She received an MD from Wayne State University.', 'profile_text.fd')
    api = from_api({'degrees': [{'institutionAddressOrganization': 'Wayne State University', 'name': 'MD',
                                 'endDate': '1999-01-01'}]})
    [row] = merge(text + api)
    assert row['source'] == 'som_api.degrees'
    assert row['sources'] == ['som_api.degrees', 'profile_text.fd']
    assert row['end_year'] == 1999


def test_job_title_is_not_part_of_the_name():
    assert pairs('She previously served as Chief of Pediatrics at Vanderbilt University.') == {
        ('Vanderbilt University', 'job')}


def test_grants_and_prizes_are_not_places():
    assert pairs('His training includes a Notre Dame Research Institute Curriculum Grant.') == set()
    assert pairs('She builds capacity through NIH D43 training programs.') == set()


def test_school_inside_a_university():
    assert pairs('He earned an MD from Emory University School of Medicine in Atlanta.') == set()
    assert pairs('She earned an MD from Yale University School of Medicine.') == {('Yale University', 'degree')}


def test_funder_honorary_and_committee_are_not_places():
    assert pairs('She completed a fellowship and received an F32 award from the National Institutes of Health.') == set()
    assert pairs('He received a degree honoris causa from Rutgers University.') == set()
    assert pairs('He previously served as a member of the NIH study section.') == set()


def test_glued_list_entries_are_split():
    assert pairs('Residency:Maine Medical CenterEmory University School of Medicine') == {
        ('Maine Medical Center', 'training')}


def test_postdoc_is_training():
    assert pairs('She worked on gene editing as a post-doc at The Broad Institute.') == {('The Broad Institute', 'training')}


def test_city_suffix_and_ampersand():
    assert clean_org('Harvard Medical School in Boston') == 'Harvard Medical School'
    assert clean_org('Example School of Medicine &amp; Dentistry') == 'Example School of Medicine & Dentistry'


def test_runner_reads_the_overview_bio_of_the_own_record_only():
    import json
    from tools.past_institutions_run import api_records

    class Cache:
        def get(self, url):
            if url.endswith(('/publications', '/professional-activities')):
                return b'[]'
            return json.dumps([
                {'userName': 'ABC', 'overview': 'She completed residency at Duke University.'},
                {'userName': 'OTHER', 'overview': 'He completed residency at Yale University.'}]).encode()

    found, pmids = api_records('abc', Cache())
    assert [(r['institution'], r['source']) for r in found] == [('Duke University', 'profile_text.som_overview')]
    assert pmids == 0


def test_internal_entries_are_tagged_and_strippable():
    entry = {'institutionAddressOrganization': 'Wayne State University', 'name': 'MD',
             'startDate': '2001-01-01', 'privacyLevel': 'Internal'}
    other = {'institutionAddressOrganization': 'Duke University', 'privacyLevel': 'Internal'}
    api = from_api({'degrees': [entry, other]})
    assert all(r['internal'] for r in api)
    rows = merge(api + from_text('She earned her MD from Wayne State University.', 'profile_text.fd'))
    [kept] = strip_internal(rows)
    assert kept['institution'] == 'Wayne State University'
    assert kept['sentence'].startswith('She earned')
    assert kept['start_year'] is None and kept['detail'] == ''
    wayne = next(r for r in rows if r['institution'] == 'Wayne State University')
    assert wayne['start_year'] == 2001 and not wayne['internal']


def test_private_entries_serve_paper_matching_but_are_never_shown():
    hidden = {'institutionAddressOrganization': 'Duke University', 'startDate': '2001', 'privacyLevel': 'Private'}
    rows = merge(from_api({'degrees': [hidden]}))
    assert rows[0]['private'] and rows[0]['internal']
    assert shown(rows) == [] and strip_internal(rows) == []
    both = merge(from_api({'degrees': [hidden]}) + from_text('She earned her MD from Duke University.', 'profile_text.fd'))
    [row] = shown(both)
    assert row['sentence'].startswith('She earned') and row['start_year'] is None
    assert both[0]['start_year'] == 2001


def test_unlabelled_activities_are_internal():
    [row] = from_activities([{'type': 'Education', 'nameOfInstitution': 'Duke University', 'degree': 'MD'}])
    assert row['internal'] and not row['private']
