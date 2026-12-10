#!/usr/bin/env node
/**
 * Render the daily digest from the store this run restored, and refuse to write an
 * empty one. The digest itself lives in src/os/digest.ts so it can be tested
 * without a second process holding the store's writer lease.
 *
 * Usage: queue-digest.mjs <out-file>
 * Env:   WORA_OS_DB, WORA_OS_WORKSPACE_ID
 */
import { writeFileSync } from 'node:fs';
import { renderDigest } from '../os/digest.js';

const out = process.argv[2];
if (!out) { console.error('usage: queue-digest.mjs <out-file>'); process.exit(2); }
const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? '';
if (!workspaceId) { console.error('WORA_OS_WORKSPACE_ID is required'); process.exit(2); }

let rendered;
try {
  rendered = renderDigest(workspaceId);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
if (!rendered.text.trim()) { console.error('the rendered digest is empty: refusing to write it'); process.exit(1); }
writeFileSync(out, rendered.text);
console.log(rendered.text);
const c = rendered.counts;
console.log(`DIGEST_OK bytes=${Buffer.byteLength(rendered.text)} items=${c.items} awaiting=${c.awaiting} failed=${c.failed} completed=${c.completed} unknown=${c.unknown} runs=${c.runs} queuedRuns=${c.queuedRuns} fixtureRuns=${c.fixtureRuns}`);
