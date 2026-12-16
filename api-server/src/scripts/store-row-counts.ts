/**
 * How many rows the store holds, per table, read-only, printed as one line.
 *
 * The block logs missions and items it wrote, which answers "did the drain work" and not "did
 * anything else write here". On 16 December the health producer's suite was opening the live
 * store and taking writer leases on it, and the only reason we could rule out missions being
 * written by a test was a count the queue view happened to print. This prints them all, at the
 * end of every block, from inside the store and without opening it by hand.
 *
 * Read-only on purpose: it opens the file with SQLite's read-only flag, so it cannot take a
 * writer lease, cannot create the file, and cannot change a row. A table it cannot count is
 * named with the reason rather than skipped.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const dbPath = (process.env['WORA_OS_DB'] ?? '').trim();
if (!dbPath) {
  console.log(`STORE_ROW_COUNTS_UNAVAILABLE ${JSON.stringify({ reason: 'WORA_OS_DB is not set' })}`);
  process.exit(0);
}
if (!existsSync(dbPath)) {
  console.log(`STORE_ROW_COUNTS_UNAVAILABLE ${JSON.stringify({ dbPath, reason: 'the store file does not exist' })}`);
  process.exit(0);
}

let db: DatabaseSync | null = null;
try {
  db = new DatabaseSync(dbPath, { readOnly: true });
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((row) => String(row.name));
  const counts: Record<string, number> = {};
  const failed: Array<{ table: string; reason: string }> = [];
  for (const table of tables) {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table.replaceAll('"', '""')}"`).get() as { n?: number } | undefined;
      counts[table] = Number(row?.n ?? 0);
    } catch (error) {
      // A table that cannot be counted is named. A silent skip would read as zero.
      failed.push({ table, reason: error instanceof Error ? error.message.slice(0, 160) : String(error) });
    }
  }
  console.log(`STORE_ROW_COUNTS ${JSON.stringify({ dbPath, tables: counts.length ? Object.keys(counts).length : 0, rows: counts, failed })}`);
} catch (error) {
  console.log(`STORE_ROW_COUNTS_UNAVAILABLE ${JSON.stringify({ dbPath, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) })}`);
} finally {
  try { db?.close(); } catch { /* already closed */ }
}
