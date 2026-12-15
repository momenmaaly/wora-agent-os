# Wora stage C: a held-out repair measure, as far as it can be published

This directory is the part of the stage C measure that can leave the private
grader. It is five parts, and there is nothing else:

| part | file | what it is |
| --- | --- | --- |
| 1 | `01-method.md` | how a case is authored blind, how it is scored, what a scored case produces |
| 2 | `02-runtime-provenance.md` | the pinned runtime, its digests, and how each was obtained and checked |
| 3 | `03-counting-rules.md` | extraction and counting rules, the arithmetic from a run to a published figure, and the derivability rule behind "11 of 11" |
| 4 | `04-harness/` | the authoring and scoring machinery |
| 5 | `05-results.md` | the aggregate results, each with its date, format and denominator |

## What this is not

It does not contain the graded cases. The mutations, the frozen assertions, the
source of the graded modules and the reproductions built from them are withheld
by design, and no part of this directory quotes, paraphrases or reconstructs
them.

## The honest limit, stated once and meant

A stranger holding this directory can verify three things: the method, because it
is written out to the point where it could be re-implemented; the runtime
provenance, because every digest is published and can be recomputed from the
named upstream artifacts; and the arithmetic, because the counting rules are
written down and every published figure can be re-derived from the case records
they came from.

A stranger cannot re-derive the numbers, because the case material is withheld.
The figures below are therefore checkable for consistency and not reproducible
in the sense that matters to a sceptic. That is the cost of keeping a holdout
unburnt, and it is stated here rather than implied away. If the case material is
ever published, the numbers become reproducible and the holdout dies. Both cannot
be had at once.

## Provenance of this directory

Everything in it was produced from the private grader by the agent that operated
it, on 15 December 2026, and audited for leaked case material before publication
by content rather than by filename: every mutation preimage, every frozen
assertion, every line of the graded sources, every case identifier and every
absolute path into the private store was searched for in every file here,
including comments, fixture data and examples. What that audit found and what was
removed is reported to the operator, not published here.
