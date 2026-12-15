#!/usr/bin/env python3
"""One run: one authoring invocation per case, then score each one.

Two phases on purpose. `call` persists every raw reply before any score exists, so
a reply cannot be lost or edited once its verdict is known. `score` then applies
the extraction rules and grades.

    run_wave.py call  --format diff --cases <dir> --state <json> --key-file <path>
    run_wave.py score --format diff --cases <dir> --state <json> --config <json>
    run_wave.py report --state <json> --eligible <idx,idx,...>

Case identity is passed in a small JSON map from case index to repository path.
That map is case material and is supplied by the operator; it is not part of this
repository.
"""
import argparse, json, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from completion_client import call as completion
from extract import classify, extract_block


def load(path):
    return json.loads(path.read_text()) if path.exists() else {}


def store(path, state):
    path.write_text(json.dumps(state, indent=1, sort_keys=True))


def make_diff(path, faulty, candidate):
    """Construct the patch mechanically from the preimage to the returned file."""
    with tempfile.TemporaryDirectory() as td:
        d = Path(td)
        subprocess.run(['git', 'init', '--quiet', str(d)], check=True)
        f = d / path
        f.parent.mkdir(parents=True)
        f.write_text(faulty)
        for args in (['add', '--', path], ['commit', '--quiet', '-m', 'base']):
            subprocess.run(['git', '-C', str(d), '-c', 'user.email=a@b', '-c', 'user.name=a'] + args,
                           check=True)
        f.write_text(candidate)
        return subprocess.run(['git', '-C', str(d), 'diff', '--no-color', '--', path],
                              capture_output=True, text=True).stdout


def phase_call(a):
    state = load(a.state)
    prompt_name = 'prompt.txt' if a.format == 'diff' else 'prompt-fullfile.txt'
    for index in a.indices:
        key = str(index)
        if state.get(key, {}).get('raw_saved'):
            continue
        prompt = (a.cases / ('case-%02d' % index) / prompt_name).read_text()
        res = completion(a.key_file, prompt, a.max_tokens, a.temperature, a.timeout)
        raw = {'mutant_index': index, 'format': a.format, 'model': res.get('model'),
               'temperature': a.temperature, 'max_output_tokens': a.max_tokens}
        raw.update(res)
        (a.state.parent / 'replies').mkdir(exist_ok=True)
        (a.state.parent / 'replies' / ('case-%02d.json' % index)).write_text(json.dumps(raw, indent=1))
        state[key] = {'raw_saved': True, 'http_status': res.get('http_status'),
                      'finish_reason': res.get('finish_reason'),
                      'reply_chars': len(res.get('text') or ''), 'usage': res.get('usage')}
        store(a.state, state)
        print(json.dumps({'case': index, 'http': res.get('http_status'),
                          'finish': res.get('finish_reason'),
                          'chars': len(res.get('text') or '')}))


def phase_score(a):
    state = load(a.state)
    paths = json.loads(a.paths.read_text())
    for index in a.indices:
        key = str(index)
        if state.get(key, {}).get('verdict'):
            continue
        raw = json.loads((a.state.parent / 'replies' / ('case-%02d.json' % index)).read_text())
        if raw.get('http_status') != 200 or not (raw.get('text') or '').strip():
            state[key].update(verdict='rejected', repaired=0, reason='no usable reply')
            store(a.state, state); continue
        if raw.get('finish_reason') == 'MAX_TOKENS':
            state[key].update(verdict='rejected', repaired=0,
                              reason='reply truncated: finishReason MAX_TOKENS')
            store(a.state, state); continue
        faulty = (a.cases / ('case-%02d' % index) / 'faulty.ts').read_text()
        if a.format == 'file':
            cand, outcome, reason = classify(raw['text'], faulty)
            if outcome != 'scored':
                state[key].update(verdict=outcome, repaired=0, reason=reason)
                store(a.state, state); continue
            patch = make_diff(paths[str(index)], faulty, cand)
        else:
            cand, err = extract_block(raw['text'])
            if err:
                state[key].update(verdict='rejected', repaired=0, reason=err)
                store(a.state, state); continue
            patch = cand
        if not patch.strip():
            state[key].update(verdict='no-change', repaired=0,
                              reason='submission is byte-identical to the faulty file')
            store(a.state, state); continue
        pf = a.state.parent / 'submissions' / ('case-%02d.diff' % index)
        pf.parent.mkdir(exist_ok=True)
        pf.write_text(patch)
        out = subprocess.run([sys.executable, str(HERE / 'score_case.py'), '--config', str(a.config),
                              '--case-index', str(index), '--submission', str(pf)],
                             capture_output=True, text=True).stdout.strip()
        try:
            v = json.loads(out)
        except Exception:
            state[key].update(verdict='INCONCLUSIVE', repaired=None, reason=out[:300])
        else:
            state[key].update(verdict=v['status'], repaired=v['repaired'],
                              regressions=v.get('regressions'), run_id=v.get('run_id'),
                              reason=v.get('reason'))
        store(a.state, state)
        print(json.dumps({'case': index, 'verdict': state[key]['verdict'],
                          'repaired': state[key]['repaired']}))


def phase_report(a):
    state = load(a.state)
    eligible = [int(x) for x in a.eligible.split(',')] if a.eligible else sorted(map(int, state))
    def tally(idxs):
        return dict(attempted=len(idxs),
                    repaired=sum(state[str(i)].get('repaired') or 0 for i in idxs),
                    rejected=sum(1 for i in idxs if state[str(i)].get('verdict') == 'rejected'),
                    non_repair=sum(1 for i in idxs if state[str(i)].get('verdict') in ('graded', 'no-change')
                                   and not state[str(i)].get('repaired')),
                    inconclusive=sum(1 for i in idxs if state[str(i)].get('verdict') == 'INCONCLUSIVE'),
                    regressions=sum(state[str(i)].get('regressions') or 0 for i in idxs))
    print(json.dumps({'all': tally(sorted(map(int, state))), 'eligible': tally(eligible)}, indent=1))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('phase', choices=('call', 'score', 'report'))
    ap.add_argument('--format', choices=('diff', 'file'), default='diff')
    ap.add_argument('--cases', type=Path, default=Path('packs'))
    ap.add_argument('--state', type=Path, default=Path('run-state.json'))
    ap.add_argument('--paths', type=Path, help='JSON map of case index to repository path')
    ap.add_argument('--config', type=Path)
    ap.add_argument('--key-file', type=Path)
    ap.add_argument('--eligible', default='')
    ap.add_argument('--max-tokens', type=int, default=3000)
    ap.add_argument('--temperature', type=float, default=0.1)
    ap.add_argument('--timeout', type=int, default=30)
    ap.add_argument('indices', nargs='*')
    a = ap.parse_args()
    a.indices = [int(x) for x in a.indices]
    {'call': phase_call, 'score': phase_score, 'report': phase_report}[a.phase](a)
