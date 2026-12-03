/** Abrupt test child: atomically claim one SQLite job and exit without completion. */
import { claimResearchJob } from '../os/research-jobs.js';
import { writeSync } from 'node:fs';
const arg=(name:string)=>{const i=process.argv.indexOf(`--${name}`);return i>=0?process.argv[i+1]??null:null;};
const workspaceId=arg('workspace'),jobId=arg('job');if(!workspaceId||!jobId)throw new Error('workspace and job are required');
const claimed=claimResearchJob({workspaceId,owner:`crash-fixture-${process.pid}`,leaseMs:5});
if(!claimed||claimed.id!==jobId)throw new Error(`expected ${jobId}, claimed ${claimed?.id??'none'}`);
writeSync(1,`${JSON.stringify({claimed:claimed.id,status:claimed.status,attempts:claimed.attempts})}\n`);
// Deliberately omit completion/failure and close: OS process exit is the simulated crash.
process.exit(0);
