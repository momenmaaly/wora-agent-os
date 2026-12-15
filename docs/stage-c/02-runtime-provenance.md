# 2. Pinned runtime provenance

Every published figure was produced by one runtime, pinned by SHA-256. The pins
are published so that a stranger can recompute them from the named upstream
artifacts and confirm that the numbers were produced by the runtime described
here rather than by whatever happened to be installed.

## 2.1 The pins

| role | what it is | SHA-256 |
| --- | --- | --- |
| node | Node.js v22.24.0, `./usr/bin/node` extracted from the NodeSource Debian package `nodejs 22.24.0-1nodesource1_amd64.deb` | `72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e` |
| bubblewrap | Bubblewrap 0.6.1, the `bwrap` executable from the Ubuntu Jammy package `bubblewrap 0.6.1-1ubuntu0.1`, retained in a pinned archive | `d78807229d616606e339c5988392b9e0ab4a6a6998fa51e4590837f426a12fca` |
| probe | `probe.mjs`, the isolated worker's runner: reads a JSON call list on stdin, imports the module under test, writes the results as JSON | `96b1c4e1f6cdb8b154056a8e69382f7b65b0e5f937844d3e32d074299ab23da1` |
| runner | `grader.py`, the grading runner: fetch, extract, isolate, execute, compare, record | `e69b3b8089c53d9af9aeff6f0a987d5280d667b585c9e6877f63f871778925fb` |
| manifest | `frozen.json`, the sealed manifest that commits to the graded cases and their assertions | `f17dd3e92be9e7d5deee69c32433c0f415972db922e3759082bb617c85a4d5cc` |

The manifest pin is also written to a separate lock file, and the runner refuses
to grade unless the lock matches the manifest's own digest. A changed manifest is
therefore a refused run, not a quietly different suite.

The two archives that carry the binaries and the runner are themselves pinned: the
bubblewrap pin archive is
`04c2b339765158c1aa8531e2ea52ed1fbacea906b35f066f06acaa223fe9f3b5` and the
sealed grader archive is
`8ec7a40ad70b9c50bad10f199890be6622881a1f5e4a10eb537f09fddc36816b`. Both
archives are withheld; their digests are published as commitments that the runtime
used was the runtime described.

## 2.2 How each was obtained

- **node.** Downloaded from the NodeSource package pool for the exact version and
  release, and the binary extracted from the package with `dpkg-deb --fsys-tarfile`
  piped to `tar -xOf`, without a system install. The extracted binary was hashed
  and compared to the pin.
- **bubblewrap.** The two ordinary Ubuntu mirror URLs for that precise old package
  returned 404, so the executable was taken from the retained pin archive rather
  than from a newer package that merely reports version 0.6.1. The archive digest
  and the executable digest were both checked.
- **probe and runner.** Taken from the sealed grader archive and checked against
  the digests the manifest commits to, so the pins commit to their contents rather
  than to an upstream release.

## 2.3 How the check is run

From the unpacked grader directory, which contains the manifest at
`store/frozen.json` and the two files beside it, with the paths to the two actual
binaries:

    python3 -c 'import hashlib,json,pathlib,sys; p=pathlib.Path; \
      pins=json.loads(p("store/frozen.json").read_bytes())["runtime"]; \
      checks=dict(zip(("node","bubblewrap","probe","runner"),(sys.argv[1],sys.argv[2],"probe.mjs","grader.py"))); \
      bad=[k for k,v in checks.items() if hashlib.sha256(p(v).read_bytes()).hexdigest()!=pins[k]]; \
      print("MISMATCH: "+", ".join(bad) if bad else "All four runtime pins match"); sys.exit(bool(bad))' \
      /path/to/node /path/to/bwrap

The runner performs the same comparison at the start of every graded run and
refuses to grade if the runner, the probe, the two binaries or the manifest have
changed. That refusal is reported as INCONCLUSIVE rather than as a zero.

## 2.4 Host requirements, and what hashes do not prove

The sandbox needs a Linux x86_64 host with working unprivileged bubblewrap user,
PID and network namespaces, including nested namespaces, because the grading
runner starts its own sandbox inside the outer one. Matching digests do not
establish that. On a host without those namespaces the runtime cannot start, and
the correct response is to say so and stop rather than to grade without isolation.

The host used for every published figure was checked in that order: digests
first, then a known-good control through the full path, and only then any case.

## 2.5 The control

Before any held-out case was scored, a known-good submission for one calibration
case was run through the same path. It returned one repair, zero regressions,
seventeen assertions, in under ten seconds, and the manifest digest in the record
matched the published pin. That control is calibration only: the case it uses is
disclosed to the operator, and it can never be counted in a published figure.
