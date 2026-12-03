/** Test-only child used to exercise real SQLite candidate/job completion without rerunning research benchmarks. */
import { executeClaimedJob, getResearchJob } from '../os/research-jobs.js';
import { executeResearchJob, listSelfImprovementCandidates } from '../os/self-improvement.js';
const arg=(name:string)=>{const i=process.argv.indexOf(`--${name}`);return i>=0?process.argv[i+1]??null:null;};
const workspaceId=arg('workspace'),jobId=arg('job'),owner=arg('owner')??`durability-child-${process.pid}`,attempts=Number(arg('attempts'));
if(!workspaceId||!jobId||!Number.isInteger(attempts))throw new Error('workspace, job, and attempts are required');
const job=getResearchJob(workspaceId,jobId);if(!job||job.status!=='running'||job.attempts!==attempts)throw new Error('claimed durable job state mismatch');
const candidate=listSelfImprovementCandidates(workspaceId).find(x=>x.id===job.candidateId);if(!candidate)throw new Error('registered candidate missing from shared SQLite database');
const expectedKind=job.evaluator==='causal-representation-architecture'?'representation':job.evaluator==='causal-lag-order-architecture'?'lag-order':null;
if(!expectedKind||candidate.evaluator!==job.evaluator)throw new Error('candidate type/evaluator mismatch');
const execution=await executeClaimedJob(job,{owner,execute:()=>executeResearchJob(job,'durability-test',async c=>({
  status:'accepted',metrics:{baseline:{durable:1},candidate:{durable:1}},checks:[{id:'candidate-kind',status:'passed',evidence:`${expectedKind} evaluator persisted through a separate process`}],
  evidence:{durability:{candidateId:c.id,candidateKey:c.key,evaluator:c.evaluator,kind:expectedKind,sqlitePath:process.env['WORA_OS_DB'],childPid:process.pid,proofToken:`${c.id}:${job.id}:${attempts}`}},
  limitations:['Test-only durable execution fixture; no scientific evaluator or fixed-seed benchmark was run.'],
  verification:{status:'passed',checks:[{id:'candidate-kind',status:'passed',evidence:`registered ${expectedKind} candidate matched queue evaluator`}],method:'separate-process SQLite durability acceptance fixture'},verifiedAt:new Date().toISOString(),
}))});
process.stdout.write(`${JSON.stringify({child:'research-job-durability-fixture',workspaceId,jobId,status:execution,statusAfter:getResearchJob(workspaceId,jobId)?.status,pid:process.pid})}\n`);
if(execution!=='completed')process.exitCode=1;
