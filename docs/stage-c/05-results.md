# 5. Results

Every figure below was produced by the runtime pinned in part 2, against one
suite. All runs recorded the same manifest digest,
`f17dd3e92be9e7d5deee69c32433c0f415972db922e3759082bb617c85a4d5cc`, which is a
commitment that the same seventeen assertions over the same three modules produced
all of them. A run whose runtime or manifest digest differed would have been
refused rather than reported.

Every run is over the same thirteen cases. Two of the thirteen are not derivable
from the evidence an author is given (part 3.4), so every figure appears twice: over
all thirteen, and over the eleven eligible ones.

## Run A - 14 December 2026 - diffs - three cases, three independent authors

| | |
| --- | --- |
| format | unified diff |
| author | three separate blind authoring agents, one case each, a general capable model, not the model the production loop runs |
| attempted | 3 |
| repaired | 3 |
| rejected | 0 |
| graded non-repair | 0 |
| regressions | 0 |
| INCONCLUSIVE | 0 |

Each author was given only the prompt from part 1.2, with a standing instruction
not to search the web or fetch the repository, and each transcript was read in full
and checked for network access before its score counted. This run answers whether
the bench is solvable at all by a capable model given one file and one
reproduction. It is not a measurement of the production loop.

## Run B - 14 December 2026 - diffs - thirteen cases, the production loop's model

| | all thirteen | eligible eleven |
| --- | --- | --- |
| attempted | 13 | 11 |
| repaired | 8 | 7 |
| rejected | 4 | 4 |
| graded non-repair | 1 | 0 |
| regressions | 0 | 0 |
| INCONCLUSIVE | 0 | 0 |

Arithmetic: 13 = 8 + 4 + 1. Eligible: 11 = 7 + 4.

Every reply ended in a normal stop, none was cut off by the output-token limit, and
the largest completion was 338 tokens against a 3000-token budget.

## Run C - 14 December 2026 - whole file - thirteen cases, the production loop's model

| | all thirteen | eligible eleven |
| --- | --- | --- |
| attempted | 13 | 11 |
| repaired | 12 | 11 |
| rejected | 0 | 0 |
| graded non-repair | 1 | 0 |
| regressions | 0 | 0 |
| INCONCLUSIVE | 0 | 0 |

Arithmetic: 13 = 12 + 0 + 1. Eligible: 11 = 11.

Run C differs from run B in one thing: the prompt asks for the complete corrected
file instead of a unified diff. Same model, same temperature, same output-token
budget, same timeout, same module text, same reproduction, same extraction
discipline, same scoring path. The two prompts were verified to differ by one
contiguous block for every case.

## What the two runs together say

Run B's four rejections were all failures of patch form rather than of diagnosis: a
reply with no fenced block, two with hunk headers that disagree with their own
bodies, and one written against a file that does not exist. Three of those four had
the correct line and the correct replacement in the reply. Run C recovers all four,
because a whole file cannot be mis-hunked.

On the eleven cases whose answer is derivable from the evidence given, the same
model repairs 7 of 11 when it must emit a patch and 11 of 11 when it may return the
file. The residual after the format is taken out of the way is exactly one case, and
it is one of the two that were flagged in advance as unanswerable from the evidence.

Read alone, 8 of 13 would understate the system: it counts an emission defect as a
capability ceiling. Read alone, 12 of 13 would overstate it: it hides that a case
whose correct value is not in the evidence cannot be repaired by anyone. Both
figures are published here, with their denominators and their eligible sets, because
either one on its own is a misleading number.

## Not yet published, and why

A second independent authoring run of the same bench is planned and has not been run.
Its stated purpose is two-part: a stability band from a second independent authoring
run, and a check that the bench and production agree now that production's repair
path asks for the whole file back. It is deferred until production has completed its
first real repair, because the agreement question does not exist before then. When
it runs, its figure will be published here with its date and denominator, and it will
not replace runs B or C.

## What a reader can and cannot do with this

Every figure can be checked for arithmetic against the rules in part 3, and the
runtime can be checked against part 2. None of them can be re-derived, because the
cases are withheld. That limit is stated in the README and it is the price of an
unburnt holdout.
