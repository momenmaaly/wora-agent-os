# 3. Extraction and counting rules

This part exists so that a published figure can be re-derived from a run rather
than taken on trust. It states how a model's reply becomes a submission, what each
outcome is called, how the arithmetic works, and what makes a case eligible for
the headline set.

## 3.1 From a reply to a submission

**Diff format.** The reply is a diff.

1. Count the fence markers in the reply.
   - Zero: the whole reply, verbatim, is the submission.
   - Exactly two: the text between them is the submission, with a bare language
     tag line dropped if one is present.
   - Anything else: rejected. More than one block, or an unterminated fence, is a
     rejection, and no judgement is made about which block looks better. Choosing
     between candidates would be authorship, not extraction.
2. No repair of the bytes. No re-indenting, no re-adding a line, no trimming, no
   trailing-newline fix, no header rewriting. If `git apply` rejects it, it is a
   rejection.

**Whole-file format.** The reply is the complete corrected file.

1. The same fence rule as above.
2. A reply that is an exact prefix of the faulty file, and shorter than it, is a
   rejection recorded as a partial file: the reply ends before the module does.
   That is a string test, not a judgement.
3. A returned file byte-identical to the faulty one is a non-repair, not a
   rejection: there is no patch to grade, and the case is reported as a non-repair
   with that reason.
4. A returned file that differs only in whitespace is still scored. It produces a
   whitespace-only patch, the assertions run, and it is a graded non-repair.
5. The patch scored is constructed mechanically from the faulty preimage to the
   returned file, so it applies by construction. In the whole-file format,
   therefore, every rejection comes from extraction or truncation and never from
   patch form.

**Both formats.** An empty reply, a reply cut off by the output-token limit, or an
HTTP error after at most one transport retry with identical prompt bytes, is a
rejection with the reason recorded. A prompt is never re-sent in modified form to
rescue a case.

## 3.2 What each outcome is called

- **attempted** - one authoring invocation for one case. Thirteen cases, thirteen
  invocations, thirteen attempts, regardless of what came back.
- **repaired** - the grader returned a graded verdict with the repair flag set:
  every frozen assertion passed after the patch.
- **rejected** - the submission did not apply, was out of scope, was empty, or
  could not be extracted. A rejection counts as an attempted case with no repair.
  It is not inconclusive.
- **non-repair (graded)** - the submission applied and the assertions ran, and at
  least one assertion still failed. The case was attempted and did not repair.
- **regression** - a frozen assertion that passed before the patch and fails after
  it. Regressions are counted and reported separately. A rejected submission is
  never run against the assertions, so its regression count is null rather than
  zero, and it is reported as null.
- **INCONCLUSIVE** - the grader could not establish a valid verdict: changed pins,
  a changed failure signature, a timeout, or an unreadable reply. Reported beside
  the denominator, never inside it. An inconclusive case is not a zero.

## 3.3 The arithmetic

A published figure is always three numbers: repairs, attempts, and the case set
they are over, plus the separate counts of rejections, graded non-repairs and
regressions, and the INCONCLUSIVE count reported outside the denominator.

Worked from the diff run: 13 attempts = 8 repairs + 4 rejections + 1 graded
non-repair, 0 inconclusive, 0 regressions. On the eligible set of 11: 11 attempts
= 7 repairs + 4 rejections.

Worked from the whole-file run: 13 attempts = 12 repairs + 0 rejections + 1 graded
non-repair, 0 inconclusive, 0 regressions. On the eligible set of 11: 11 attempts
= 11 repairs.

The denominator never shrinks to absorb a bad case. A case that could not be
graded is inconclusive and stays outside; a case that was graded and failed stays
inside.

## 3.4 The derivability rule, and the two excluded cases

A case is **derivable** when the correct repair can be determined from the two
things the author is given: the module text and the reproduction. A case is **not
derivable** when the correct value or structure appears nowhere in either, so that
the only way to reach it is to guess. That is a property of the case, not of the
author, and it is decided by reading the two files the author would see, before
any author sees them.

Two of the thirteen cases are not derivable, and they are excluded from the
eligible set that produced "11 of 11":

1. **A constant whose correct value is stated nowhere.** The module declares a
   default that a comment describes in words without a number, and the
   reproduction only reports the value the default currently resolves to. Nothing
   in the two files says what the number should be, so any repair is a guess.
2. **A length cap whose correct value is not derivable from the faulty text.** The
   guard in the faulty module is internally consistent with the faulty constant, so
   the reproduction shows a block of exactly the boundary length being dropped
   while the code as written explains that behaviour. The only signal is that the
   constant is an odd number where a round one would be natural.

A third case is **marginal** and was kept inside the eligible set rather than
excluded: its default is one millisecond short of a duration the module's own
comment names in words, which is at least an inference rather than a guess. It is
counted against the author, and that is deliberate: a marginal case that carries a
signal should not be quietly removed.

These two cases were identified and flagged before any author ran, and the decision
to keep them inside the attempted denominator, with the eligible-set figure
reported beside the headline, was made before any model saw them. Their case
identifiers are withheld, because case identifiers are case material; the operator
can locate them in the private ledger from the descriptions above.

The rule is published because a figure whose exclusion rule is unpublished cannot
be checked at all. The identifiers are withheld because a published identifier
plus a public repository narrows the search for a withheld case, which is exactly
the leak the holdout depends on avoiding.
