// Clean truth oracle for active-discrimination probes
// (docs/ACTIVE_DISCRIMINATION_PREREG.md, frozen before this code;
// prereg sha256 3530d850c5e2606f56e27ec58af85d141a7419a76902d46b
// 7b1f0a7e62524134, 19763 bytes; landed alone as bd59b29).
// Runner-side only: truth family/parameters exist in the sealed
// generators and here; the learner mechanism receives this as an
// opaque callback oracle(x, z) -> clean f(x, z), the same function
// generating held-out answers. Acquisition noise in the noisy
// subset is not oracle noise (prereg limitation). Each query is
// counted by the mechanism as acquisition cost, never held-out.
// Nothing in the runtime imports this file.

function posmod(value, modulus) {
  return ((value % modulus) + modulus) % modulus;
}

export function makeOracle(truth) {
  const p = truth.params;
  switch (truth.family) {
    case 'bilinear': return (x, z) => p[0] * x * z + p[1] * x + p[2] * z + p[3];
    case 'modular': return (x, z) => posmod(p[0] * x + p[1] * z + p[2], p[3]) + p[4];
    case 'gated': return (x, z) => Math.max(p[0] * x, p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'quadratic': return (x, z) => p[0] * x * x + p[1] * z * z + p[2] * x + p[3] * z + p[4];
    case 'cubic_cross': return (x, z) => p[0] * x * x * z + p[1] * x + p[2] * z + p[3];
    case 'abs_diff': return (x, z) => p[0] * Math.abs(x - z) + p[1] * x + p[2] * z + p[3];
    case 'step_select': return (x, z) => (x >= z ? p[0] * x : p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'mod5_linear': return (x, z) => p[0] * posmod(x + 2 * z, 5) + p[1] * x + p[2] * z + p[3];
    default: throw new Error(`unknown family ${truth.family}`);
  }
}
