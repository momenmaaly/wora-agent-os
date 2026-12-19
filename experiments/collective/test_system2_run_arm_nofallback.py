"""Regression test: system2.run_arm shuffled arm must not fall back.

Defect (pre-fix system2.py:108): on empty A/B exact-fit intersection the
shared helper answered pick(fitsB), discarding shuffled block-A evidence
and solving from unshuffled block-B fits alone (shuffled 5/8, 5/8, 4/8
on PR #64 sets where the exact no-fallback script gives 0/8 x3).
Fix: empty intersection answers lambda x: 0, matching
run_nofallback.py:35.

Run: python3 test_system2_run_arm_nofallback.py  (from this directory)
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from system2 import prims, candidates, gen_families, run_arm

P, N = prims([3, -3, 4], [5, 7, 9])
cands = candidates(P, N)
budget = len(cands) * 10
fams = gen_families(202, [3, -3, 4], [5, 7, 9])  # PR #64 heldout set

shuffled = run_arm("shuffled", fams, cands, budget)
print("shuffled solved:", shuffled["solved"], "/ 8 pooled", shuffled["pooled"])
assert shuffled["solved"] == 0, "shuffled control leaked: fallback present"
row = [r for r in shuffled["rows"] if r["family"] == "abs-3*mod7"][0]
assert row == {"family": "abs-3*mod7", "out_acc": 0.2, "solved": 0}, row
print("PASS: shuffled = 0/8, no fallback through shared run_arm")
