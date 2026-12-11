/**
 * WORA OS — why a mission failed, read from the store the block already holds.
 *
 * A mission recorded failed with no record of what its tasks did is the reason the
 * planner failures went a day without a cause. This prints the record.
 *
 * The line lands in a public workflow log, so it carries structure and never prose:
 * the mission id, its status, each task's id, tool and status, the run history and
 * the counts. The objective and the task detail are not printed — they are text a
 * person wrote, and once he writes a request to the bot that text is his own words.
 * The store keeps them, sealed and private; the decision is in os/failed-missions.ts.
 *
 * Read-only, additive, and printed after the block's checkpoint so the store it
 * reads is the one that just ran. No behaviour change: nothing here writes.
 */
import { getOsDb } from '../os/db.js';
import { failedMissionsReport } from '../os/failed-missions.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;
const hours = Math.max(1, Number(process.env['WORA_FAILED_MISSION_HOURS'] ?? '24') || 24);

if (!workspaceId) {
  console.log('FAILED_MISSIONS report=no reason=no workspace id, so there is nothing to read');
  process.exitCode = 1;
} else {
  // Open the database first so the path the step named is the one read.
  getOsDb();
  console.log(`FAILED_MISSIONS ${JSON.stringify(failedMissionsReport(workspaceId, hours))}`);
}
