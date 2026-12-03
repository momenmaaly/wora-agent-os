/** New-seed Mission 7 confirmation runner; separate from and never overwrites the original benchmark. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { evaluateLagSeed, type LagFamily } from '../os/causal-lag-order-lab.js';

const protocolPath = new URL('../../docs/causal/confirmation/mission7-protocol.json', import.meta.url);
const freezePath = new URL('../../docs/causal/confirmation/mission7-freeze.json', import.meta.url);
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as { protocolId: string; developmentSeeds: number[]; evaluationSeeds: number[]; excludedSeedSets: Record<string, number[]>; design: { families: LagFamily[] }; criteria: Record<string, number>; sourceDigests: Record<string, string> };
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as { protocolSha256: string; codeSha256: Record<string, string> };
const sha=(url:URL)=>createHash('sha256').update(readFileSync(url)).digest('hex');
const sourceFiles={
  'src/os/causal-lag-order-lab.ts':new URL('../os/causal-lag-order-lab.ts',import.meta.url),
  'src/scripts/causal-lag-order-confirmation.ts':new URL('./causal-lag-order-confirmation.ts',import.meta.url),
  'src/scripts/verify-causal-lag-order-confirmation.ts':new URL('./verify-causal-lag-order-confirmation.ts',import.meta.url),
};
const sourceDigests=Object.fromEntries(Object.entries(sourceFiles).map(([name,url])=>[name,sha(url)]));
const receiptPath = new URL('../../docs/causal/confirmation/freeze-receipts.json', import.meta.url);
if (!existsSync(receiptPath)) throw new Error('No externally timestamped freeze receipt; confirmation is not authorized to execute');
const receipts = JSON.parse(readFileSync(receiptPath, 'utf8')) as Record<string, { protocolSha256: string; freezeCommit: string; githubCommitTimestamp: string; commitUrl: string; sourceDigests: Record<string, string> }>;
const receipt = receipts['mission7'];
if (!receipt || receipt.protocolSha256 !== freeze.protocolSha256 || !/^[a-f0-9]{40}$/.test(receipt.freezeCommit) || !Number.isFinite(Date.parse(receipt.githubCommitTimestamp)) || receipt.commitUrl !== `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}` || JSON.stringify(receipt.sourceDigests) !== JSON.stringify(sourceDigests)) throw new Error('Mission 7 freeze receipt is missing or invalid');
const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const currentHead = execFileSync('git', ['-C', repositoryRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
execFileSync('git', ['-C', repositoryRoot, 'merge-base', '--is-ancestor', receipt.freezeCommit, currentHead], { stdio: 'ignore' });
if (execFileSync('git', ['-C', repositoryRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim()) throw new Error('Confirmation requires a clean worktree after the freeze receipt has been published');
if (sha(protocolPath) !== freeze.protocolSha256) throw new Error('Frozen Mission 7 confirmation protocol SHA-256 mismatch');
if (JSON.stringify(sourceDigests) !== JSON.stringify(freeze.codeSha256) || JSON.stringify(sourceDigests) !== JSON.stringify(protocol.sourceDigests)) throw new Error('Frozen Mission 7 source fingerprint mismatch');
if (protocol.evaluationSeeds.length !== 12 || protocol.developmentSeeds.length !== 12 || new Set([...protocol.developmentSeeds, ...protocol.evaluationSeeds]).size !== 24) throw new Error('Mission 7 protocol seed design invalid or overlapping');
if (protocol.evaluationSeeds.some(seed => Object.values(protocol.excludedSeedSets).flat().includes(seed))) throw new Error('Mission 7 confirmation seed overlaps disclosed historical seeds');
if (protocol.design.families.length !== 4 || new Set(protocol.design.families).size !== 4) throw new Error('Mission 7 protocol family design invalid');
const apiRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const out=fileURLToPath(new URL('../../docs/causal/confirmation/mission7-confirmation.json', import.meta.url));
if(resolve(process.cwd())!==apiRoot)throw new Error(`Run Mission 7 confirmation from ${apiRoot}`);
if(existsSync(out))throw new Error(`Refusing to overwrite existing confirmation artifact: ${out}`);
const rows=protocol.design.families.flatMap(family=>protocol.evaluationSeeds.map(seed=>evaluateLagSeed(seed,family)));
const shd=(a:Array<[number,number,number]>,b:Array<[number,number,number]>)=>{const aa=new Set(a.map(e=>e.join(':'))),bb=new Set(b.map(e=>e.join(':')));return [...aa].filter(x=>!bb.has(x)).length+[...bb].filter(x=>!aa.has(x)).length;};
const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/Math.max(x.length,1);
function logGamma(z:number):number{const c=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];if(z<.5)return Math.log(Math.PI)-Math.log(Math.sin(Math.PI*z))-logGamma(1-z);const q=z-1;let x=.9999999999998099;for(let i=0;i<c.length;i++)x+=c[i]!/(q+i+1);const t=q+c.length-.5;return .5*Math.log(2*Math.PI)+(q+.5)*Math.log(t)-t+Math.log(x);}
function cf(a:number,b:number,x:number):number{let c=1,d=1-(a+b)*x/(a+1);if(Math.abs(d)<1e-300)d=1e-300;d=1/d;let h=d;for(let m=1;m<=300;m++){const m2=2*m;let aa=m*(b-m)*x/((a+m2-1)*(a+m2));d=1+aa*d;if(Math.abs(d)<1e-300)d=1e-300;c=1+aa/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;h*=d*c;aa=-(a+m)*(a+b+m)*x/((a+m2)*(a+m2+1));d=1+aa*d;if(Math.abs(d)<1e-300)d=1e-300;c=1+aa/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;const z=d*c;h*=z;if(Math.abs(z-1)<3e-14)break;}return h;}
function pStudent(t:number,df:number):number{const x=df/(df+t*t),a=df/2,b=.5,f=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log1p(-x));return x<(a+1)/(a+b+2)?f*cf(a,b,x)/a:1-f*cf(b,a,1-x)/b;}
function signP(w:number,l:number):number{const n=w+l;let c=1,s=0;for(let k=0;k<=Math.min(w,l);k++){if(k)c=c*(n-k+1)/k;s+=c;}return n?Math.min(1,2*s/2**n):1;}
const order3=rows.filter(r=>r.family==='order-3'),gains=order3.map(r=>shd(r.fixedLag1.edges,r.trueEdges)-shd(r.candidate.edges,r.trueEdges)),gain=mean(gains),variance=gains.reduce((s,x)=>s+(x-gain)**2,0)/Math.max(1,gains.length-1),t=gain/Math.sqrt(Math.max(variance,1e-12)/Math.max(1,gains.length)),p=pStudent(t,gains.length-1),wins=gains.filter(x=>x>1e-9).length,losses=gains.filter(x=>x< -1e-9).length,sp=signP(wins,losses),mseGain=mean(order3.map(r=>(r.fixedLag1.mse-r.candidate.mse)/r.fixedLag1.mse));
const exact=protocol.design.families.map(f=>({family:f,count:rows.filter(r=>r.family===f&&r.candidate.order===r.trueOrder).length,seeds:protocol.evaluationSeeds.length}));
const order1=rows.filter(r=>r.family==='order-1'),falseHigh=order1.filter(r=>r.candidate.order>1).length;
const replay=protocol.evaluationSeeds.length&&protocol.design.families.length?evaluateLagSeed(protocol.evaluationSeeds[0]!,protocol.design.families[0]!):null,first=rows.find(r=>r.seed===protocol.evaluationSeeds[0]&&r.family===protocol.design.families[0]),replayMatches=Boolean(replay&&first&&JSON.stringify(replay)===JSON.stringify(first));
const checks=[
{id:'exact-confirmation-design',passed:protocol.evaluationSeeds.length===12&&protocol.design.families.length===4,evidence:`${protocol.evaluationSeeds.length} new confirmation seeds × ${protocol.design.families.length} families`},
{id:'primary-order3-paired-shd',passed:gains.length===12&&gain>=1&&p<.05,evidence:`order-3 SHD gain=${gain.toFixed(6)}; paired t(${gains.length-1})=${t.toFixed(6)}, p=${p.toExponential(8)}, n=${gains.length}`},
{id:'secondary-sign-test',passed:true,evidence:`reported, not decisive: ${wins}W/${losses}L, exact two-sided p=${sp.toFixed(8)}`},
{id:'exact-order-selection',passed:exact.every(x=>x.count>=10),evidence:exact.map(x=>`${x.family}=${x.count}/${x.seeds}`).join(', ')},
{id:'order1-false-high',passed:falseHigh<=2,evidence:`${falseHigh}/${order1.length} order-1 cells selected order > 1`},
{id:'heldout-order3-mse',passed:mseGain>=.05,evidence:`mean relative one-step MSE gain=${mseGain.toFixed(6)} (minimum 0.05)`},
{id:'deterministic-replay',passed:replayMatches,evidence:replayMatches?`seed ${protocol.evaluationSeeds[0]}/${protocol.design.families[0]} replayed identically`:'replay mismatch'},
];
const result={protocolId:protocol.protocolId,protocolSha256:freeze.protocolSha256,sourceDigests,createdAt:new Date().toISOString(),seeds:protocol.evaluationSeeds,families:protocol.design.families,rows,replay,summary:{primary:{meanGain:gain,t,df:gains.length-1,p,wins,losses,ties:gains.length-wins-losses,signP},exactOrder:exact,order1FalseHigh:falseHigh,order3MeanRelativeMseGain:mseGain},checks,accepted:checks.every(x=>x.passed)};
writeFileSync(out,`${JSON.stringify(result,null,2)}\n`,{flag:'wx'});for(const c of checks)console.log(`[${c.passed?'PASS':'FAIL'}] ${c.id}: ${c.evidence}`);console.log(`Mission 7 independent-seed confirmation: ${result.accepted?'ACCEPTED':'NOT ACCEPTED'}; wrote ${out}`);process.exitCode=result.accepted?0:1;
