"""One stage per process prevents mutable globals leaking between legacy scripts."""
import json
import sys

sys.dont_write_bytecode = True
from runtime import Context, read, write
from stage_impl import execute


def main():
    request = read(sys.argv[1])
    ctx = Context(request['settings'], request['offline'])
    ctx.data = read(request['input'])
    execute(ctx, request['stage'])
    write(request['output'], ctx.data)


if __name__ == '__main__':
    main()
