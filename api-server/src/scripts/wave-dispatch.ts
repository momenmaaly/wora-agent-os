/**
 * Dispatch a wave and print its result. The work lives in os/wave-dispatch.ts so the repair
 * path can call it without a process boundary.
 *
 * Usage: npx tsx src/scripts/wave-dispatch.ts <bundle.json>
 */
import { readFileSync } from 'node:fs';
import { dispatchWave, type WaveBundle } from '../os/wave-dispatch.js';

const bundlePath = process.argv[2] ?? '';
const token = (process.env['GITHUB_TOKEN'] ?? '').trim();
const repository = (process.env['GITHUB_REPOSITORY'] ?? '').trim();
if (!bundlePath) { console.log('WAVE_FAILED {"why":"no bundle path given"}'); process.exit(2); }
if (!token || !repository) { console.log('WAVE_FAILED {"why":"GITHUB_TOKEN and GITHUB_REPOSITORY are required to dispatch a wave"}'); process.exit(2); }
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as WaveBundle;
const legs = Number(process.env['WORA_WAVE_LEGS'] ?? '0') || undefined;
const result = await dispatchWave({ bundle, repository, token, ...(legs ? { legs } : {}), timeoutMs: Number(process.env['WORA_WAVE_TIMEOUT_MS'] ?? '1800000') || 1_800_000 });
console.log(`WAVE_RESULT ${JSON.stringify(result)}`);
if (result.failure) process.exit(1);
