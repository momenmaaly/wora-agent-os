# Collective evidence without fallback — evidence record

Date: 2026-12-17. Experiment: `experiments/collective/run_nofallback.py`,
raw results `experiments/collective/results_nofallback.json`.

Question: with distributed data (4 agents block A, 4 block B), equal actual
point-evaluation budget (1,960,000 per arm per 8-family set, counted not
charged), and NO fallback when the exact-fit intersection is empty, does
communication beat independent agents and shuffled evidence?

Results (solved/8, pooled out-accuracy):
- heldout: single 5/0.625, independent 3/0.412, communicating 5/0.625,
  shuffled 0/0.062
- transfer (new primitives): single 5/0.625, independent 4/0.5,
  communicating 5/0.625, shuffled 0/0.013
- seed404: single 4/0.5, independent 4/0.5, communicating 4/0.5,
  shuffled 0/0.038

Reading: removing the fallback separates shuffled evidence completely
(0 solved everywhere), so the communicating result is attributable to the
exchanged evidence, not the selection mechanism. Communicating matches
the single pooled agent at equal budget on all three sets and beats
independent agents on two of three. It does not exceed the single agent;
no collective advantage beyond pooling is claimed. Agents are programmatic
strategies, not independent models.

Reproduce: `cd experiments/collective && python3 run_nofallback.py`
