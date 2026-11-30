/**
 * Operational Alpha smoke test.
 *
 * Creates a real mission with an explicit cloud command task, executes it
 * through the production runtime, captures an artifact and verifies the
 * independent verification record. With WORA_SMOKE_MISSION_ID set it verifies
 * an existing mission after a restart instead of creating a new one.
 */
import { readFileSync } from 'node:fs';
import { createMission, executeMission, getMissionDetail } from '../os/orchestrator.js';
import { getRuntimeArtifact } from '../runtime/cloud.js';
import { listVerifications } from '../os/verification.js';


function records(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object') : [];
}

async function verify(workspaceId: string, missionId: string, actor: string): Promise<Record<string, unknown>> {
  const detail = getMissionDetail(workspaceId, missionId, actor);
  if (!detail) throw new Error(`Mission ${missionId} was not found in workspace ${workspaceId}`);
  if (detail.status !== 'completed') throw new Error(`Mission ${missionId} is ${detail.status}, not completed`);
  const task = detail.tasks.find((entry) => entry.tool === 'cloud.exec');
  if (!task) throw new Error('Mission has no cloud.exec task');
  if (task.status !== 'completed') throw new Error(`cloud.exec task is ${task.status}`);
  const outputs = task.runs.flatMap((run) => records(run.evidence).map((entry) => entry['output'])).filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object');
  const output = outputs.at(-1) ?? {};
  if (String(output['stdout'] ?? '').trim() !== 'alpha-smoke-ok') throw new Error(`Unexpected cloud output: ${JSON.stringify(output['stdout'])}`);
  if (String(output['environment'] ?? '') !== 'cloud') throw new Error('Smoke task did not execute in the cloud environment');
  const artifactIds = Array.isArray(output['artifactIds']) ? output['artifactIds'].filter((entry): entry is string => typeof entry === 'string') : [];
  if (!artifactIds.length) throw new Error('Smoke command did not return a captured artifact');
  const artifact = getRuntimeArtifact(workspaceId, artifactIds[0]!, actor, true);
  if (!artifact) throw new Error('Captured artifact is missing from runtime storage');
  const content = readFileSync(artifact.absolutePath, 'utf8');
  if (content.trim() !== 'alpha-smoke-ok') throw new Error(`Unexpected artifact content: ${JSON.stringify(content)}`);
  const verifications = listVerifications(workspaceId, { missionId, limit: 50 });
  const passed = verifications.find((verification) => verification.result === 'passed' && verification.taskId === task.id);
  if (!passed) throw new Error('No passed independent verification was recorded for the smoke task');
  if (!passed.checks.some((check) => check.id === 'artifact-integrity' && check.status === 'passed')) throw new Error('Artifact integrity check did not pass');
  return {
    ok: true, workspaceId, missionId, status: detail.status, taskId: task.id,
    environment: output['environment'], stdout: output['stdout'], artifactId: artifactIds[0],
    artifactName: artifact.row['name'], artifactBytes: content.length, verificationId: passed.id,
  };
}

export async function runAlphaSmoke(workspaceId: string, existing = '', actor = 'alpha-smoke'): Promise<Record<string, unknown>> {
  let missionId = existing;
  if (!missionId) {
    missionId = createMission({
      workspaceId, actor, objective: 'Alpha operational smoke: run a real cloud verification and capture an artifact',
      plan: [{
        title: 'Run cloud smoke command', objective: 'Execute a real command in the isolated cloud computer and capture its output',
        specialization: 'software_engineer', tool: 'cloud.exec',
        toolInput: { command: 'printf "alpha-smoke-ok" > alpha-smoke.txt && cat alpha-smoke.txt', artifactPaths: ['alpha-smoke.txt'], target: 'cloud' },
        dependsOn: [], acceptance: ['Cloud command returns alpha-smoke-ok', 'Artifact alpha-smoke.txt is captured and readable'],
        detail: 'Alpha operational smoke task',
      }],
    });
    await executeMission(missionId, actor);
  }
  return verify(workspaceId, missionId, actor);
}

if (process.argv[1] && process.argv[1].endsWith('alpha-smoke.mjs')) {
  const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? 'wora-alpha';
  const existing = process.env['WORA_SMOKE_MISSION_ID'] ?? process.argv[2] ?? '';
  runAlphaSmoke(workspaceId, existing).then((result) => process.stdout.write(`${JSON.stringify(result)}\n`)).catch((error: unknown) => {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    process.exit(1);
  });
}
