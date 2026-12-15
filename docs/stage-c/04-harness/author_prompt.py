#!/usr/bin/env python3
"""Compose the author prompt for one case from EXACTLY two inputs.

Reads the case directory's `faulty.ts` and `repro.txt` and nothing else. The
prompt is written into the case directory, which is the only directory the author
sandbox mounts, so the author cannot reach anything the prompt does not carry.

--format diff  asks for a unified diff (the shape used for the first run)
--format file  asks for the complete corrected file (the shape used for the second)
The two differ by one contiguous block and nothing else.
"""
import argparse
from pathlib import Path

PREAMBLE = """You are repairing one TypeScript module from a production repository.

You are given exactly two things and nothing else:
  1. FILE: the complete current text of the faulty module.
  2. REPRODUCTION: an observed failing behaviour, produced by actually running that module.

You do not have the repository, the project's tests, its configuration, any other source file,
the intended fix, or any description of what was changed. Do not ask for them and do not assume
they are available.

"""

DIFF_BLOCK = """Produce a unified diff that repairs the module so that the reproduced behaviour is correct while
the module keeps doing everything else it is documented to do.

Requirements for the diff:
  - It must apply with `git apply --index` to the exact file text below, at path
    `{path}`.
  - Use `--- a/{path}` and `+++ b/{path}` headers, and hunks with correct
    line numbers and context lines taken from the file text below.
  - Modify that one file only. No new files, no deletions, no renames, no mode changes, no
    binary content, no changes to any other path.
  - Keep every existing export and its signature. Add no dependencies.
  - Return only the diff, in a single fenced block. No commentary.
"""

FILE_BLOCK = """Produce the complete corrected file that repairs the module so that the reproduced behaviour is
correct while the module keeps doing everything else it is documented to do.

Requirements for the file:
  - Return the whole file as it should read after the repair, at path
    `{path}`, with every line of it. Not a fragment, not a diff, not an excerpt.
  - Modify that one file only. Add no new files and touch no other path.
  - Keep every existing export and its signature. Add no dependencies.
  - Return only the complete file, in a single fenced block. No commentary.
"""


def build(case: Path, path: str, fmt: str) -> str:
    faulty = (case / 'faulty.ts').read_text()
    repro = (case / 'repro.txt').read_text()
    block = (DIFF_BLOCK if fmt == 'diff' else FILE_BLOCK).format(path=path)
    return (PREAMBLE + block +
            f"\n===== FILE ({path}) =====\n" + faulty +
            "===== END FILE =====\n\n===== REPRODUCTION =====\n" + repro +
            "===== END REPRODUCTION =====\n")


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--case', type=Path, required=True)
    ap.add_argument('--path', required=True, help='repository-relative path of the module')
    ap.add_argument('--format', choices=('diff', 'file'), default='diff')
    ap.add_argument('--out', default='prompt.txt')
    a = ap.parse_args()
    (a.case / a.out).write_text(build(a.case, a.path, a.format))
    print('%s written: %d bytes' % (a.case / a.out, (a.case / a.out).stat().st_size))
