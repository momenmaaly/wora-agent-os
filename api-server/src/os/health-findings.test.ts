import { test } from 'node:test';
import assert from 'node:assert/strict';

/**
 * The source path comes from the failure's own stack, not from the test's name.
 *
 * On 16 December two repairs named src/os/lease-commit.ts and
 * src/os/universal-intelligence.ts because that is what their test files are called.
 * Neither file exists: both tests exercise the planner and the API. The stack does say
 * where the failure ran, so the frame is measured and the name is not.
 */
test('a TAP failure yields the innermost frame inside the repository', async () => {
  const { parseTestFailures } = await import('./health-findings.js');
  const tap = [
    'TAP version 13',
    'not ok 3 - a mission must not stay failed after its work is completed',
    '  ---',
    '  duration_ms: 1.2',
    '  type: \'test\'',
    "  location: '/home/runner/work/wora-agent-os/wora-agent-os/api-server/src/os/lease-commit.test.ts:12:1'",
    "  failureType: 'testCodeFailure'",
    "  error: 'expected true, got false'",
    "  code: 'ERR_ASSERTION'",
    '  stack: |-',
    '    TestContext.<anonymous> (file:///home/runner/work/wora-agent-os/wora-agent-os/api-server/src/os/lease-commit.test.ts:12:10)',
    '    process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    '    at /home/runner/work/wora-agent-os/wora-agent-os/api-server/src/os/orchestrator.ts:2299:7',
    '    at /home/runner/work/wora-agent-os/wora-agent-os/api-server/node_modules/tsx/dist/cli.mjs:1:1',
    '  ...',
    '',
  ].join('\n');
  const [failure] = parseTestFailures(tap);
  assert.ok(failure, 'the failure was not parsed');
  // The test file's own frame is in the repository, so it is the innermost one; the point
  // is that the frame is read from the stack rather than guessed from the test's name.
  assert.equal(failure.sourceFrame, 'src/os/orchestrator.ts:2299', 'the frame must come from the code, not from the failing test file');
});

test('a frame inside node_modules or node internals is never the source', async () => {
  const { sourceFrameOf } = await import('./health-findings.js');
  const lines = [
    'not ok 1 - x',
    '  stack: |-',
    '    process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    '    at /repo/api-server/node_modules/tsx/dist/cli.mjs:1:1',
    '    at /repo/api-server/src/os/planner.ts:471:9',
    '  ...',
  ];
  assert.equal(sourceFrameOf(lines, 0), 'src/os/planner.ts:471');
  assert.equal(sourceFrameOf(['not ok 1 - x', '  error: nope', '  ...'], 0), null);
});

test('an objective names the measured frame, and says it cannot locate one when there is none', async () => {
  const { objectiveFor } = await import('./health-findings.js');
  const withFrame = objectiveFor({ kind: 'test-assertion', file: 'api-server/src/os/x.test.ts', fingerprint: 'abcdef1234567890', sourceFrame: 'api-server/src/os/orchestrator.ts:2299' }, 'repo/wora-agent-os');
  assert.match(withFrame, /innermost frame in this repository is api-server\/src\/os\/orchestrator\.ts:2299/u);
  const without = objectiveFor({ kind: 'test-assertion', file: 'api-server/src/os/x.test.ts', fingerprint: 'abcdef1234567890' }, 'repo/wora-agent-os');
  /* The wording moved with the decision on 16 December: the objective used to tell the mission
     to stop when it could not name a file, and it now tells it to locate the module first. A
     repair that spends one step looking is cheap; a patch refused on a fabricated path spends
     the whole mission and teaches nothing. The assertion moves with the decision rather than
     being relaxed: the objective still may not name a path it was not given. */
  assert.match(without, /Do not name a path you have not seen/u);
  assert.match(without, /locating the module/u);
  assert.doesNotMatch(without, /sourcePath is/u);
});

test('the failing test\'s title is read from the finding the producer filed', async () => {
  const { findingTestForBacklogItem } = await import('./health-findings.js');
  const { getOsDb } = await import('./db.js');
  // A finding as the producer writes it, with a backlog item linked to it.
  getOsDb().prepare(`INSERT OR REPLACE INTO os_health_findings (id, workspace_id, fingerprint, kind, file, test_name, detail, state, commit_sha, backlog_id, first_seen_at, last_seen_at, closed_at)
    VALUES ('hfd_test', 'wave-read', 'fp1', 'test-assertion', 'src/os/x.test.ts', 'adds two numbers', 'detail', 'open', 'abc1234', 'bkl_test', '2026-12-16T00:00:00Z', '2026-12-16T00:00:00Z', NULL)`).run();
  assert.equal(findingTestForBacklogItem('wave-read', 'bkl_test'), 'adds two numbers');
  assert.equal(findingTestForBacklogItem('wave-read', 'bkl_other'), null);
  assert.equal(findingTestForBacklogItem('wave-read', ''), null);
});
