/**
 * Owner-facing Alpha demonstration: browser research, real implementation,
 * tests, and independent verification through the production orchestrator.
 */
import { readFileSync } from 'node:fs';
import { createMission, executeMission, getMissionDetail, type PlanTask } from '../os/orchestrator.js';
import { getRuntimeArtifact } from '../runtime/cloud.js';
import { listVerifications } from '../os/verification.js';

const SOURCE_URL = 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After';

const IMPLEMENTATION = `/**
 * Parse the HTTP Retry-After response header into milliseconds.
 * Supports both RFC 9110 forms: delay-seconds and HTTP-date.
 */
export function parseRetryAfter(value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  if (/^\\d+$/u.test(raw)) {
    const seconds = Number(raw);
    return Number.isSafeInteger(seconds) ? seconds * 1000 : null;
  }
  if (!/[A-Za-z]/u.test(raw)) return null;
  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, timestamp - now);
}
`;

const TESTS = `import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRetryAfter } from './retry-after.mjs';

test('parses delay-seconds', () => {
  assert.equal(parseRetryAfter('120'), 120000);
});

test('parses an HTTP-date relative to now', () => {
  const now = Date.parse('Wed, 21 Oct 2015 07:28:00 GMT');
  assert.equal(parseRetryAfter('Wed, 21 Oct 2015 07:28:02 GMT', now), 2000);
});

test('clamps an HTTP-date in the past to zero', () => {
  const now = Date.parse('Wed, 21 Oct 2015 07:28:00 GMT');
  assert.equal(parseRetryAfter('Wed, 21 Oct 2015 07:27:00 GMT', now), 0);
});

test('rejects invalid, negative and empty values', () => {
  assert.equal(parseRetryAfter('not-a-date'), null);
  assert.equal(parseRetryAfter('-5'), null);
  assert.equal(parseRetryAfter(''), null);
  assert.equal(parseRetryAfter(null), null);
});
`;

const SOURCES = `# Sourced findings: HTTP Retry-After

- Source: ${SOURCE_URL}
- Retrieved by: WORA browser research task (live Chromium, real network)
- Page title: Retry-After header - HTTP | MDN

## Findings used by the implementation

1. The header tells a user agent how long to wait before making a follow-up request.
2. MDN documents two directive forms: an HTTP-date after which to retry, and a
   non-negative decimal integer of delay-seconds after the response is received.
3. MDN lists three main uses: 503 Service Unavailable, 429 Too Many Requests,
   and redirect responses such as 301 Moved Permanently.
4. Client and server support is still inconsistent; crawlers such as Googlebot
   honor the header, so sending it with 503 keeps indexing on schedule.

## Implementation scope

The generated module covers both documented forms. It returns milliseconds for a
single, testable value and returns null for malformed input. It does not retry
requests itself; scheduling policy remains with the caller.
`;

function plan(): PlanTask[] {
  return [
    {
      title: 'Research Retry-After in a real browser',
      objective: `Open ${SOURCE_URL} in Chromium, inspect the live DOM, capture a screenshot and save the Markdown source notes.`,
      specialization: 'browser_automation',
      tool: 'browser.research',
      toolInput: { url: SOURCE_URL, filename: 'retry-after-source.md' },
      dependsOn: [],
      acceptance: ['A real Chromium session loads the MDN page successfully', 'The live page title and Markdown content are captured', 'Markdown and screenshot artifacts are persisted'],
      detail: 'Uses the production isolated browser runtime and its validating outbound proxy.',
    },
    {
      title: 'Write the Retry-After parser',
      objective: 'Implement a dependency-free parser for delay-seconds and HTTP-date Retry-After values.',
      specialization: 'software_engineer',
      tool: 'cloud.write_file',
      toolInput: { path: 'apps/retry-after/retry-after.mjs', content: IMPLEMENTATION },
      dependsOn: [],
      acceptance: ['A real implementation file is written in the isolated cloud workspace', 'The parser handles both documented forms'],
      detail: 'Static implementation derived from the researched MDN contract.',
    },
    {
      title: 'Write the Node test suite',
      objective: 'Cover delay-seconds, future HTTP-date, past HTTP-date and malformed input.',
      specialization: 'software_engineer',
      tool: 'cloud.write_file',
      toolInput: { path: 'apps/retry-after/retry-after.test.mjs', content: TESTS },
      inputBindings: [{ key: 'sessionId', taskIndex: 1, path: ['sessionId'] }],
      dependsOn: [1],
      acceptance: ['Tests use node:test and node:assert', 'Every documented branch has an assertion'],
      detail: 'Tests run against the actual implementation file in the same isolated workspace.',
    },
    {
      title: 'Save sourced findings',
      objective: 'Record the source URL and the findings used by the implementation.',
      specialization: 'research',
      tool: 'cloud.write_file',
      toolInput: { path: 'apps/retry-after/SOURCES.md', content: SOURCES },
      inputBindings: [{ key: 'sessionId', taskIndex: 1, path: ['sessionId'] }],
      dependsOn: [1],
      acceptance: ['The artifact names the authoritative source URL', 'Findings match the live browser capture'],
      detail: 'A human-readable evidence file accompanies the raw live Markdown capture.',
    },
    {
      title: 'Run the test suite in the cloud computer',
      objective: 'Execute node --test against the generated parser and capture the output.',
      specialization: 'qa_engineer',
      tool: 'cloud.exec',
      toolInput: {
        command: 'node --test retry-after.test.mjs > test-output.txt 2>&1; status=$?; cat test-output.txt; exit $status',
        cwd: 'apps/retry-after',
        artifactPaths: ['apps/retry-after/test-output.txt'],
      },
      inputBindings: [{ key: 'sessionId', taskIndex: 1, path: ['sessionId'] }],
      dependsOn: [1, 2, 3],
      acceptance: ['node --test exits with code 0', 'The test output file is captured as an artifact', 'Independent verification records the exit code'],
      detail: 'Runs in the same isolated cloud workspace, not the host.',
    },
    {
      title: 'Close the research browser session',
      objective: 'Stop the Chromium process after evidence capture.',
      specialization: 'browser_automation',
      tool: 'browser.close',
      toolInput: {},
      inputBindings: [{ key: 'sessionId', taskIndex: 0, path: ['sessionId'] }],
      dependsOn: [0],
      acceptance: ['The browser session is explicitly stopped', 'Artifacts remain available after shutdown'],
      detail: 'Cleanup is explicit and auditable.',
    },
  ];
}

interface EvidenceRecord { output?: Record<string, unknown> }

function taskOutput(detail: NonNullable<ReturnType<typeof getMissionDetail>>, tool: string): Record<string, unknown> {
  const task = detail.tasks.find((entry) => entry.tool === tool);
  if (!task) throw new Error(`Mission has no ${tool} task`);
  if (task.status !== 'completed') throw new Error(`${tool} task is ${task.status}`);
  const outputs = task.runs.flatMap((run) => (Array.isArray(run.evidence) ? run.evidence : [])
    .map((entry) => entry as EvidenceRecord)
    .map((entry) => entry.output)
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'));
  const output = outputs.at(-1);
  if (!output) throw new Error(`${tool} has no output evidence`);
  return output;
}

export async function runAlphaDemo(workspaceId: string, actor = 'owner'): Promise<Record<string, unknown>> {
  const missionId = createMission({
    workspaceId,
    actor,
    objective: 'Research MDN Retry-After in a real browser, save sourced findings, implement the parser, and run Node tests',
    plan: plan(),
    planProvenance: {
      source: 'deterministic', provider: null, model: null, latencyMs: 0, fallbackReason: 'owner_alpha_demo',
      validationErrors: [], promptHash: null, modelPlanAccepted: false,
    },
  });
  await executeMission(missionId, actor);
  const detail = getMissionDetail(workspaceId, missionId, actor);
  if (!detail) throw new Error(`Mission ${missionId} was not found`);
  if (detail.status !== 'completed') throw new Error(`Mission ${missionId} is ${detail.status}, not completed`);

  const research = taskOutput(detail, 'browser.research');
  const implementation = taskOutput(detail, 'cloud.write_file');
  const tests = taskOutput(detail, 'cloud.exec');
  const documentId = String(research['documentArtifactId'] ?? '');
  const screenshotId = String(research['screenshotArtifactId'] ?? '');
  if (!documentId || !screenshotId) throw new Error('Browser research did not return both artifacts');
  if (!String(research['markdown'] ?? '').includes('Retry-After')) throw new Error('Browser capture does not contain Retry-After content');
  if (Number(implementation['bytes'] ?? 0) <= 0) throw new Error('Implementation file is empty');
  if (Number(tests['exitCode']) !== 0) throw new Error(`Tests failed: ${JSON.stringify(tests['stdout'])}`);

  const documentArtifact = getRuntimeArtifact(workspaceId, documentId, actor, true);
  if (!documentArtifact) throw new Error('Research document artifact is missing');
  const documentText = readFileSync(documentArtifact.absolutePath, 'utf8');
  if (!documentText.includes('Source:') || !documentText.includes(SOURCE_URL)) throw new Error('Research artifact lacks source provenance');

  const verifications = listVerifications(workspaceId, { missionId, limit: 50 });
  const passed = verifications.filter((verification) => verification.result === 'passed');
  if (!passed.length) throw new Error('No independent verification passed');

  return {
    ok: true, workspaceId, missionId, status: detail.status,
    tasks: detail.tasks.map((task) => ({ id: task.id, title: task.title, tool: task.tool, status: task.status })),
    research: { title: research['title'], url: research['url'], documentArtifactId: documentId, screenshotArtifactId: screenshotId, markdownBytes: Buffer.byteLength(documentText) },
    implementation: { bytes: implementation['bytes'], artifactId: implementation['artifactId'] ?? null },
    tests: { exitCode: tests['exitCode'], stdout: String(tests['stdout'] ?? '').slice(0, 4000), artifactIds: tests['artifactIds'] ?? [] },
    verifications: passed.map((verification) => ({ id: verification.id, taskId: verification.taskId, result: verification.result, checks: verification.checks.map((check) => `${check.id}:${check.status}`) })),
  };
}

if (process.argv[1] && process.argv[1].endsWith('alpha-demo.mjs')) {
  const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? 'wora-owner';
  runAlphaDemo(workspaceId).then((result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)).catch((error: unknown) => {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    process.exit(1);
  });
}
