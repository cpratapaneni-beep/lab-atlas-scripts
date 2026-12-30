"""Run the finder as a step of a master run (standard library only)."""
import subprocess
import sys

from lib.master_io import BASE


def run_step(ctx):
    command = [sys.executable, '-B', '-m', 'physician_profiles',
               '--page', str(ctx.baseline_path.resolve()), '--out', str(ctx.out.resolve() / 'physician_profiles')]
    if ctx.offline or ctx.example:
        command.append('--offline')
    code = subprocess.run(command, cwd=BASE).returncode
    print(f'physician profiles: {"finished" if code == 0 else "FAILED"}; see {ctx.out / "physician_profiles"}', flush=True)
    return code == 0
