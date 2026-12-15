#!/usr/bin/env python3
"""One model completion for one case, mirroring the production loop's own call.

The shape mirrors the loop's planner request at the frozen base commit: same base
URL, same generateContent path, same auth header, same temperature, same output
token default. One deviation, deliberate and declared: no responseMimeType,
because the loop asks its planner for a JSON plan and this task asks for source
code or a patch.

The credential is read from a file path given on the command line, inside this
process. It is never printed, logged, echoed or written anywhere. Callers are
expected to point it at a private 0600 file and to delete that file when the run
ends.
"""
import argparse, json, time, urllib.error, urllib.request
from pathlib import Path

BASE = 'https://generativelanguage.googleapis.com/v1beta'
MODEL = 'gemini-2.5-flash'


def call(key_file: Path, prompt: str, max_tokens: int = 3000, temperature: float = 0.1,
         timeout: int = 30):
    key = key_file.read_text().strip()
    body = {
        'contents': [{'role': 'user', 'parts': [{'text': prompt}]}],
        'generationConfig': {'temperature': temperature, 'maxOutputTokens': max_tokens},
    }
    req = urllib.request.Request(
        f'{BASE}/models/{MODEL}:generateContent',
        data=json.dumps(body).encode(),
        headers={'content-type': 'application/json', 'x-goog-api-key': key},
        method='POST')
    started = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read())
            status = resp.status
    except urllib.error.HTTPError as exc:
        return {'http_status': exc.code, 'error': exc.read().decode()[:600],
                'seconds': round(time.time() - started, 3)}
    cand = (payload.get('candidates') or [{}])[0]
    text = ''.join(p.get('text', '') for p in (cand.get('content') or {}).get('parts', []) or [])
    usage = payload.get('usageMetadata') or {}
    return {'http_status': status, 'model': MODEL, 'text': text,
            'finish_reason': cand.get('finishReason'),
            'usage': {k: usage.get(k) for k in ('promptTokenCount', 'candidatesTokenCount',
                                                'thoughtsTokenCount', 'totalTokenCount')},
            'seconds': round(time.time() - started, 3)}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--key-file', type=Path, required=True)
    ap.add_argument('--prompt-file', type=Path, required=True)
    ap.add_argument('--out', type=Path, required=True)
    ap.add_argument('--max-tokens', type=int, default=3000)
    ap.add_argument('--temperature', type=float, default=0.1)
    ap.add_argument('--timeout', type=int, default=30)
    a = ap.parse_args()
    result = call(a.key_file, a.prompt_file.read_text(), a.max_tokens, a.temperature, a.timeout)
    a.out.write_text(json.dumps(result, indent=1))
    print(json.dumps({k: v for k, v in result.items() if k != 'text'}))
