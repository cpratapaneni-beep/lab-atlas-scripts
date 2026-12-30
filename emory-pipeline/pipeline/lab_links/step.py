"""Run the finder as a step of a master run, with the link collector's interpreter (it has bs4 and lxml)."""
import subprocess

from lib.master_io import BASE
from lib.source_preflight import interpreter


def run_step(ctx):
    command = [interpreter(ctx.settings['source']['links']), '-B', '-m', 'lab_links',
               '--page', str(ctx.baseline_path.resolve()), '--out', str(ctx.out.resolve() / 'lab_links')]
    if ctx.offline or ctx.example:
        command.append('--offline')
    code = subprocess.run(command, cwd=BASE).returncode
    print(f'lab links: {"finished" if code == 0 else "FAILED"}; see {ctx.out / "lab_links"}', flush=True)
    return code == 0
