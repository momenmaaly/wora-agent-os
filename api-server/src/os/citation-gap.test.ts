/**
 * WORA OS — a source that could not be read is a citation gap, not a dead mission.
 *
 * One unreadable URL used to fail a research mission that had read two others
 * (mission msn_3317030924f143b8: https://example.org/signal-3 answered HTTP 404,
 * task 3 failed, mission failed). The gap must be recorded and the mission must
 * carry on with the sources that did read - and nothing else may soften.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-citation-gap-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { verifyMissionOutcome } = await import('./outcome-verification.js');
const { chainDistance } = await import('./chain-distance.js');
const { chainBudgetStatus } = await import('./execution-budget.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function mission(workspaceId: string, chainId: string | null): string {
  const id = newId('msn');
  const ts = nowIso();
  getOsDb().prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, chain_id, created_at, updated_at)
    VALUES (?, ?, 'Research an operational limit in public sources', 'running', 'autonomy', ?, ?, ?)`).run(id, workspaceId, chainId, ts, ts);
  return id;
}

function sourceTask(workspaceId: string, missionId: string, index: number, url: string, readable: boolean, tool = 'web.fetch_read'): string {
  const db = getOsDb();
  const id = newId('tsk');
  const ts = nowIso();
  db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'research', ?, ?, ?, '', ?, ?)`)
    .run(id, missionId, workspaceId, index, `Fetch and read source ${index + 1}`, `Fetch ${url}`, readable ? 'completed' : 'failed', tool, JSON.stringify({ url }), ts, ts);
  const runId = newId('run');
  if (readable) {
    db.prepare(`INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, summary, evidence, issues)
      VALUES (?, ?, ?, ?, 'completed', ?, ?, 'read', ?, '[]')`)
      .run(runId, id, missionId, workspaceId, ts, ts, JSON.stringify([{ output: { url, status: 200, title: 'Public signal', text: 'A study reports a limitation a small change could address, with enough text to read.' } }]));
    db.prepare(`INSERT INTO os_verifications (id, workspace_id, mission_id, task_id, run_id, objective, result, verifier, created_at)
      VALUES (?, ?, ?, ?, ?, 'read the source', 'passed', 'wora.verifier/independent', ?)`).run(newId('ver'), workspaceId, missionId, id, runId, ts);
  } else {
    db.prepare(`INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, summary, evidence, issues)
      VALUES (?, ?, ?, ?, 'failed', ?, ?, 'fetch failed', '[]', ?)`)
      .run(runId, id, missionId, workspaceId, ts, ts, JSON.stringify(['Source responded with HTTP 404']));
    db.prepare(`INSERT INTO os_verifications (id, workspace_id, mission_id, task_id, run_id, objective, result, verifier, created_at)
      VALUES (?, ?, ?, ?, ?, 'read the source', 'failed', 'wora.verifier/independent', ?)`).run(newId('ver'), workspaceId, missionId, id, runId, ts);
  }
  return id;
}

function dossierArtifact(workspaceId: string, missionId: string): void {
  getOsDb().prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId('art'), missionId, workspaceId, 'dossier.json', 'research-dossier', JSON.stringify({ id: newId('dos'), missionId }), nowIso());
}

test('a dead URL with readable siblings becomes a citation gap, and the outcome is partial', () => {
  const ws = 'gap-partial';
  const missionId = mission(ws, 'chain-gap');
  sourceTask(ws, missionId, 0, 'https://example.org/signal-1', true);
  sourceTask(ws, missionId, 1, 'https://example.org/signal-2', true);
  sourceTask(ws, missionId, 2, 'https://example.org/signal-3', false);
  dossierArtifact(ws, missionId);
  const outcome = verifyMissionOutcome(ws, missionId);
  assert.equal(outcome.status, 'partially_verified', JSON.stringify(outcome.reasons));
  const gap = outcome.checks.find((check) => check.id === 'citation-gap');
  assert.ok(gap, 'the citation gap is recorded as a check');
  assert.equal(gap?.status, 'not_run');
  assert.match(String(gap?.evidence), /https:\/\/example\.org\/signal-3/u);
  assert.match(String(gap?.evidence), /HTTP 404/u);
  assert.equal(outcome.checks.find((check) => check.id === 'task-completion')?.status, 'passed');
  assert.equal(outcome.checks.find((check) => check.id === 'mission-artifact')?.status, 'passed');
  // A partial dossier is not a converging artifact, and it does not reset the chain.
  getOsDb().prepare("UPDATE os_missions SET outcome_status = ?, outcome_evidence = ?, status = 'partial' WHERE id = ?")
    .run(outcome.status, JSON.stringify(outcome).slice(0, 120_000), missionId);
  const distance = chainDistance(ws, 'chain-gap');
  assert.equal(distance.missing.includes('artifact'), true, 'a citation-gap mission earns no artifact credit');
  assert.equal(chainBudgetStatus(ws, 'chain-gap').consecutiveFailures, 1, 'the chain limit still counts a partial mission');
  assert.equal(distance.missions, 1, 'a partial mission is still a mission in its chain, measured, not invisible');
});

test('zero readable sources is still a failed mission', () => {
  const ws = 'gap-none';
  const missionId = mission(ws, null);
  sourceTask(ws, missionId, 0, 'https://example.org/signal-1', false);
  sourceTask(ws, missionId, 1, 'https://example.org/signal-2', false);
  dossierArtifact(ws, missionId);
  const outcome = verifyMissionOutcome(ws, missionId);
  assert.equal(outcome.status, 'failed', JSON.stringify(outcome.reasons));
  assert.equal(outcome.checks.find((check) => check.id === 'citation-gap'), undefined, 'no gap is claimed when nothing could be read');
  assert.match(outcome.reasons.join(' '), /No source could be read/u);
});

test('a failed artifact check still fails the mission even with a citation gap present', () => {
  const ws = 'gap-and-failure';
  const missionId = mission(ws, null);
  sourceTask(ws, missionId, 0, 'https://example.org/signal-1', true);
  sourceTask(ws, missionId, 1, 'https://example.org/signal-2', false);
  sourceTask(ws, missionId, 2, 'https://example.org/signal-3', false, 'cloud.verify_artifact');
  dossierArtifact(ws, missionId);
  const outcome = verifyMissionOutcome(ws, missionId);
  assert.equal(outcome.status, 'failed', JSON.stringify(outcome.reasons));
  assert.ok(outcome.checks.some((check) => check.id === 'citation-gap'), 'the gap is still recorded');
  assert.match(outcome.reasons.join(' '), /At least one task failed/u);
});
