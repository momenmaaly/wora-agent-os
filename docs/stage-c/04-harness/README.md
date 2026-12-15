# 4. Harness

The authoring and scoring machinery. This is the logic that produced the
published figures, with three things removed: the case table, every absolute path
into the private store, and the credential path. What remains is generic and takes
its inputs as arguments.

    author_prompt.py      builds the author prompt from exactly two files
    repro-runner.mjs      the isolated worker's runner, runs inside the sandbox
    build_case.py         builds one case pack: faulty module text + reproduction
    extract.py            the extraction rules from part 3, as code
    completion_client.py  one model completion, credential read from a file path
    run_wave.py           one invocation per case, then score, then aggregate
    score_case.py         applies a submission to the preimage and grades it
    case-spec.example.json  the shape of a private case spec, with no real values

What is deliberately absent: the mutations, the frozen assertions, the graded
modules, the reproductions, and anything that identifies a case. The grader itself
(`grader.py`, `probe.mjs`, `frozen.json`) is withheld, and its digests are in part
2.

## Wiring

`build_case.py` needs the private manifest (for the disjointness check) and a case
spec; `score_case.py` needs the private adapter and the store. Everything else
works with the case packs alone.

    # 1. build a case pack from a private spec
    python3 build_case.py --spec specs/case.json --repo repo.git --base <sha> \
        --store <grader-dir>/store --cases packs --meta meta

    # 2. author it, blind, in a sandbox that mounts only the pack
    python3 author_prompt.py --case packs/case-XX --path <path/to/module>.ts
    bwrap --unshare-all --unshare-user --uid 65534 --gid 65534 --cap-drop ALL \
          --die-with-parent --new-session --clearenv \
          --ro-bind packs/case-XX /case --dev /dev --chdir /case -- <author-binary>

    # 3. score the submission
    python3 score_case.py --config config.json --case-index <n> --submission answer.diff

A run is two phases on purpose: every reply is persisted before any score exists,
so a reply cannot be lost or edited once its verdict is known.

## Fidelity

This directory is the code that ran, not a reconstruction of it, and that is
checkable in three ways against the private packs:

- `author_prompt.py` regenerates the exact prompts that were used, byte for byte,
  in both formats. Verified against eight generated prompts: four cases, each in
  the diff and the whole-file format, all identical to the prompts the authors
  actually received.
- `extract.py` regenerates the exact submissions that were scored. Verified on the
  diff run: thirteen of thirteen extracted submissions byte-identical to the
  thirteen that went to the grader.
- The same module reproduces the whole-file run's classification: thirteen of
  thirteen recorded outcomes, rejections included.

What was removed to make it publishable, and nothing else: the case table, every
absolute path into the private store, and the credential path. Those are now
command-line arguments.
