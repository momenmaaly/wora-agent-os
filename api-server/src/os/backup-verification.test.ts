import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-backup-verify-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { setExecutionBudget } = await import('./execution-budget.js');
const { setAutonomyEnabled } = await import('./autonomy.js');
const { heartbeatContinuousTest } = await import('./operations.js');

const WS = 'backup-verify-test';
const SCRIPT = fileURLToPath(new URL('../../../scripts/alpha-verify-backup.sh', import.meta.url));

after(() => {
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

function makeBackup(): { backupDir: string; expectations: Record<string, unknown> } {
  const db = getOsDb();
  const ts = nowIso();
  const missionId = newId('msn');
  const runId = newId('rrn');
  const cycleId = newId('rcy');
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, created_at, updated_at)
    VALUES (?, ?, ?, 'completed', 'owner', '', ?, ?)`).run(missionId, WS, 'Backup verification mission', ts, ts);
  db.prepare(`INSERT INTO os_research_runs (id, workspace_id, manifest_id, run_key, status, result, metrics, evidence, limitations, duration_ms, created_at)
    VALUES (?, ?, ?, ?, 'completed', 'supported', '[]', ?, '[]', 1234, ?)`)
    .run(runId, WS, 'manifest-backup-test', `backup:run:${runId}`, JSON.stringify({ verified: true }), ts);
  db.prepare(`INSERT INTO os_research_cycles (id, workspace_id, status, reason, error, started_at, completed_at, created_at)
    VALUES (?, ?, 'completed', 'verified backup fixture', '', ?, ?, ?)`).run(cycleId, WS, ts, ts, ts);
  setExecutionBudget(WS, { maxResearchRuntimeMinutesPerDay: 90, maxAiTokensPerDay: 12_345 }, 'backup-test');
  setAutonomyEnabled(WS, true, 'backup-test', 'backup verification fixture');
  heartbeatContinuousTest(WS);
  resetOsDbForTests();

  const backupDir = path.join(TMP, 'backup');
  const dataDir = path.join(TMP, 'data');
  mkdirSync(backupDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  copyFileSync(process.env['WORA_OS_DB']!, path.join(dataDir, 'wora-os.db'));
  execFileSync('tar', ['czf', path.join(backupDir, 'os-data.tgz'), '-C', dataDir, 'wora-os.db']);
  writeFileSync(path.join(backupDir, 'mongo.archive'), gzipSync(Buffer.from('{}')));
  for (const archive of ['runtime-data', 'redis-data', 'mongo-data']) {
    execFileSync('tar', ['czf', path.join(backupDir, `${archive}.tgz`), '-C', dataDir, '.']);
  }
  writeFileSync(path.join(backupDir, 'env.backup'), 'WORA_TEST_ONLY=1\n');

  const restored = new DatabaseSync(process.env['WORA_OS_DB']!, { readOnly: true });
  const count = (table: string) => Number((restored.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  const expectations = {
    schemaVersion: '1.0',
    workspaceId: WS,
    migrationVersion: Number((restored.prepare('PRAGMA user_version').get() as { user_version: number }).user_version),
    migrationRows: count('os_schema_migrations'),
    counts: {
      os_missions: count('os_missions'), os_research_runs: count('os_research_runs'),
      os_research_cycles: count('os_research_cycles'), os_autonomy_state: count('os_autonomy_state'),
      os_continuous_tests: count('os_continuous_tests'), os_settings: count('os_settings'),
    },
    latestMission: { id: missionId, status: 'completed' },
    latestResearchRun: { id: runId, status: 'completed', result: 'supported', durationMs: 1234 },
    latestResearchCycle: { id: cycleId, status: 'completed', reason: 'verified backup fixture' },
    budget: { maxResearchRuntimeMinutesPerDay: 90, maxAiTokensPerDay: 12_345 },
    control: { workspaceId: WS, enabled: 1 },
    worker: { workspaceId: WS, status: 'running' },
  };
  restored.close();
  writeFileSync(path.join(backupDir, 'backup-expectations.json'), JSON.stringify(expectations, null, 2));

  const files = ['mongo.archive', 'os-data.tgz', 'runtime-data.tgz', 'redis-data.tgz', 'mongo-data.tgz', 'env.backup', 'backup-expectations.json'];
  const manifest = files.map((file) => `${createHash('sha256').update(readFileSync(path.join(backupDir, file))).digest('hex')}  ${file}`).join('\n') + '\n';
  writeFileSync(path.join(backupDir, 'manifest.sha256'), manifest);
  return { backupDir, expectations };
}

test('backup verifier asserts exact restored research, budget, migration and worker values', () => {
  const { backupDir } = makeBackup();
  const stdout = execFileSync('bash', [SCRIPT, backupDir], { encoding: 'utf8' });
  assert.match(stdout, /Backup integrity, restore-read and isolated application boot passed/u);
  const output = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)) as Record<string, unknown>;
  const result = output['restoreRead'] as Record<string, unknown>;
  const boot = output['boot'] as Record<string, unknown>;
  assert.equal(result['expectationsChecked'], true);
  assert.deepEqual(result['failures'], []);
  assert.equal(result['migrationVersion'], result['migrationRows']);
  assert.equal((result['latestResearchRun'] as Record<string, unknown>)['result'], 'supported');
  assert.equal((result['latestResearchCycle'] as Record<string, unknown>)['reason'], 'verified backup fixture');
  assert.equal((result['budget'] as Record<string, unknown>)['maxResearchRuntimeMinutesPerDay'], 90);
  assert.equal((result['control'] as Record<string, unknown>)['enabled'], 1);
  assert.equal((result['worker'] as Record<string, unknown>)['status'], 'running');
  assert.equal(boot['ok'], true);
  assert.equal(boot['databaseStatus'], 'verified');
  assert.equal((boot['counts'] as Record<string, unknown>)['missions'], 1);
  assert.ok(boot['operations']);
});

test('backup verifier fails when an expected research record does not match', () => {
  const { backupDir, expectations } = makeBackup();
  const bad = { ...expectations, latestResearchRun: { ...(expectations['latestResearchRun'] as Record<string, unknown>), id: 'rrn_wrong' } };
  const badPath = path.join(TMP, 'bad-expectations.json');
  writeFileSync(badPath, JSON.stringify(bad, null, 2));
  assert.throws(
    () => execFileSync('bash', [SCRIPT, backupDir, badPath], { encoding: 'utf8', stdio: 'pipe' }),
    (error: unknown) => {
      const typed = error as { status?: number; stderr?: string };
      assert.equal(typed.status, 5);
      assert.match(String(typed.stderr), /latestResearchRun\.id/u);
      return true;
    },
  );
});
