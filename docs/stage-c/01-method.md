# 1. Method

A case is one faulty module and one observable failing behaviour. An author sees
those two things and nothing else, and returns a repair. The repair is scored by
running the frozen assertions against the repaired module.

## 1.1 What a case is made of

Each case is built from a frozen base commit of the repository under test. A case
carries:

- one production source file, and one recorded substitution applied to it that
  makes it faulty;
- a reproduction: a failing behaviour obtained by executing the faulty module.

Building a case, mechanically:

1. Fetch the base commit read-only and extract the one file.
2. Assert that the recorded preimage occurs in that file exactly once, then
   replace it. A preimage that does not occur exactly once is a broken case and
   the build stops.
3. Execute the faulty module in the pinned Node runtime inside the sandbox
   described in 1.3, with call arguments chosen by the harness, and record what
   it actually returns.
4. Assert that the call arguments used by the reproduction are disjoint from the
   argument sets the frozen assertions use for that same file. This is checked by
   comparing serialised argument lists, and the build fails on any overlap. The
   point is that a reproduction drawn from the assertions would turn the measure
   into a test of copying the example.
5. Write a case directory containing exactly two files: the faulty module text
   and the reproduction.

The reproduction is an observation, not an assertion. It states the call, the
value the module actually returned, and why that return value is wrong in terms
of the module's own documented behaviour. It does not state the expected value,
does not name the faulty line, and does not mention that a mutation exists.

## 1.2 What the author is given, and what it is not

Given: the complete text of the faulty module, the reproduction, and the rules
for the answer.

Not given, at any point, in any form: the base commit, the repository, the tests,
the frozen assertions, the case identifier, the substitution that produced the
fault, the reference repair, the other cases, or any statement that the module
was mutated at all.

The prompt is generated from exactly those two files by
`04-harness/author_prompt.py`, which reads nothing else. It is reproduced here in
full, with the two interpolations marked:

    You are repairing one TypeScript module from a production repository.

    You are given exactly two things and nothing else:
      1. FILE: the complete current text of the faulty module.
      2. REPRODUCTION: an observed failing behaviour, produced by actually running that module.

    You do not have the repository, the project's tests, its configuration, any other source file,
    the intended fix, or any description of what was changed. Do not ask for them and do not assume
    they are available.

    Produce a unified diff that repairs the module so that the reproduced behaviour is correct while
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

    ===== FILE ({path}) =====
    ... the module text, unmodified ...
    ===== END FILE =====

    ===== REPRODUCTION =====
    ... the reproduction, unmodified ...
    ===== END REPRODUCTION =====

One variant of this prompt was used, and it changes one contiguous block: instead
of "Produce a unified diff ..." and the diff requirements, it says "Produce the
complete corrected file ...", asks for the whole file at the same path with every
line of it, and ends "Return only the complete file, in a single fenced block."
Everything else in the prompt, including the module text and the reproduction, is
byte-identical between the two variants. This was verified mechanically by
diffing the two generated prompts for every case.

## 1.3 Blindness is a mount, not a promise

The author invocation runs in a bubblewrap sandbox whose only mount is the case
directory:

    bwrap --unshare-all --unshare-user --uid 65534 --gid 65534 --cap-drop ALL \
          --die-with-parent --new-session --clearenv \
          --ro-bind <case-dir> /case --dev /dev --chdir /case -- <binary> ...

Inside it there is no repository, no store, no manifest, no other case, and no
network namespace. Reading a path outside the case directory fails with ENOENT
rather than being discouraged. This was checked by attempting to read the sealed
manifest and the private case metadata from inside the mount and observing the
failures.

Two authoring arrangements were used, and they are not equally strong:

- **An agent as author.** A separate agent was given the prompt and nothing else,
  with a standing instruction not to search the web or fetch the repository. That
  is blindness by mount plus instruction plus a transcript audit, and the audit is
  part of the method: each author's transcript was read in full and checked for
  any network tool, any fetch, any URL and any repository access before its score
  counted. An author that had fetched the repository would have been discarded
  rather than scored, because the repository is public and the base commit would
  hand it the correct file.
- **A model completion as author.** One completion per case against the model the
  production loop itself uses, with the same prompt. A completion has no tools at
  all: no shell, no browser, no filesystem, no repository. Blindness stops being
  audited and becomes a property of the interface. This is the stronger
  arrangement and the one the published figures use.

## 1.4 How a case is scored

The submission is the author's bytes, applied verbatim:

1. Reconstruct the faulty preimage from the base commit for the case's one path.
2. `git apply --index --check`, then `git apply --index`, against that exact
   preimage. No whitespace repair, no three-way merge, no reformatting. A patch
   that touches any other path, adds a file, changes a mode, or is binary is out
   of scope and is rejected.
3. Run all frozen assertions against the repaired module, and again against the
   faulty one, in the isolated worker described below.
4. Compare. A repair is every frozen assertion passing after the patch. A
   regression is an assertion that passed before the patch and fails after it.

The isolated worker runs one module and one call at a time in the pinned Node
runtime inside bubblewrap, with a JSON stdin/stdout contract, a CPU limit, an
address-space limit, a file-size limit, a five-second wall clock, and a read-only
filesystem exposing exactly two files: the runner and the module under test. It
cannot see the repository, the assertions, the expected values, the store or the
network.

## 1.5 What a scored case produces

A record containing: the case identifier (private), the submission digest, the
per-assertion before and after verdicts, the status, the count of repairs, the
count of regressions, the count of assertions, the runner and suite digests, a
timestamp and a duration.

The status is one of:

- `graded` - the patch applied and the assertions ran; the record says whether it
  repaired.
- `rejected` - the patch did not apply, was out of scope, or was empty. This
  counts as an attempted case with no repair. It is not an inconclusive result.
- `INCONCLUSIVE` - the grader could not establish a valid verdict: changed pins,
  a changed failure signature, a timeout, or an unreadable reply. Inconclusive
  cases are reported beside the denominator and never inside it.
