# Out-of-grammar discovery — preregistration (frozen before implementation/data)

Date frozen: 2026-12-19 (Africa/Cairo). Repo: momenmaaly/wora-agent-os.
Isolated branch: research/out-of-grammar-discovery, pinned base main
0fcd16dce92d49bf4cb8c16047ec517c5b6b5254 (observed 2026-12-19 via
list_commits; main also receives state commits, base is pinned as stated).
No merge/deploy/shadow activation/production/spending. The running
wora-land-both-graded-noisy cycle on the PR #69 branch is not touched;
this experiment is standalone (no substrate-learning.ts edits).

## Question
Can a learner given ONLY examples discover a structural family that is
provably not representable in the previously supplied grammar G0, where
"discover" means exact structural recovery or functional equivalence,
not known-family selection, parameter fitting within G0, or a mislabeled
out-of-grammar (OOG) truth that collapses into G0 (the abs_diff defect)?

## Supplied grammar G0 (exactly as substrate-learning.ts, PR #69)
- bilinear: a*x*z + b*x + c*z + d; a,b,c in [-3,3], d in [-5,5] (3,773)
- modular: posmod(a*x + b*z + c, m) + d; a,b in [-4,4], c in [-5,5],
  m in {7,9,11,13}, d in [-3,3] (24,948)
- gated: max(a*x, b*z) + c*min(x,z) + d; a,b,c in [-3,3], d in [-5,5] (3,773)
- quadratic: a*x^2 + b*z^2 + c*x + d*z + e; a,b in [-2,2], c,d in [-3,3],
  e in [-5,5] (13,475)
Total 45,969 programs. Input domain for equivalence: all (x,z) in Z^2.

## Hidden truth families (evaluator/generator only; never given to learner)
Coefficients drawn per seed from the stated ranges; family stratified
2 seeds per family (disclosed, as in family-selection). Learner receives
examples only: no family identity, rule, seed, or parameters.
- H1 cubic_mixed: a*x^2*z + b*z^2*x + c*x + d*z + e;
  a,b in {-2,-1,1,2}, c,d in [-3,3], e in [-5,5].
- H2 abs_bilinear: a*|x|*z + b*|z|*x + c*x + d*z + e;
  a,b in {-2,-1,1,2} with a+b != 0, c,d in [-3,3], e in [-5,5].
- H3 maxmin_square: a*max(x,z)^2 + b*min(x,z)^2 + c*x + d*z + e;
  a,b in {-2,-1,1,2} with a != b (a=b collapses to a*(x^2+z^2), in G0;
  excluded by construction), c,d in [-3,3], e in [-5,5].
- H4 quartic_interaction: a*(x*z)^2 + b*x*z + c*x + d*z + e;
  a in {-2,-1,1,2}, b in [-3,3], c,d in [-3,3], e in [-5,5].

## Independent non-equivalence certification (per seed instance)
Certificate method (exhaustive, decisive): enumerate ALL 45,969 G0
programs from the G0 definition above in certifier code that shares no
code path with the learner; evaluate each against the hidden truth on
the witness grid W = [-15,15]^2 (961 points, subset of Z^2). A G0
program differing from truth at any witness point is not functionally
equivalent to truth on Z^2. Certificate passes iff every G0 program
differs somewhere on W; the minimum over G0 of max|diff| on W and the
count of G0 programs matching truth on all of W (must be 0) are
reported. This is a complete proof of non-equivalence on the full
domain Z^2, not a bounded-domain approximation, because W subset Z^2
and the enumeration of G0 is exhaustive.
Analytic cross-check (family level, independent of enumeration):
- H1: second finite difference in x is 2*a*z, unbounded in z. G0:
  bilinear 0; quadratic constant 2*a'; gated piecewise-linear in x
  (second difference bounded, nonzero only at the kink); modular
  bounded. None equals 2*a*z for a != 0 on Z^2.
- H2: on diagonal x=z=t, f=(a+b)*t*|t|+(c+d)*t+e, quadratic with
  coefficient sign flipping at t=0 (a+b != 0). G0 diagonal is
  quadratic with constant coefficient, linear, or bounded.
- H3: at z=0, f=a*x^2+c*x+e for x>0 and b*x^2+c*x+e for x<0, a != b:
  quadratic coefficient depends on sign(x). No G0 family does this
  (quadratic/bilinear constant coefficient, gated linear, modular
  bounded).
- H4: diagonal a*t^4+(b+c+d)*t+e, quartic growth; G0 diagonal growth
  is at most quadratic (bilinear/quadratic), linear (gated), bounded
  (modular).
If any certificate fails, that seed is a generator defect: kept in the
record, counted as false acceptance / gate failure as applicable, seeds
never re-drawn.

## Learner (native discovery arm) — representability in principle
Generic term invention + sparse exact synthesis. No family templates.
- Term library: all expressions of size <= 5 nodes over leaves {x,z,1},
  unary {abs, sq}, binary {+,-,*,max,min}, deduplicated by value
  signature on probe grid [-8,8]^2 step 2 (81 points), keeping smallest
  size then lexicographically smallest rendering. Library generation
  cost (evaluations, wall) is counted in the native arm.
- Model: sum of <= 5 terms, coefficients in {-2,-1,1,2}, except the
  constant term 1 whose coefficient range is [-5,5]. Each library term
  used at most once.
- Search: beam search over partial sums minimizing total absolute
  residual on training examples; beam width 64; states deduplicated by
  (term-set, residual signature); expansion tries every unused library
  term x every allowed coefficient. Deterministic tie-breaks:
  lower residual, then fewer terms, then lexicographic rendering.
  Search stops at first depth where an exact fit (residual 0) exists in
  the beam, or depth 5, or budget cap.
- Representability: each hidden family is a sum of <= 5 library terms
  (x^2*z and z^2*x size 5; |x|*z, |z|*x, sq(max(x,z)), sq(min(x,z)),
  sq(x*z) size 4; x, z, 1 leaves) with coefficients in range, so exact
  recovery is representable in principle. Whether beam search finds it
  is the empirical question. Primitives are designer-supplied generic
  operations; family structure is not supplied. Any positive claim is
  scoped exactly to that.
- Abstention (explicit): accept only if exact fit found AND all exact
  fits found in the final beam agree on probe grid [-15,15]^2 step 3
  (121 points). Otherwise abstain with status no_exact_fit (none found)
  or ambiguous_exact_fits (found exact fits disagree on probe).
  Limitation disclosed: ambiguity check covers exact fits found by the
  bounded beam search, not exhaustive over the synthesis space.
- Empty input: abstain (status no_examples), predict 0 for scoring.

## Data per seed
Seeds: OOG 20261701-20261708 (families H1,H2,H3,H4,H1,H2,H3,H4 in seed
order, stratified disclosed); in-grammar control seeds 20261711-20261714
(bilinear, modular, gated, quadratic; parameters uniform in G0 bounds,
a != 0 where the family has a leading coefficient a). RNG: mulberry32
seeded per seed; parameter draws then input draws, order fixed in
generator code.
- Training: 36 distinct (x,z) uniform in [-6,6]^2.
- Held-out (40): 24 extrapolation distinct points uniform in [-12,12]^2
  with max(|x|,|z|) in [7,12], disjoint from training; 16 composition
  points f(f(x,z),w) with x,z in [-4,4], w in [-3,3]. Exact integer
  arithmetic; generator asserts all values safe integers.
- Equivalence grid (evaluator only): [-15,15]^2 exhaustive (961 points).

## Arms (same examples, same budget caps per seed)
Budget caps per arm per seed: 12,000,000 candidate-example evaluations
(one evaluation = scoring one candidate/term against one example or
probe point; setup, screening, ordering, verification all counted),
120 s wall, memory reported (RSS/heap delta, coarse). Actual
evaluations, wall ms, and memory reported per arm per seed; unused
budget is reported, not padded. Cost ratios vs supplied arm disclosed;
no efficiency claim from evaluation counts alone.
1. native_discovery: learner above.
2. supplied_exhaustive: exhaustive G0 induction (min total abs error,
   complexity/family/lexicographic tie-breaks as substrate-learning.ts;
   abstain unless unique exact-fit signature on probe grid).
3. supplied_guided: G0 search with 6-example screening and incumbent
   pruning that provably returns the same program/status as exhaustive;
   reproduction checked per seed.
4. retrieval_only: exact (x,z) key lookup in training; abstain on miss
   (predict 0 for scoring, abstention counted).
5. memorization_nn: nearest training example (Manhattan, lexicographic
   tie-break), predict its y; never abstains.
6. random_synthesis: random sparse combos (<=5 library terms,
   coefficients as learner) scored on training until exact fit or the
   evaluation cap; abstain unless exact fit found (then same probe
   agreement rule trivially, single fit). RNG seeded seed+999983.
7. shuffled_native: native learner on training with y permuted
   (RNG seed+555001); scored against true held-out.
8. empty_native: native learner on zero examples.
9. llm_assisted: NOT RUN (no spending; not simulated). External model
   contribution: none.

## Gate (evaluated and printed before capability results)
Per OOG seed: training/held-out overlap 0; exact-key hits on held-out
extrapolation 0; certificate passes (0 G0 programs match truth on W);
supplied_exhaustive abstains; shuffled_native abstains OR its held-out
accuracy <= 0.25; empty_native held-out accuracy <= 0.25.
In-grammar seeds: supplied_exhaustive exact (status exact, held-out
40/40) on all 4. Gate fails if any item fails; failures preserved,
capability numbers still reported but label NOT VERIFIED as scoped.

## Metrics (per arm, per seed, exact numbers)
Discovery: exact structural recovery (learner term multiset equals
truth term multiset up to term rendering commutativity as generated) —
reported separately from grid functional equivalence (learner == truth
on all 961 equivalence-grid points; full Z^2 equivalence claimed only
under structural recovery, otherwise scope is the tested grid).
Transfer: held-out exact accuracy overall, extrapolation subset,
composition subset. False acceptance: accepted (not abstained) but not
grid-equivalent. False abstention: abstained on an OOG seed (exact
representation exists in synthesis space by construction); also reported
descriptively on in-grammar seeds. Total cost: evaluations, wall ms,
memory delta per arm per seed, including setup/screening/verification.
Retention: discovered programs serialized in results.json; a separate
verify process reloads them, regenerates data from seeds, and re-scores
held-out + grid equivalence; must match run output exactly.

## Acceptance (scoped discovery claim)
All of: gate passes; native_discovery structural recovery or grid
equivalence on >= 6/8 OOG seeds; false acceptance 0/8; false abstention
<= 2/8; supplied/retrieval/memorization/random mean held-out accuracy
each <= 0.25 on OOG seeds. If met, label at most PARTIALLY VERIFIED
scoped to: discovery of these four structural families outside G0 by
generic term invention + sparse beam synthesis from 36 examples, under
the stated budget caps, primitives designer-supplied. No general
discovery / general native learning claim. If not met: NOT VERIFIED as
scoped (or FAILED for the specific failed clause), negatives preserved,
smallest design change that could in principle succeed stated.

## Provenance
Per run: prereg sha256, code file sha256s, node version, timestamps,
seed, family/parameters (evaluator record), certificate numbers, arm
results with costs, gate items. Results JSON + evidence markdown
committed after prereg commit (prereg alone first if push allows; if
push blocked after one attempt per commit, frozen local hash/timestamp
disclosed and GitHub-verifiability NOT claimed).

## Amendment 1 (2026-12-19, before implementation and before any data)
A sizing count of the term library as specified above (expressions
size <= 5, signature dedupe on the stated probe grid; no experiment
data generated or seen) gives 429 library terms. Beam expansion
cumulative evaluations through depth 5 are therefore approximately
16M, exceeding the 12M cap above and aborting search before the depth
at which exact fits for 5-term truths can appear. The per-arm
per-seed evaluation cap is raised to 20,000,000 for ALL arms equally.
Nothing else changes: families, seeds, arms, gate, metrics, acceptance
unchanged. Original prereg sha256
ca6787dba73b4730b4bf316ab102fdffe7871df30b8e7b60e1df2774a2e3cfc5.
