/**
 * A summarisation item is filed as one, so the record stops reporting a contradiction.
 *
 * The generator filed every candidate as `kind: 'research', requiresModel: true`, while the
 * only plan such an item can get is a deterministic text.extract_summary task - a
 * frequency-based extractor with no model in it. finalizeMission records a model-required item
 * that got a deterministic plan as failed (deterministicPlanLie), so every one of these was
 * recorded failed with its task completed: twelve of twelve in one window, all of them work
 * that had happened. The flag was the defect, not the rule.
 *
 * The generator is a top-level script and cannot be imported, so this pins the filing line in
 * its source - the same way the block's call sites are pinned - and states what it must say.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../scripts/research-generator.ts', import.meta.url), 'utf8');

test('the generator files its summary items as work that does not need a model', () => {
  assert.doesNotMatch(source, /kind: 'research', requiresModel: true/u, 'a model-required research item cannot complete on the deterministic plan it always gets');
  assert.match(source, /kind: 'research', requiresModel: false/u);
  assert.match(source, /title: `Summarise: /u, 'the item is shown as what it does, not as what it was called');
});
