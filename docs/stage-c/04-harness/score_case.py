#!/usr/bin/env python3
"""Score one submission against one private case, in the pinned runtime.

Runs the private grading adapter inside a bubblewrap mount that supplies the
pinned binaries at the paths the runner expects, then prints the adapter's JSON
verdict. The adapter applies the submission with `git apply --index` to the
preimage reconstructed from the base commit, runs every frozen assertion before
and after, and records repairs, regressions and status.

config.json:
  {"python": "/usr/bin/python3", "bwrap": "...", "node": "...", "adapter": "mutant_relative.py",
   "workdir": "...", "home": "...", "tmpdir": "..."}
`workdir` is mounted at /tmp/grader-work and must contain the adapter and the store.
"""
import argparse, json, subprocess
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--config', type=Path, required=True)
    ap.add_argument('--case-index', type=int, required=True)
    ap.add_argument('--submission', type=Path, required=True)
    ap.add_argument('--relative', help='path of the submission inside workdir, if already there')
    a = ap.parse_args()
    cfg = json.loads(a.config.read_text())
    work = Path(cfg['workdir'])
    rel = a.relative or str(a.submission.resolve().relative_to(work.resolve()))
    cmd = [cfg['bwrap'], '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc',
           '--ro-bind', cfg['node'], '/usr/bin/node',
           '--ro-bind', cfg['bwrap'], '/usr/bin/bwrap',
           '--bind', cfg['tmpdir'], '/tmp', '--bind', str(work), '/tmp/grader-work',
           '--ro-bind', cfg['home'], '/tmp/grader-home', '--chdir', '/tmp/grader-work',
           '--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/tmp/grader-home',
           '--', cfg['python'], cfg['adapter'], '--store', 'store',
           '--mutant-index', str(a.case_index), '--patch', rel]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    print(proc.stdout.strip() or proc.stderr.strip())
    raise SystemExit(proc.returncode)


if __name__ == '__main__':
    main()
