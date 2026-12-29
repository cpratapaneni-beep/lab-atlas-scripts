"""Author-bound evidence grades shared by the sampler and offline run review."""
import re
import unicodedata

LOCAL = re.compile(r"\bemory\b|\bwinship\b|yerkes|children.s healthcare of atlanta|atlanta va\b|atlanta veterans", re.I)


def plain(value):
    folded = unicodedata.normalize('NFKD', value or '').encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z ]', '', folded.lower().replace('-', ' ')).strip()


def person_name(value):
    from lib.identity import strip_glued_degrees
    name = re.split(',', strip_glued_degrees(value))[0]
    nicknames = [plain(n) for n in re.findall(r'\(([^)]*)\)', name)]
    words = [word for word in plain(re.sub(r'\([^)]*\)', ' ', name)).split()
             if word not in ('jr', 'sr', 'ii', 'iii', 'iv')]
    if len(words) < 2:
        return ('', words[0] if words else '')
    # "Alfred (Fred)" has two usable given names, joined with "|".
    return ('|'.join([words[0], *(n for n in nicknames if n)]), words[-1])


def grade(email, first, last, authors):
    if not first or not last:
        return 'unverified: incomplete person name'
    firsts = first.split('|')
    same = [author for author in authors if last and last in author['last'].split()
            and (not author['fore'] or author['fore'][0] in {f[0] for f in firsts})]
    if not same:
        return 'conflict: no author with this name'
    # A complete address, on the matching author, takes precedence over names.
    address = email.strip().casefold()
    own = re.compile(r'(?<![\w.+-])' + re.escape(address) + r'(?![\w-]|\.\w)') if address else None
    if own and any(own.search(author['aff'].casefold()) for author in same):
        return 'verified: own email on the author'
    full = [author for author in same if len(author['fore'].split()[0] if author['fore'] else '') > 1
            and any(len(f) > 1 for f in firsts)]
    compatible = [author for author in full if any(author['fore'].split()[0].startswith(f[:3])
                  or f.startswith(author['fore'].split()[0][:3]) for f in firsts)]
    if full and not compatible:
        return 'conflict: different first name'
    eligible = [author for author in same if author not in full or author in compatible]
    local = [author for author in eligible if LOCAL.search(author['aff'])]
    if local:
        # "Yilang" and "Yi-Lang" (folded to "yi lang") are the same given name.
        exact = any(f in (author['fore'].split()[:1] + [''.join(author['fore'].split()[:2])])
                    for author in local for f in firsts)
        return 'likely: full name + Emory on the author' if exact else 'possible: initial + Emory on the author'
    if not any(author['aff'] for author in eligible):
        return 'unverified: author has no affiliation listed'
    return 'unverified: author lists another institution'


def author_rows(authors):
    result = []
    for author in authors:
        affiliations = author.get('aff', author.get('a', []))
        if isinstance(affiliations, list):
            affiliations = ' ; '.join(affiliations)
        result.append({'last': plain(author.get('last', author.get('l', ''))),
                       'fore': plain(author.get('fore', author.get('f', ''))),
                       'aff': str(affiliations or '')})
    return result
