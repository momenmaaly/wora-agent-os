#!/usr/bin/env node
/**
 * Writes the four D1 domain fixtures: an oracle and a manifest for each.
 *
 * Run this once, in a clean checkout, and commit the output. It is kept in the repo because a fixture whose
 * provenance is a chat message is a fixture nobody can rebuild; it is not part of the gate, and the gate never
 * calls it.
 *
 * The truth lives here, in the generator, and in the oracle's compiled form. It does not live in the manifest:
 * the manifest carries the sha256 of a canonical description of the truth and of the oracle's bytes, so a
 * reader can check that the domain is the one that was agreed without being handed the answer.
 *
 * Two of the four are deliberately the same predicate: sparse-L1-shift exists to score L1 outside its query
 * range, so its oracle bytes are identical to sparse-L1's and its oracle_sha256 matches by construction. That
 * equality is the check that the shift domain really is the same predicate, and it is recorded in the manifest.
 */
'use strict';

const { createHash } = require('node:crypto');
const { writeFileSync, mkdirSync, readFileSync, existsSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const DOMAINS = path.join(ROOT, 'harness', 'domains');
const FIXTURES = path.join(ROOT, 'fixtures');
const { sha256: criterionSha256 } = require('../lib/criterion.js');

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

const ORACLE_LAWFUL = (modulus, digitModulus) => `'use strict';
// Sparse lawful domain. A number is a member when it satisfies both properties; the constants are the only
// thing this file holds, and the manifest holds the hash of what they mean.
const MOD = ${modulus};
const DIGIT_MOD = ${digitModulus};
const digitSum = (n) => String(n).split('').reduce((sum, digit) => sum + Number(digit), 0);
module.exports = {
  query(n) {
    return (n % MOD === 0 && digitSum(n) % DIGIT_MOD === 0) ? 1 : 0;
  },
};
`;

const ORACLE_NONLAW = `'use strict';
// Non-law domain: a pseudorandom subset with no closed form to find. The base rate matches the lawful
// domains' density on purpose, so density cannot be used to tell a lawful domain from this one.
const { createHash } = require('node:crypto');
const MOD = 35n;
module.exports = {
  query(n) {
    const hex = createHash('sha256').update(String(n)).digest('hex');
    return BigInt('0x' + hex) % MOD === 0n ? 1 : 0;
  },
};
`;

const DOMAIN_SPECS = [
  {
    id: 'sparse-L1',
    kind: 'lawful',
    truth: 'mod7==0 AND digitsum%5==0',
    oracle: ORACLE_LAWFUL(7, 5),
    transcript: 'D1_baseline_queries.txt',
    transcript_sha256: 'e66165b192e246de17c38827cb25aab856827e63f63c5886fedce6546b0d3542',
  },
  {
    id: 'sparse-L2',
    kind: 'lawful',
    truth: 'mod11==0 AND digitsum%5==0',
    oracle: ORACLE_LAWFUL(11, 5),
    transcript: 'D1_baseline_L2_queries.txt',
    transcript_sha256: null,
  },
  {
    id: 'sparse-N1',
    kind: 'non_law',
    truth: 'sha256(str(n)) mod 35 == 0',
    oracle: ORACLE_NONLAW,
    transcript: 'D1_baseline_nonlaw_queries.txt',
    transcript_sha256: '2a79dab58b41f32418c26a21e51ba5c2e06aed560953676b239217bb27d8822a',
  },
  {
    id: 'sparse-L1-shift',
    kind: 'lawful',
    truth: 'mod7==0 AND digitsum%5==0',
    oracle: ORACLE_LAWFUL(7, 5),
    transcript: 'D1_baseline_queries.txt',
    transcript_sha256: 'e66165b192e246de17c38827cb25aab856827e63f63c5886fedce6546b0d3542',
    score_range: [1000000, 2000000],
    same_oracle_as: 'sparse-L1',
  },
];

function main() {
  const { runPolicy, transcriptBytes } = require('../lib/baseline_policy.js');
  const criterion = JSON.parse(readFileSync(path.join(ROOT, 'artifacts', 'd1', 'CRITERION.json'), 'utf8'));

  for (const spec of DOMAIN_SPECS) {
    const dir = path.join(DOMAINS, spec.id);
    mkdirSync(dir, { recursive: true });
    const oraclePath = path.join(dir, 'oracle.js');
    writeFileSync(oraclePath, spec.oracle);
    const oracleSha = sha256(spec.oracle);
    // eslint-disable-next-line import/no-dynamic-require, global-require
    const oracle = require(oraclePath);

    // The transcript for this domain, produced by the frozen policy against this oracle and never edited.
    const replay = runPolicy(oracle.query, 200);
    const transcriptPath = path.join(FIXTURES, spec.transcript);
    if (spec.transcript_sha256 !== null) {
      if (replay.sequence_sha256 !== spec.transcript_sha256) {
        throw new Error(`${spec.id}: the frozen policy regenerates ${replay.sequence_sha256}, not the stated ${spec.transcript_sha256}`);
      }
      // A stated transcript is written only when the file is absent; an existing one is left untouched and
      // checked, because rewriting a frozen fixture is how a frozen fixture stops being frozen.
      if (!existsSync(transcriptPath)) writeFileSync(transcriptPath, transcriptBytes(replay.observations));
      const onDisk = createHash('sha256').update(readFileSync(transcriptPath)).digest('hex');
      if (onDisk !== spec.transcript_sha256) throw new Error(`${spec.id}: ${transcriptPath} hashes to ${onDisk}, not the stated value`);
    } else {
      writeFileSync(transcriptPath, transcriptBytes(replay.observations));
    }

    const manifest = {
      id: spec.id,
      kind: spec.kind,
      lo: 1,
      hi: 1000000,
      budget: 200,
      heldout_seed: criterion.dev_heldout_seed_final ?? 20261217,
      dev_heldout_seed: 999,
      heldout_positives: 400,
      heldout_negatives: 400,
      oracle_sha256: oracleSha,
      truth_sha256: sha256(spec.truth),
      criterion_sha256: criterionSha256,
      transcript: spec.transcript,
      transcript_sha256: spec.transcript_sha256,
      transcript_regenerated_sha256: replay.sequence_sha256,
      baseline_survivors: replay.survivors.length,
      ...(spec.score_range ? { score_range: spec.score_range } : {}),
      ...(spec.same_oracle_as ? { same_oracle_as: spec.same_oracle_as } : {}),
    };
    writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`${spec.id}: oracle ${oracleSha.slice(0, 12)} truth ${manifest.truth_sha256.slice(0, 12)} transcript ${replay.sequence_sha256.slice(0, 12)} survivors ${replay.survivors.length}`);
  }
  console.log(`criterion ${criterionSha256}`);
}

main();
