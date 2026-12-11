/**
 * WORA OS — dispatch the owner poll when a notice is waiting.
 *
 * Runs as its own step of the block, after the block has checkpointed, so the poll
 * it dispatches restores a store that already holds the approval. The decision is
 * in os/owner-poll-dispatch.ts; this file is the environment and the one line the
 * block log carries.
 */
import { dispatchOwnerPoll } from '../os/owner-poll-dispatch.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;

if (!workspaceId) {
  console.log('OWNER_POLL_DISPATCH dispatch=no reason=no workspace id, so there is nothing to read');
  process.exitCode = 1;
} else {
  const result = await dispatchOwnerPoll({ workspaceId });
  if (result.approvals.length === 0) {
    console.log('OWNER_POLL_DISPATCH dispatch=no reason=no pending approval is waiting for a notice');
  } else {
    console.log(`OWNER_POLL_DISPATCH dispatch=${result.dispatched ? 'yes' : 'no'} status=${result.status === null ? 'none' : String(result.status)} approvals=${result.approvals.join(',')} error=${result.error ?? 'none'}`);
    // A dispatch that did not happen is the defect this step exists to close, so it
    // is a red run, not a line nobody reads.
    if (!result.dispatched) process.exitCode = 1;
  }
}
