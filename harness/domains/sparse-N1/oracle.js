'use strict';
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
