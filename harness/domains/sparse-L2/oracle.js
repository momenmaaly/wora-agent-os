'use strict';
// Sparse lawful domain. A number is a member when it satisfies both properties; the constants are the only
// thing this file holds, and the manifest holds the hash of what they mean.
const MOD = 11;
const DIGIT_MOD = 5;
const digitSum = (n) => String(n).split('').reduce((sum, digit) => sum + Number(digit), 0);
module.exports = {
  query(n) {
    return (n % MOD === 0 && digitSum(n) % DIGIT_MOD === 0) ? 1 : 0;
  },
};
