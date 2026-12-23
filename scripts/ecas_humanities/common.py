"""Shared helpers: names, and which scraped listings count as current faculty."""
import re, unicodedata

CRED = r"(?:Ph\.?\s?D\.?|M\.?F\.?A\.?|D\.?M\.?A\.?|M\.?D\.?|J\.?D\.?|M\.?A\.?|Ed\.?D\.?|MM|Jr\.?|Sr\.?|II|III)"

def ascii_fold(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))

def clean_name(s):
    s = re.sub(r"\(.*?\)|[\"“”].*?[\"“”]", " ", s)
    s = re.sub(r"^\s*(?:Dr|Prof|Rabbi|Rev)\.?\s+", "", s)
    s = re.sub(rf"(?:,\s*|\s+){CRED}(?=$|[\s,])", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" ,.")
    if "," in s:
        a, b = s.split(",", 1)
        s = f"{b.strip()} {a.strip()}"
    return s

def name_key(s):
    """first and last name, folded: middle names and initials are ignored"""
    w = re.sub(r"[^a-z\s-]", "", ascii_fold(clean_name(s)).lower().replace("’", "").replace("'", "")).replace("-", " ").split()
    return (w[0], w[-1]) if len(w) > 1 else (s.lower(), "")

SOCIAL = {"anthropology", "economics", "polisci", "psychology", "sociology", "quantitative", "envs"}

def is_social(rows):
    """A social scientist rather than a humanities scholar: the home department decides, not an affiliation."""
    home = [r for r in rows if role(r) in ("core", "visiting", "postdoc")] or rows
    if any(r["site"] == "oxfordhss" for r in home):
        return not re.search(r"histor|religio|philosoph|classic|literature|language", " ".join(r["title"] for r in home), re.I)
    return all(r["site"] in SOCIAL for r in home) or (home[0]["site"] in SOCIAL and sum(r["site"] in SOCIAL for r in home) * 2 >= len(home))

NOT_FACULTY = re.compile(r"teaching assistant|FLTA|language assistant", re.I)

def role(r):
    t = r["title"]
    if re.search(r"emerit", t + r["section"], re.I):
        return "emeritus"
    if "affiliated-visiting" in r["listed"]:
        return "visiting" if re.search(r"visiting|post.?doc|fellow", t, re.I) else "affiliated"
    return r["role"]

def people(raw):
    """Group listings into people. Returns (current, dropped): everyone who is not emeritus somewhere. Affiliated faculty and
    artist affiliates teach at Emory, so they count (v130; before that, core, visiting and postdoc only)."""
    groups, by_email = {}, {}
    for r in raw:
        if NOT_FACULTY.search(r["title"]):
            continue
        k = name_key(r["name"])
        e = r["email"]
        if e and e in by_email and by_email[e] in groups and by_email[e][1] == k[1]:
            k = by_email[e]                          # same address and surname, first name spelled another way
        groups.setdefault(k, []).append(r)
        if e:
            by_email.setdefault(e, k)
    cur, dropped = [], []
    for k, rows in groups.items():
        rs = {role(r) for r in rows}
        (cur if "emeritus" not in rs else dropped).append((k, rows))
    return cur, dropped
