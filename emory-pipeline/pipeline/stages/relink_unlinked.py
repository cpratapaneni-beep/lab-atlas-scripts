"""Optional master tail stage: retry the unchanged link_fuzzy algorithm.

No reference spreadsheet row or known PMID is special-cased. Human-linked rows
already have identifiers and therefore cannot be overwritten by this matcher.
"""
from run import invoke


def run(ctx):
    invoke(ctx, '15_link_fuzzy')
