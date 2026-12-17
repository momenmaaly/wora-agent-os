/**
 * Which store a reading actually came from.
 *
 * Block 57 printed a budget line with every counter at zero and `allowed: true` while the drain, seconds later, read
 * 48 missions out of the same store. The cause was not the budget: the block's own process had no WORA_OS_DB in its
 * environment, so `getOsDb()` fell back to `<cwd>/data/wora-os.db`, created a fresh empty database, and read the
 * budget out of that. Every child of the block is given `WORA_OS_DB` explicitly, which is why the drain saw the real
 * store and the block did not.
 *
 * The line made it invisible because it printed the path it *intended*, not the one its handle had open. So a reader
 * who checked it found a correct-looking path beside a zero that looked like an unspent budget.
 *
 * The rule here: a reading is only usable when the store it opened is the store it meant to read. An empty store is
 * not evidence of an unspent budget when it is the wrong store, and a guard that cannot tell "nothing has happened"
 * from "I cannot see what has happened" is the defect rather than the protection.
 */
'use strict';

import { getOsDb } from './db.js';
import { executionBudgetSnapshot, type ExecutionBudgetSnapshot } from './execution-budget.js';

/** The file the open handle is actually attached to, or null for an in-memory database. */
export function openedStorePath(): string | null {
  try {
    const rows = getOsDb().prepare('PRAGMA database_list').all() as Array<{ file?: string | null }>;
    const file = rows.map((row) => row.file).find((entry) => entry && entry.length > 0);
    return file ? String(file) : null;
  } catch {
    return null;
  }
}

export type BlockBudgetReading =
  | { ok: true; snapshot: ExecutionBudgetSnapshot; openedStore: string }
  | { ok: false; reason: string; openedStore: string | null; intendedStore: string };

/**
 * Read the budget only if the open store is the one the block meant to read.
 *
 * `intendedStore` is the path the block computed from WORA_BLOCK_DIR, the store the restore step wrote and every
 * child reads. A mismatch is reported as an unusable reading, never as a zeroed one.
 */
export function readBlockBudget(intendedStore: string, workspaceId: string): BlockBudgetReading {
  const opened = openedStorePath();
  if (!opened) {
    return { ok: false, reason: 'the store this process opened has no file path, so it cannot be the block store', openedStore: null, intendedStore };
  }
  if (opened !== intendedStore) {
    return {
      ok: false,
      reason: `this process opened ${opened} and the block store is ${intendedStore}; the budget cannot be read from a store the block does not use`,
      openedStore: opened,
      intendedStore,
    };
  }
  return { ok: true, snapshot: executionBudgetSnapshot(workspaceId), openedStore: opened };
}
