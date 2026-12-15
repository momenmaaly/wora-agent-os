/**
 * A block has to be able to execute work it filed itself, in the same block.
 *
 * The drain used to run before the generator, so every item the generator filed waited
 * for the next block: five hours per item. This test proves the mechanism the new order
 * relies on, by filing an item and then running the real drain child against the same
 * store, rather than asserting on a constant that says the order is right.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-fresh-work-'));
const DB = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_DB'] = DB;
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { addBacklogItem, getActiveMasterMission, registerMasterMission } = await import('./mission-runtime.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'wora-fresh-work';
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('the drain sees an item filed moments earlier in the same block', () => {
  registerMasterMission(WS, {
    key: 'fresh-work', title: 'Fresh work', objective: 'Work filed in the block that runs it',
    objectives: [{ title: 'Filed here', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  const master = getActiveMasterMission(WS);
  assert.ok(master, 'the master mission must exist before anything can be filed under it');
  const item = addBacklogItem(WS, master!.id, {
    title: 'Filed a moment ago', objective: 'Summarise the word queue, nothing else.',
    kind: 'engineering', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 1,
  }, 'test');

  // The store allows one writer at a time. The block's own process is not holding the
  // lease when it spawns the drain, so neither may this test: release it, then run the
  // real drain child against the same file.
  resetOsDbForTests();

  const child = spawnSync('npx', ['tsx', 'src/scripts/block-queue-drain.ts'], {
    encoding: 'utf8',
    cwd: process.cwd(),
    timeout: 60_000,
    env: {
      ...process.env,
      WORA_BLOCK_DB: DB,
      WORA_OS_DB: DB,
      WORA_OS_WORKSPACE_ID: WS,
      WORA_QUEUE_MAX_TICKS: '1',
      WORA_QUEUE_BUDGET_MS: '5000',
    },
  });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;

  const line = output.split('\n').reverse().find((row) => row.startsWith('QUEUE_DRAIN '));
  assert.ok(line, `the drain printed no QUEUE_DRAIN line: ${output.slice(-1200)}`);
  const parsed = JSON.parse(line!.slice('QUEUE_DRAIN '.length)) as { itemsBefore: number; openBefore: number; queue: { items: Array<{ id: string }> } };
  assert.equal(parsed.itemsBefore, 1, 'the drain must see the one item filed before it ran');
  assert.equal(parsed.openBefore, 1, 'the item filed before the drain must still be open when the drain reads the queue');
  assert.ok(parsed.queue.items.some((row) => row.id === item.id), 'the item filed in this block must be in the queue the drain read');
});

test('the block runs the generator before the drain, which is the order this depends on', () => {
  // The block script runs top-level code, so it cannot be imported here. Pinning the two
  // call sites in its source is the honest alternative: the drain reads the store after
  // the generator has written to it, or this whole file is describing a mechanism the
  // block does not use.
  const source = readFileSync(new URL('../scripts/block-run.ts', import.meta.url), 'utf8');
  const generator = source.indexOf("src/scripts/research-generator.ts");
  const drain = source.indexOf('const queueRun = selfTest ? null : runQueueDrain(startedAtMs);');
  assert.ok(generator > 0, 'block-run.ts must still run the research generator');
  assert.ok(drain > 0, 'block-run.ts must still call the drain');
  assert.ok(generator < drain, 'the generator has to run before the drain, or its filings wait for the next block');
});
