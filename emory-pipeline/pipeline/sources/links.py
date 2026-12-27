"""Faculty/physician/lab URL adapter, preserving identity-review evidence."""
from sources import common


def plan(ctx):
    return common.plan(ctx, 'links')


def run(ctx):
    return common.run(ctx, 'links')


def collect(ctx):
    return common.collect(ctx, 'links')


def normalize(ctx):
    return common.normalize(ctx, 'links')  # master.py then runs lib/safety.py proposal hooks
