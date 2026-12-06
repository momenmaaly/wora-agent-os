/**
 * Record a claim in the WORA claims registry, or read one back.
 *
 *   echo '{"statement":...}' | npx tsx src/scripts/claim-record.ts
 *   npx tsx src/scripts/claim-record.ts --read clm_xxx
 *   npx tsx src/scripts/claim-record.ts --list
 *
 * Reads WORA_OS_DB like every other OS module, so a claim lands in the same
 * database as the missions it came from.
 */
import { recordClaim, getClaim, listClaims, ClaimError } from '../os/claims.js';

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args[0] === '--read') {
    const claim = getClaim(args[1] ?? '');
    if (!claim) {
      console.error(`no claim ${args[1] ?? ''}`);
      return 1;
    }
    console.log(JSON.stringify(claim, null, 2));
    return 0;
  }
  if (args[0] === '--list') {
    console.log(JSON.stringify(listClaims(), null, 2));
    return 0;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Parameters<typeof recordClaim>[0];
  const claim = recordClaim(input);
  console.log(JSON.stringify(claim, null, 2));
  return 0;
}

main().then((code) => process.exit(code)).catch((error) => {
  if (error instanceof ClaimError) {
    console.error(`refused: ${error.message}`);
    process.exit(2);
  }
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
