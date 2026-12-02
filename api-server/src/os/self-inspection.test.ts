import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-self-inspection-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
const WS = 'self-inspection-test';
const repo = path.join(process.env['WORA_WORKSPACE']!, WS, 'repo');
mkdirSync(path.join(repo, 'src'), { recursive: true });
writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'self-repo', scripts: { test: 'node --test' } }));
writeFileSync(path.join(repo, 'src/app.ts'), '// TODO: add a benchmark\nexport const value = 1;\n');

test('self inspection names evidence-backed weaknesses and persists the report', async () => {
  const { inspectSelf } = await import('./self-inspection.js');
  const report = await inspectSelf({ workspaceId: WS, repoPath: 'repo', actor: 'test' });
  assert.equal(report.workspaceId, WS);
  assert.ok(report.weaknesses.length >= 2, JSON.stringify(report.weaknesses));
  assert.ok(report.weaknesses.some((weakness) => weakness.dimension === 'repository'));
  assert.ok(report.weaknesses.some((weakness) => /TODO|marker/iu.test(weakness.title)));
  assert.ok(report.weaknesses.every((weakness) => weakness.successMetric.length > 0));
  assert.ok(report.evaluation.overall >= 0);
  assert.ok(report.limitations.length > 0);
  const { getOsDb } = await import('./db.js');
  const row = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'self-inspection'").get(WS) as { n: number };
  assert.equal(Number(row.n), 1);
});

process.once('beforeExit', () => rmSync(TMP, { recursive: true, force: true }));
