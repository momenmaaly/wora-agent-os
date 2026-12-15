"""Extraction rules from part 3, as code. Identical for every case in a run."""

import re


def extract_block(reply: str):
    """Return (text, error). The fence rule, applied without judgement."""
    n = reply.count('```')
    if n == 0:
        return reply, None
    if n != 2:
        return None, 'reply contained %d fence markers (more than one block or an unterminated fence)' % n
    body = reply.split('```', 1)[1].rsplit('```', 1)[0]
    lines = body.split('\n')
    if lines and re.fullmatch(r'[A-Za-z0-9_+-]{1,12}', lines[0].strip() or ' '):
        lines = lines[1:]
    return '\n'.join(lines), None


def classify(reply: str, faulty: str):
    """Map one reply to (candidate_text, outcome, reason) for the whole-file format."""
    if not reply.strip():
        return None, 'rejected', 'empty reply'
    cand, err = extract_block(reply)
    if err:
        return None, 'rejected', err
    if faulty.startswith(cand) and cand != faulty:
        return None, 'rejected', 'partial file: reply is an exact prefix of the input and ends before the module does'
    if cand == faulty:
        return None, 'no-change', 'returned file is byte-identical to the faulty file; no patch to grade'
    return cand, 'scored', None
