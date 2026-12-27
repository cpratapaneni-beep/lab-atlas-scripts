"""Raw sweep and existing publication cleanup pipeline adapter."""
from sources import common


def plan(ctx):
    return common.plan(ctx, 'publications')


def run(ctx):
    return common.run(ctx, 'publications')


def collect(ctx):
    return common.collect(ctx, 'publications')


def normalize(ctx):
    return common.normalize(ctx, 'publications')
