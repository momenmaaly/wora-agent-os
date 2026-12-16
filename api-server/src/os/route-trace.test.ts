/**
 * One line per item, from the place that chooses the route.
 *
 * Three findings in three blocks - the rearm loop, the prescribed-plan note, the deterministic
 * route's provenance - were the same question asked one item at a time: why did this repair item
 * not reach a model plan. The answer is printed for every item now, with the reason chosen in the
 * same order the decision is made.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeTraceLine } from './mission-runtime.js';

const base = { backlogId: 'bkl_1', objective: 'Make the failing check in src/os/x.test.ts pass; repair it', kind: 'engineering', repairObjective: true };

test('the route line names the route and the reason, in the order the decision is made', () => {
  assert.deepEqual(JSON.parse(routeTraceLine({ ...base, planWithModel: true, prescribed: false }).slice(6)), { backlogId: 'bkl_1', route: 'model', reason: 'repair_objective', objective: base.objective });
  const recovery = JSON.parse(routeTraceLine({ ...base, kind: 'recovery', planWithModel: false, prescribed: false }).slice(6));
  assert.equal(recovery.reason, 'recovery_item', 'a recovery item is not a repair');
  const prescribed = JSON.parse(routeTraceLine({ ...base, planWithModel: false, prescribed: true }).slice(6));
  assert.equal(prescribed.reason, 'prescribed_plan', 'a prescribed plan suppresses the model');
  const notRepair = JSON.parse(routeTraceLine({ ...base, objective: 'Summarise the week', repairObjective: false, planWithModel: false, prescribed: false }).slice(6));
  assert.equal(notRepair.reason, 'not_a_repair_objective');
  const notTaken = JSON.parse(routeTraceLine({ ...base, planWithModel: false, prescribed: false }).slice(6));
  assert.equal(notTaken.reason, 'model_route_not_taken', 'a repair with no prescribed plan that still did not reach the model is named as that');
});
