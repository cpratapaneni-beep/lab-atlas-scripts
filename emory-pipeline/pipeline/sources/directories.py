"""Faculty roster refresh and persistent human duplicate review."""
from sources import common
from lib.people_review import review_people


def plan(ctx):
    return common.plan(ctx, 'directories')


def run(ctx):
    return common.run(ctx, 'directories')


def collect(ctx):
    return common.collect(ctx, 'directories')


def normalize(ctx):
    rows = common.normalize(ctx, 'directories')  # master.py then runs lib/safety.py proposal hooks
    common.add_note(ctx, 'directories', review_people(ctx, rows))
    return rows
