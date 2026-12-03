/** Independent-seed Mission 6 confirmation runner. Never rewrites the original benchmark artifact. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { representationForSeed, type RepFamily } from '../os/causal-representation-lab.js';

const protocolPath = new URL('../../docs/causal/confirmation/mission6-protocol.json', import.meta.url);
const freezePath = new URL('../../docs/causal/confirmation/mission6-freeze.json', import.meta.url);
const protocol = JSON.parse(readFileSync(protocolPath, 'utf8')) as { protocolId: string; developmentSeeds: number[]; evaluationSeeds: number[]; excludedSeedSets: Record<string, number[]>; design: { families: RepFamily[] }; criteria: Record<string, number>; sourceDigests: Record<string, string> };
const freeze = JSON.parse(readFileSync(freezePath, 'utf8')) as { protocolSha256: string; codeSha256: Record<string, string> };
const sha = (url: URL) => createHash('sha256').update(readFileSync(url)).digest('hex');
const sourceFiles = {
  'src/os/causal-representation-lab.ts': new URL('../os/causal-representation-lab.ts', import.meta.url),
  'src/scripts/causal-representation-confirmation.ts': new URL('./causal-representation-confirmation.ts', import.meta.url),
  'src/scripts/verify-causal-representation-confirmation.ts': new URL('./verify-causal-representation-confirmation.ts', import.meta.url),
};
const sourceDigests = Object.fromEntries(Object.entries(sourceFiles).map(([name, url]) => [name, sha(url)]));
const receiptPath = new URL('../../docs/causal/confirmation/freeze-receipts.json', import.meta.url);
if (!existsSync(receiptPath)) throw new Error('No externally timestamped freeze receipt; confirmation is not authorized to execute');
const receipts = JSON.parse(readFileSync(receiptPath, 'utf8')) as Record<string, { protocolSha256: string; freezeCommit: string; githubCommitTimestamp: string; commitUrl: string; sourceDigests: Record<string, string> }>;
const receipt = receipts['mission6'];
if (!receipt || receipt.protocolSha256 !== freeze.protocolSha256 || !/^[a-f0-9]{40}$/.test(receipt.freezeCommit) || !Number.isFinite(Date.parse(receipt.githubCommitTimestamp)) || receipt.commitUrl !== `https://github.com/momenmaaly/wora-agent-os/commit/${receipt.freezeCommit}` || JSON.stringify(receipt.sourceDigests) !== JSON.stringify(sourceDigests)) throw new Error('Mission 6 freeze receipt is missing or invalid');
const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const currentHead = execFileSync('git', ['-C', repositoryRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
execFileSync('git', ['-C', repositoryRoot, 'merge-base', '--is-ancestor', receipt.freezeCommit, currentHead], { stdio: 'ignore' });
if (execFileSync('git', ['-C', repositoryRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim()) throw new Error('Confirmation requires a clean worktree after the freeze receipt has been published');
if (sha(protocolPath) !== freeze.protocolSha256) throw new Error('Frozen Mission 6 confirmation protocol SHA-256 mismatch');
for (const [name, digest] of Object.entries(sourceDigests)) if (freeze.codeSha256[name] !== digest || protocol.sourceDigests[name] !== digest) throw new Error(`Frozen Mission 6 code fingerprint mismatch: ${name}`);
if (protocol.developmentSeeds.length !== 12 || protocol.evaluationSeeds.length !== 12 || new Set([...protocol.developmentSeeds, ...protocol.evaluationSeeds]).size !== 24) throw new Error('Mission 6 protocol seed design invalid or overlapping');
if (protocol.evaluationSeeds.some(seed => Object.values(protocol.excludedSeedSets).flat().includes(seed))) throw new Error('Mission 6 confirmation seed overlaps disclosed historical seeds');
if (protocol.design.families.length !== 8 || new Set(protocol.design.families).size !== 8) throw new Error('Mission 6 protocol family design invalid');
const apiRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const out = fileURLToPath(new URL('../../docs/causal/confirmation/mission6-confirmation.json', import.meta.url));
if (resolve(process.cwd()) !== apiRoot) throw new Error(`Run Mission 6 confirmation from ${apiRoot}`);
if (existsSync(out)) throw new Error(`Refusing to overwrite existing confirmation artifact: ${out}`);
const rows = protocol.design.families.flatMap(family => protocol.evaluationSeeds.map(seed => ({ ...representationForSeed(seed, family), seed, family })));
const by = (r: typeof rows[number], arm: string) => r.arms.find(a => a.arm === arm)!;
const supportedFamilies: RepFamily[] = ['identity-control','permuted-scaled','orthogonal-mix','triangular-mix','tall-mix'];
const unsupportedFamilies: RepFamily[] = ['rank-deficient','gaussian-mix','nonlinear-mix'];
const penalty = 25;
const score = (r: typeof rows[number], arm: string) => by(r, arm).shd ?? (supportedFamilies.includes(r.family) ? penalty : null);
const mean = (xs: number[]) => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : 0;
function logGamma(z:number):number{const c=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];if(z<.5)return Math.log(Math.PI)-Math.log(Math.sin(Math.PI*z))-logGamma(1-z);const q=z-1;let x=.9999999999998099;for(let i=0;i<c.length;i++)x+=c[i]!/(q+i+1);const t=q+c.length-.5;return .5*Math.log(2*Math.PI)+(q+.5)*Math.log(t)-t+Math.log(x);}
function betaCF(a:number,b:number,x:number):number{let c=1,d=1-(a+b)*x/(a+1);if(Math.abs(d)<1e-300)d=1e-300;d=1/d;let h=d;for(let m=1;m<=300;m++){const m2=2*m;let aa=m*(b-m)*x/((a+m2-1)*(a+m2));d=1+aa*d;if(Math.abs(d)<1e-300)d=1e-300;c=1+aa/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;h*=d*c;aa=-(a+m)*(a+b+m)*x/((a+m2)*(a+m2+1));d=1+aa*d;if(Math.abs(d)<1e-300)d=1e-300;c=1+aa/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;const del=d*c;h*=del;if(Math.abs(del-1)<3e-14)break;}return h;}
function tProb(t:number,df:number):number{const x=df/(df+t*t),a=df/2,b=.5,front=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log1p(-x));return x<(a+1)/(a+b+2)?front*betaCF(a,b,x)/a:1-front*betaCF(b,a,1-x)/b;}
function binomialP(w:number,l:number):number{const n=w+l;let c=1,s=0;for(let k=0;k<=Math.min(w,l);k++){if(k)c=c*(n-k+1)/k;s+=c;}return n?Math.min(1,2*s/2**n):1;}
const orth=rows.filter(r=>r.family==='orthogonal-mix');
const diffs=orth.map(r=>score(r,'observed')!-score(r,'recovered')!);
const gain=mean(diffs),variance=diffs.reduce((s,x)=>s+(x-gain)**2,0)/Math.max(1,diffs.length-1),t=gain/Math.sqrt(Math.max(variance,1e-12)/Math.max(1,diffs.length)),p=tProb(t,diffs.length-1);
const wins=diffs.filter(x=>x>1e-9).length,losses=diffs.filter(x=>x< -1e-9).length,signP=binomialP(wins,losses);
const supported=rows.filter(r=>supportedFamilies.includes(r.family));
const gap=mean(supported.map(r=>(score(r,'recovered')??penalty)-(score(r,'true')??penalty)));
const countError=mean(supported.map(r=>by(r,'recovered').countError));
const lagError=mean(supported.map(r=>score(r,'recovered')??penalty));
const identity=rows.filter(r=>r.family==='identity-control'),idDiff=identity.map(r=>Math.abs((score(r,'recovered')??0)-(score(r,'true')??0))),idMean=mean(idDiff),idExact=identity.filter(r=>by(r,'recovered').count===r.trueCount).length;
const refusal=unsupportedFamilies.map(f=>{const group=rows.filter(r=>r.family===f),refused=group.filter(r=>!r.supported).length;return{family:f,refused,seeds:group.length,wrongGraphs:group.length-refused};});
const exactCounts=supportedFamilies.map(f=>({family:f,countExact:rows.filter(r=>r.family===f&&by(r,'recovered').count===r.trueCount).length,seeds:protocol.evaluationSeeds.length}));
const replay=representationForSeed(protocol.evaluationSeeds[0]!,protocol.design.families[0]!);
const original=rows.find(r=>r.seed===protocol.evaluationSeeds[0]&&r.family===protocol.design.families[0]);
const projection=(r:any)=>({family:r.family,seed:r.seed,supported:r.supported,recoveryKind:r.recoveryKind,refusalReason:r.refusalReason,arms:r.arms.map((a:any)=>({arm:a.arm,shd:a.shd,count:a.count,countError:a.countError,lagError:a.lagError,supported:a.supported,scored:a.scored}))});
const replayMatches=Boolean(original&&JSON.stringify(projection(replay))===JSON.stringify(projection(original)));
const checks=[
{id:'exact-confirmation-design',passed:protocol.evaluationSeeds.length===12&&protocol.design.families.length===8,evidence:`${protocol.evaluationSeeds.length} new confirmation seeds × ${protocol.design.families.length} families`},
{id:'primary-orthogonal-paired-t',passed:diffs.length===12&&gain>=1&&p<.05,evidence:`recovered ${mean(orth.map(r=>score(r,'recovered')!)).toFixed(3)} vs observed ${mean(orth.map(r=>score(r,'observed')!)).toFixed(3)}; gain=${gain.toFixed(6)}, t(${diffs.length-1})=${t.toFixed(6)}, p=${p.toExponential(8)}, n=${diffs.length}`},
{id:'secondary-sign-test',passed:true,evidence:`reported, not decisive: ${wins}W/${losses}L, exact two-sided p=${signP.toFixed(8)}`},
{id:'gap-to-true',passed:gap<=1.5,evidence:`mean supported-family SHD gap=${gap.toFixed(6)} (maximum 1.5)`},
{id:'variable-count',passed:Number.isFinite(countError)&&exactCounts.every(x=>x.countExact>=8),evidence:`mean count error=${countError.toFixed(6)}; exact counts ${exactCounts.map(x=>`${x.family}=${x.countExact}/12`).join(', ')}`},
{id:'lag-edge-error',passed:Number.isFinite(lagError),evidence:`mean recovered lag-edge SHD=${lagError.toFixed(6)}`},
{id:'identity-falsifier',passed:idMean<=.25&&idExact>=10,evidence:`mean absolute gap=${idMean.toFixed(6)}; exact count=${idExact}/12`},
...refusal.map(x=>({id:`refusal-${x.family}`,passed:x.refused>=10&&x.wrongGraphs===0,evidence:`${x.refused}/${x.seeds} refused; ${x.wrongGraphs} confident graph(s)`})),
{id:'deterministic-replay',passed:replayMatches,evidence:replayMatches?`seed ${protocol.evaluationSeeds[0]}/${protocol.design.families[0]} replayed identically`:'replay mismatch'},
];
const result={protocolId:protocol.protocolId,protocolSha256:freeze.protocolSha256,sourceDigests,createdAt:new Date().toISOString(),seeds:protocol.evaluationSeeds,families:protocol.design.families,rows,summary:{primary:{meanGain:gain,t,df:diffs.length-1,p,wins,losses,ties:diffs.length-wins-losses,signP},gapToTrue:gap,countError,lagError,identity:{meanAbsDiff:idMean,exactCountSeeds:idExact},perFamily:protocol.design.families.map(f=>{const rs=rows.filter(r=>r.family===f);return{family:f,recoveredShd:mean(rs.map(r=>score(r,'recovered')).filter((x):x is number=>x!==null)),observedShd:mean(rs.map(r=>score(r,'observed')).filter((x):x is number=>x!==null)),countExact:rs.filter(r=>by(r,'recovered').count===r.trueCount).length,refusalRate:mean(rs.map(r=>Number(!r.supported)))}}),refusal},checks,accepted:checks.every(x=>x.passed)};
writeFileSync(out,`${JSON.stringify(result,null,2)}\n`,{flag:'wx'});for(const c of checks)console.log(`[${c.passed?'PASS':'FAIL'}] ${c.id}: ${c.evidence}`);console.log(`Mission 6 independent-seed confirmation: ${result.accepted?'ACCEPTED':'NOT ACCEPTED'}; wrote ${out}`);process.exitCode=result.accepted?0:1;
