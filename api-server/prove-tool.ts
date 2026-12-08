import { mkdirSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-prove-'));
Object.assign(process.env, {
  NODE_ENV: 'test', WORA_OS_DB: path.join(TMP, 'wora-os.db'), WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: 'prove-ws', WORA_WORKSPACE: path.join(TMP, 'ws'),
  WORA_RESOURCE_MIN_FREE_DISK_MB: '0', WORA_CLOUD_PROVIDER: 'process', WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});
mkdirSync(path.join(TMP, 'ws'), { recursive: true });
const { getTool } = await import('./src/os/tools.js');
const ctx = { workspaceId: 'prove-ws', actor: 'prove', permissions: new Set(['runtime:write', 'runtime:execute', 'runtime:read']) } as any;
const write = getTool('cloud.write_file', 'prove-ws')!;
const verify = getTool('cloud.verify_artifact', 'prove-ws')!;
const written: any = await write.execute({ path: 'artifact.txt', content: 'artifact-one-ok', target: 'cloud' } as any, ctx);
console.log('WRITE environment=' + written.environment + ' path=' + written.path);
const proved: any = await verify.execute({ path: 'artifact.txt', command: 'grep -q artifact-one-ok artifact.txt', sessionId: written.sessionId } as any, ctx);
console.log('PROOF ' + JSON.stringify(proved.proof));
try {
  await verify.execute({ path: 'artifact.txt', command: 'true', sessionId: written.sessionId } as any, ctx);
  console.log('GUARD_FAILED command-without-path was accepted');
} catch (error) {
  console.log('GUARD ' + (error instanceof Error ? error.message.slice(0, 120) : String(error)));
}
try {
  await verify.execute({ path: 'artifact.txt', command: 'ls -d . >/dev/null && true', sessionId: written.sessionId } as any, ctx);
  console.log('GUARD2_FAILED');
} catch (error) {
  console.log('GUARD2 ' + (error instanceof Error ? error.message.slice(0, 140) : String(error)));
}
