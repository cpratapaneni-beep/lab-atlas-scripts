"""Non-destructive supplement and missing-application review rules."""
import re

SUPPLEMENT_DOI = (
    re.compile(r'^10\.1158/[\dx-]+\.\d{8}(\.v\d+)?$', re.I),
    re.compile(r'^10\.5194/.+-supplement$', re.I),
)
SUPPLEMENT_TITLE = re.compile(r'^supplement(al|ary) (figure|table|data|material|method)s?\b.*\b(from|for)\b', re.I)


def supplement_reason(entry):
    from lib.namesakes import publication_identifiers
    pmid, doi = publication_identifiers(entry)
    if any(pattern.fullmatch(doi) for pattern in SUPPLEMENT_DOI):
        return 'supplement DOI; human review required'
    if not pmid and not doi and SUPPLEMENT_TITLE.search(str(entry.get('title') or '')):
        return 'supplement title without identifier; human review required'
    return ''


def application_id(entry):
    for field in ('application_id', 'appl_id'):
        value = str(entry.get(field) or '').strip()
        if value.isdigit():
            return value
    item = str(entry.get('item_id') or '').strip()
    if item.isdigit() and item != str(entry.get('title') or '').strip():
        return item
    match = re.fullmatch(r'https://reporter\.nih\.gov/project-details/(\d+)/?', str(entry.get('url') or ''))
    return match.group(1) if match else ''
