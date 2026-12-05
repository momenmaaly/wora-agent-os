/** Fresh-process recovery/verification helper for research-job-durability.test.ts. */
import { getResearchJob, recoverExpiredResearchJobs } from '../os/research-jobs.js';
import { listSelfImprovementCandidates } from '../os/self-improvement.js';
const arg=(name:string)=>{const i=process.argv.indexOf(`--${name}`);return i>=0?process.argv[i+1]??null:null;};
const workspaceId=arg('workspace'),jobId=arg('job'),recover=arg('recover')==='true';if(!workspaceId||!jobId)throw new Error('workspace and job are required');
const recovery=recover?recoverExpiredResearchJobs({workspaceId,now:Date.now()+60_000}):{requeued:0,failed:0};
const job=getResearchJob(workspaceId,jobId);const candidate=listSelfImprovementCandidates(workspaceId).find(x=>x.id===job?.candidateId);
process.stdout.write(`${JSON.stringify({workspaceId,jobId,recovery,job:job?{id:job.id,status:job.status,attempts:job.attempts,maxAttempts:job.maxAttempts,error:job.error,result:job.result,finishedAt:job.finishedAt}:null,candidate:candidate?{id:candidate.id,key:candidate.key,evaluator:candidate.evaluator,status:candidate.status,result:candidate.result}:null})}\n`);
