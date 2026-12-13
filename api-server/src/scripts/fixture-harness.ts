/**
 * Runs the fixture harness: every defect's buggy source must fail its own test with
 * the marker printed, and its fixed source must pass. No planner, no mission, no
 * store. A broken fixture exits non-zero, so a block says so instead of reporting a
 * quiet zero.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFECTS, fixtureTestSource, type Defect } from '../os/fixture-defects.js';
import { checkFixture, harnessLines, type FixtureCheck, type FixtureRun } from '../os/fixture-harness.js';

function runTest(dir: string, defect: Defect): FixtureRun {
  try {
    const output = execFileSync(process.execPath, ['--test', `test/${defect.module}.test.mjs`], {
      cwd: dir, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output };
  } catch (error) {
    const caught = error as { status?: number; stdout?: string; stderr?: string };
    return { code: typeof caught.status === 'number' ? caught.status : 1, output: `${caught.stdout ?? ''}${caught.stderr ?? ''}` };
  }
}

function check(defect: Defect): FixtureCheck {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wora-harness-${defect.id}-`));
  try {
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: `harness-${defect.id}`, type: 'module', private: true }));
    writeFileSync(path.join(dir, 'test', `${defect.module}.test.mjs`), fixtureTestSource(defect));
    return checkFixture(defect, (which) => {
      writeFileSync(path.join(dir, 'src', `${defect.module}.mjs`), which === 'buggy' ? defect.buggy : defect.fixed);
      return runTest(dir, defect);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const checks = DEFECTS.map(check);
for (const line of harnessLines(checks)) console.log(line);
if (checks.some((item) => !item.ok)) process.exitCode = 1;
