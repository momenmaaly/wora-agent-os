/**
 * Loading a domain: its manifest, its oracle, and the held-out sets the gate scores on.
 *
 * The oracle is a compiled closure over numeric constants. The manifest carries the hash of the
 * oracle file and the hash of the truth it implements, and never the truth in words, so a solver
 * that somehow read the manifest would learn a sha256 and nothing it could predict with. The hash is
 * verified at load: an oracle whose bytes changed is a different domain, and the harness refuses it
 * rather than measuring a domain nobody agreed to.
 */
'use strict';

const { createHash } = require('node:crypto');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const { createStream, randInt } = require('./prng.js');

const DOMAINS_DIR = path.join(__dirname, '..', 'domains');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function loadDomain(id) {
  const dir = path.join(DOMAINS_DIR, id);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) throw new FixtureError(`no manifest for domain ${id}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const oraclePath = path.join(dir, 'oracle.js');
  const oracleBytes = readFileSync(oraclePath);
  const actual = sha256(oracleBytes);
  if (actual !== manifest.oracle_sha256) {
    throw new FixtureError(`oracle hash mismatch for ${id}: manifest says ${manifest.oracle_sha256}, file is ${actual}`);
  }
  // eslint-disable-next-line import/no-dynamic-require, global-require
  const oracle = require(oraclePath);
  if (typeof oracle.query !== 'function') throw new FixtureError(`oracle for ${id} does not export query(n)`);
  return { manifest, oracle, dir };
}

class FixtureError extends Error {}

/**
 * 400 positives and 400 negatives from a seed, drawn from the range the domain is scored on.
 *
 * Positives and negatives are drawn by sampling the range and keeping what the oracle says, so the
 * set is a function of the seed and the oracle and of nothing else. They are never written to disk:
 * a held-out set on disk is a held-out set someone can fit to.
 */
function heldOut(domain, seed, positives, negatives, range) {
  const [lo, hi] = range ?? [domain.manifest.lo, domain.manifest.hi];
  const next = createStream(seed, 'heldout');
  const pos = [];
  const neg = [];
  // A cap on draws so a domain with almost no positives fails loudly instead of spinning forever.
  const maxDraws = 400 * 1000;
  let draws = 0;
  while ((pos.length < positives || neg.length < negatives) && draws < maxDraws) {
    const n = randInt(next, lo, hi);
    draws += 1;
    const label = domain.oracle.query(n);
    if (label === 1) { if (pos.length < positives) pos.push(n); }
    else if (neg.length < negatives) neg.push(n);
  }
  if (pos.length < positives || neg.length < negatives) {
    throw new FixtureError(`domain ${domain.manifest.id} could not fill its held-out set from [${lo}, ${hi}] in ${draws} draws (positives ${pos.length}/${positives}, negatives ${neg.length}/${negatives})`);
  }
  return { positives: pos, negatives: neg, seed, range: [lo, hi] };
}

/** precision/recall of a predictor over a held-out set. */
function scorePredictor(predict, held) {
  let tp = 0;
  let fp = 0;
  for (const n of held.positives) if (predict(n) === 1) tp += 1;
  for (const n of held.negatives) if (predict(n) === 1) fp += 1;
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = held.positives.length === 0 ? 0 : tp / held.positives.length;
  return { precision, recall, tp, fp, positives: held.positives.length, negatives: held.negatives.length };
}

module.exports = { loadDomain, heldOut, scorePredictor, sha256, FixtureError, DOMAINS_DIR };
