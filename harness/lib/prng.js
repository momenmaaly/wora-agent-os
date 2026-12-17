/**
 * A seeded stream, so a held-out set is a function of its seed and nothing else.
 *
 * The first version of this file was mulberry32, and it was wrong in a way the gate caught: mulberry32 advances
 * its state by a fixed additive constant, so two seeds produce the same sequence of states offset by a number of
 * steps. Two "independent" seeds were therefore the same stream shifted, the random-probe draws overlapped the
 * development held-out draws, and sparse-N1's G1 read precision 1.000 - a random policy apparently solving a
 * non-law domain. Nothing about the domain was wrong; the generator was.
 *
 * This one hashes a counter, so two seeds share no state and no offset. Different labels give different streams
 * from the same seed, which is how the probe draws and the held-out draws are kept apart even when they are
 * generated for the same domain.
 */
'use strict';

const { createHash } = require('node:crypto');

function createStream(seed, label = '') {
  let counter = 0;
  return function next() {
    const digest = createHash('sha256').update(`${seed}:${label}:${counter}`).digest();
    counter += 1;
    return digest.readUInt32BE(0) / 4294967296;
  };
}

/** A uniform integer in [lo, hi], inclusive. */
function randInt(next, lo, hi) {
  return lo + Math.floor(next() * (hi - lo + 1));
}

module.exports = { createStream, randInt };
