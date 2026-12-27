"""NIH RePORTER adapter; collector preserves its own request/window controls."""
from sources import common


def plan(ctx):
    return common.plan(ctx, 'grants')


def run(ctx):
    return common.run(ctx, 'grants')


def collect(ctx):
    return common.collect(ctx, 'grants')


def normalize(ctx):
    return common.normalize(ctx, 'grants')
