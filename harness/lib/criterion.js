/**
 * The criterion, read from artifacts/d1/CRITERION.json and never from memory.
 *
 * The file is committed before any solver exists, and a run records its hash. The one number in it that
 * must not move after a result is seen is win_budget_L1: it is 0.75 times a measured 160, so it is not a
 * round number by accident. Reading the file here means a change to it changes every measurement that
 * follows, which is the point: the hash in a run record catches it.
 */
'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');
const { sha256 } = require('./domains.js');

const CRITERION_PATH = path.join(__dirname, '..', '..', 'artifacts', 'd1', 'CRITERION.json');

const REQUIRED = [
  'precision_min', 'recall_min', 'regime_shift_range', 'structure_claim_on_non_law',
  'baseline_precision_floor_random', 'baseline_precision_floor_memory',
  'gate_alive_min_at_25pct', 'gate_alive_min_at_50pct', 'human_baseline_precision_min',
  'baseline_min_budget_L1', 'win_budget_L1', 'win_budget_factor', 'win_margin_precision',
  'win_margin_recall', 'l2_budget_factor', 'l2_min_budget_floor', 'asymmetry_note_required',
];

function loadCriterion() {
  const bytes = readFileSync(CRITERION_PATH);
  const criterion = JSON.parse(bytes.toString('utf8'));
  const missing = REQUIRED.filter((field) => !(field in criterion));
  if (missing.length) throw new Error(`CRITERION.json is missing ${missing.join(', ')}`);
  if (criterion.win_budget_L1 !== 120) {
    throw new Error(`win_budget_L1 is ${criterion.win_budget_L1}; the spec fixes it at 120 and it must not move after a result is seen`);
  }
  return { criterion, sha256: sha256(bytes), path: CRITERION_PATH };
}

module.exports = loadCriterion();
