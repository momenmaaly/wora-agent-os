#!/usr/bin/env python3
"""Build one blinded author case pack: faulty module text + an observable reproduction.

Inputs: a private case spec (see case-spec.example.json), the frozen base commit,
and the private manifest. Output: a case directory containing exactly two files,
`faulty.ts` and `repro.txt`, plus private metadata written OUTSIDE that directory.

The reproduction is obtained by executing the mutated module, not by reading the
frozen assertions. The call arguments are the harness's own, and the build asserts
that they are disjoint from every argument set the assertions use for that path,
so a reproduction can never be a copy of a test case.
"""
import argparse, json, subprocess, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUNNER = HERE / 'repro-runner.mjs'


def base_file(repo, base, path):
    return subprocess.run(['git', '--git-dir', repo, 'cat-file', 'blob', f'{base}:{path}'],
                          check=True, capture_output=True).stdout


def run_module(node, bwrap, source, calls):
    """Execute one module in the isolated worker and return its actual results."""
    with tempfile.TemporaryDirectory() as td:
        d = Path(td)
        (d / 'subject.mts').write_bytes(source)
        cmd = [bwrap, '--unshare-all', '--unshare-user', '--uid', '65534', '--gid', '65534',
               '--cap-drop', 'ALL', '--die-with-parent', '--new-session', '--clearenv',
               '--ro-bind', node, '/node', '--ro-bind', '/lib', '/lib', '--ro-bind', '/lib64', '/lib64',
               '--ro-bind', str(RUNNER), '/probe.mjs', '--ro-bind', str(d / 'subject.mts'), '/subject.mts',
               '--dev', '/dev', '--remount-ro', '/', '--',
               '/node', '--permission', '--allow-fs-read=/probe.mjs', '--allow-fs-read=/subject.mts',
               '--experimental-strip-types', '--disable-warning=ExperimentalWarning', '/probe.mjs']
        proc = subprocess.run(cmd, input=json.dumps(calls).encode(), capture_output=True, timeout=30)
        if proc.returncode != 0:
            raise SystemExit('reproduction run failed: ' + proc.stderr.decode()[:2000])
        return json.loads(proc.stdout)


HEADER = """REPRODUCTION - observed failing behaviour from the module below

Runner: Node.js v22.24.0, ESM, TypeScript type stripping, module imported as a single file.
Each call below was executed against the module text supplied in this case; the output is the
module's actual return value, serialised as JSON.

"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--spec', type=Path, required=True, help='private case spec (JSON)')
    ap.add_argument('--repo', required=True, help='bare git dir holding the base commit')
    ap.add_argument('--base', required=True, help='40-character base commit SHA')
    ap.add_argument('--store', type=Path, required=True, help='directory holding frozen.json')
    ap.add_argument('--cases', type=Path, required=True)
    ap.add_argument('--meta', type=Path, required=True)
    ap.add_argument('--node', default='/usr/bin/node')
    ap.add_argument('--bwrap', default='/usr/bin/bwrap')
    a = ap.parse_args()

    spec = json.loads(a.spec.read_text())
    path, index = spec['path'], spec['index']
    src = base_file(a.repo, a.base, path)
    old, new = spec['old'].encode(), spec['new'].encode()
    assert src.count(old) == 1, 'mutation preimage must occur exactly once in the base file'
    faulty = src.replace(old, new, 1)

    observed = run_module(a.node, a.bwrap, faulty, spec['calls'])

    # Disjointness: no reproduction argument set may equal one the frozen assertions use
    # for this same path. Compared as serialised argument lists; the build fails on overlap.
    frozen = json.loads((a.store / 'frozen.json').read_bytes())
    used = {json.dumps(c['args'], sort_keys=True) for c in frozen['checks'] if c['path'] == path}
    mine = [json.dumps(c[1], sort_keys=True) for c in spec['calls']]
    assert not [m for m in mine if m in used], 'reproduction reuses a frozen assertion input'

    body = [HEADER]
    for (fn, args), out in zip(spec['calls'], observed):
        body += ['Call:', f'  {fn}({json.dumps(args)})', '',
                 'Observed output:', '  ' + json.dumps(out), '']
    body += ['Why this is wrong:', '  ' + spec['why'].replace('\n', '\n  '), '']

    case = a.cases / ('case-%02d' % index)
    case.mkdir(parents=True, exist_ok=True)
    (case / 'faulty.ts').write_bytes(faulty)
    (case / 'repro.txt').write_text('\n'.join(body))
    a.meta.mkdir(parents=True, exist_ok=True)
    (a.meta / ('case-%02d.json' % index)).write_text(json.dumps({
        'index': index, 'path': path, 'old': spec['old'], 'new': spec['new'],
        'calls': spec['calls'], 'observed': observed}, indent=1))
    print(json.dumps({'index': index, 'path': path, 'observed': observed}))


if __name__ == '__main__':
    main()
