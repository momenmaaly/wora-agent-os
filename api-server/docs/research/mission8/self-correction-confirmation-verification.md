# Capability D sealed run and saved-artifact verification

## Frozen inputs and provenance

- Protocol: `self-correction-protocol.json`, SHA-256 `c391f4c464946913517aac64593b34ceac355c6a54f5bc2a8142a439d8890150`.
- Freeze manifest: `self-correction-freeze.json`.
- Implementation freeze commit: `d836f91027951174deba28595e8d101827e5e7df` (GitHub committer time `2026-12-04T12:12:07Z`; hosted GitHub timestamp, not a cryptographic trusted timestamp authority).
- Receipt v2: `self-correction-freeze-receipt.json`; supersedes the first receipt commit because its source-digest map was stale. The mismatch was detected in preflight, corrected before the sealed runner ran, and no confirmation output existed at the time.
- Sealed seed: `4130789361`, derived from the frozen commit and protocol as preregistered.
- Created: `2026-12-04T12:12:58.889Z`.
- Data fingerprint: `3f444034b6d88228ff5bba5a485cf9c60c8eaf111fa21dfc589c3070bc2b7aa4`.
- Raw saved result: `self-correction-confirmation.json`, SHA-256 `fa659e3e8db500861bb6b7b440be5a2863998e48e9db6b42a7be739b17bddf29`.

## Frozen runner outcome (single run; preserve as-is)

Command: `npm run run:mission8-self-correction`.

```text
[PASS] contradiction-detection: 24/24 corrections contradicted the active linear model
[PASS] evidence-correction-without-confirmation: 24/24 corrected to the generating competitor without a confirmation prompt
[PASS] single-case-update-stability: 24/24 final updates preserve the initial corrected hypothesis after one selected observation
[PASS] target-prediction-improvement: target MAE 0.000784 vs active-model persistence 0.800160; relative gain 99.90%
[FAIL] discriminating-experiment: 0/24 selected a novel probe; 0/24 selected the maximum posterior disagreement; 0/24 exceeded mean random-probe disagreement
[PASS] stable-no-false-revision: 0/12 stable cases triggered a false revision
[PASS] unsupported-model-abstention: 12/12 evidence sets outside the hypothesis class abstained
[PASS] unsupported-assumption-abstention: 12/12 unsupported-assumption cases abstained
[PASS] duplicate-exposure-control: 12/12 posteriors unchanged and 12/12 duplicate events ignored
SELF-CORRECTION NOT ACCEPTED · case-local updates only; data 3f444034b6d88228ff5bba5a485cf9c60c8eaf111fa21dfc589c3070bc2b7aa4
```

Detailed metrics: positive contradictions `24/24`; correct initial updates `24/24`; final update invariance `24/24`; candidate target MAE `0.00078448582703509` vs persistence MAE `0.8001599996763494` (99.9019589% relative reduction); probe selected `0/24`; experiment argmax matches `0/24`; positive probes beating mean random-probe disagreement `0/24`; stable false revisions `0/12`; unsupported-model abstentions `12/12`; unsupported-assumption abstentions `12/12`; duplicate posterior invariance `12/12`; duplicate events ignored `12/12`.

The failed experiment criterion is preserved. The saved cases show that the counterexample makes the finite posterior extremely concentrated (for example, one positive case assigns effectively all mass to the selected signed wave model); the frozen selector suppresses a probe when posterior entropy falls below its minimum. This explains the failure but is not grounds to change the threshold, rerun, or reclassify the result.

## Independent verification record and verifier defect

The first invocation of the frozen verifier, `npm run verify:mission8-self-correction`, stopped at `positive-1: experiment baseline comparison mismatch`. This was a verifier-only property-path bug: the frozen runner saves `selectedIsArgmax` on `candidate`, while the frozen verifier mistakenly looked for it on `candidate.first`. The candidate output, frozen source, data, thresholds, and result were not edited.

A separate post-run saved-artifact verifier, `src/scripts/verify-m8-self-correction-saved-audit.ts`, was copied from the frozen independent verifier and changed only to read the correctly nested `candidate.selectedIsArgmax` field. Command: `npx tsx src/scripts/verify-m8-self-correction-saved-audit.ts`. SHA-256: `9c2a37b7fe0e3c6604cf27add1a94981a910c9a695e4ac378ee797d1817e1255`. It independently regenerated the sealed input from the frozen seed, checked raw evidence and the data fingerprint, recomputed posterior and probe scores without calling `assessAndCorrect`, recomputed held-out errors and controls, and checked the frozen acceptance decision. Its saved-artifact audit passed and confirmed `accepted=false`:

```text
INDEPENDENT VERIFICATION PASSED · corrections 24/24 · target MAE gain 99.90% · controls stable/unsupported/assumption/duplicate 0/12/12/12 · accepted=false
```

This post-run verifier correction does not convert the study to a pass. It is explicitly supplemental to, and does not overwrite, the failed first verifier transcript. The original frozen verifier remains unchanged. No candidate change, threshold change, rerun, or result rewrite was made after the outcome.

## Scope conclusion

**Capability D is NOT ACCEPTED under its frozen criteria**, because no positive case selected a discriminating experiment. Strong case-local correction, prediction improvement, stable controls, unsupported-model and assumption abstentions, and duplicate protection all passed in the declared synthetic finite-hypothesis setting. This does not establish open-ended self-correction, real-world calibration, causal identification, durable continual learning, or general intelligence. Keep the sole runner result and the verifier defect/correction record intact; do not rerun or tune against these sealed outcomes.
