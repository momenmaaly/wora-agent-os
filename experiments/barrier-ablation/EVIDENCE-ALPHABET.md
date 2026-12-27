# EVIDENCE - alphabet arms (registered in ARMS-ALPHABET.md)

Run: 2026-12-27T18:49:33Z, node v22.23.5, domain wora-discovery-replication-v1, arm diverse_bounded unchanged, inputs task.training.

affected 23/35 65.7% wilson [0.492,0.792] meanEvals 13775223
control 25/31 80.6% wilson [0.637,0.908] meanEvals 11939126

Per family, solved/n and mean evaluations:
- affected abs_bilinear 3/9 meanEvals 14798568 noExactFit 6
- affected cubic_mixed 6/6 meanEvals 12228269 noExactFit 0
- affected maxmin_square 7/12 meanEvals 14151044 noExactFit 4
- affected quartic_interaction 7/8 meanEvals 13220443 noExactFit 1
- control abs_bilinear 5/9 meanEvals 13926330 noExactFit 4
- control cubic_mixed 6/6 meanEvals 10920218 noExactFit 0
- control maxmin_square 10/12 meanEvals 11851107 noExactFit 2
- control quartic_interaction 4/4 meanEvals 9260339 noExactFit 0

Alignment: structuralRecovery true among solved = 0 of 48 solved, and 0 of 66 overall. The harness never reproduces the truth in its own render terms on this domain, in either group, so alignment does not discriminate affected from control.

Reference check: this run reproduces #85 results.json exactly where the sets overlap - maxmin 17/24, cubic 12/12, quartic 11/12.

Correction recorded: a first pass fed task.shuffledTraining instead of task.training and produced 0/35 and 0/31, which contradicts #85's committed 17/24. That pass was an artifact of the wrong input array; the arm is defined on task.training. The bad pass is kept in this record as the reason the reference check exists, and its numbers are not used.
