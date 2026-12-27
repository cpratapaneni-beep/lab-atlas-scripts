"""Historical link_fuzzy title and year predicates, parameterized only."""
import difflib
import html
import re
import unicodedata

INLINE_TAG = re.compile(r'<\s*/?\s*(i|b|em|strong|sup|sub|scp|sc|span|u|br|mml:[a-z]+|math)\b[^>]*>', re.I)


def clean_publication_title(title):
    """Exact add_dois HTML/entity cleanup, including double-encoded markup."""
    return ' '.join(html.unescape(INLINE_TAG.sub(' ', html.unescape(html.unescape(title or '')))).split())


def normalize(title):
    folded = unicodedata.normalize('NFKD', html.unescape(re.sub(r'<[^>]+>', ' ', title or ''))).encode('ascii', 'ignore').decode().lower()
    return ' '.join(re.sub(r'[^a-z0-9 ]', ' ', folded).split())


def similarity(a, b):
    return difflib.SequenceMatcher(None, normalize(a), normalize(b)).ratio()


def year_ok(a, b, window):
    return not a or not b or abs(a - b) <= window
