// Sprint Day 5 transfer T0-T3 runner, v2 redesigned rerun. See
// PREREG-V2.md (sha256 27911ff8..., frozen before v2 changes/data;
// v1 PREREG.md fb7d818b... and its G3 hard-gate failure preserved,
// never reinterpreted; v1 results.json/EVIDENCE.md/run.log in this
// directory are left unchanged, v2 writes results-v2.json /
// EVIDENCE-V2.md / run-v2.log). Registered v2 changes only: seed
// domain wora-sprint-day5-transfer-v2 everywhere (incl. auxiliary
// streams), degenerate constant-truth exclusion in generator.mjs,
// counted-evaluation envelope 6,000,000,000. Gate figures print
// before arm accuracy. Hard-gate failure: results written with the
// gate failure, no arm scores emitted, nonzero exit.
//
// Arms run in worker child processes (this file re-spawned with
// --worker; held-out answers never enter a worker: a worker receives
// training examples, held-out direct inputs only as acceptance-B
// probe exclusions, and a truth descriptor solely to wire the
// counted clean-truth oracle callback; learner arms receive
// examples + oracle callback only). Scoring is parent-side.
//
// Acceptance B is imported from the actual runtime module path
// ../../api-server/src/os/substrate-learning.ts (node type
// stripping), not a copy. In staging, that file and substrate.ts are
// copied from runtime-learning-staging mirroring the repo layout so
// the import path matches the repo; noted in EVIDENCE.md.
//
// Counting convention copied from functional-coverage lib.mjs:
// nativeDiscovery evaluations include 429-library setup evaluations
// in every call and count n examples per candidate combination.
// Per-task-stage cap 4,000,000 evaluations: budget_exhausted is an
// abstention outcome, counted and reported (gate G4).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, arch } from 'node:os';
import { pathToFileURL } from 'node:url';
import {
  buildLibrary, nativeDiscovery, suppliedExhaustive, certifyNotInG0,
  libraryRepresentability, libraryFromRenders, extractRenders,
  adjustCardinality, randomLibraryRenders, wilson, predictTerms,
  predictG0, evalNode, emptyMode, retrievalOnly, memorizationNN,
  CANONICAL_RENDERS, ACQUISITION_FIXED_COST_EVALUATIONS,
} from './lib.mjs';
import {
  SEED_DOMAIN, G0_FAMILIES, OOG_FAMILIES, DISCOVERY_FAMILIES,
  deriveSeed, generateAllTasks, generateWrongLibAcquisition,
  shuffledExamples, truthFnFromDescriptor,
} from './generator.mjs';
import { induceProgramAcceptanceB } from '../../api-server/src/os/substrate-learning.ts';

export const STAGE_EVAL_CAP = 4_000_000;
export const STAGE_WALL_CAP_MS = 120_000;
export const ENVELOPE_EVALUATIONS = 6_000_000_000;
export const WALL_CAP_MS_TOTAL = 4 * 60 * 60 * 1000;
const REUSE_OPTS = { beamWidth: 64, maxDepth: 7, evalCap: STAGE_EVAL_CAP, wallCapMs: STAGE_WALL_CAP_MS };
const DISCOVERY_OPTS = { beamWidth: 32, maxDepth: 5, evalCap: STAGE_EVAL_CAP, wallCapMs: STAGE_WALL_CAP_MS };

// ---------------- worker-side pipeline ----------------
function stageSummary(r) {
  return {
    status: r.status, abstain: r.abstain, program: r.program ?? null,
    evaluations: r.evaluations, wallMs: r.wallMs,
    exactFitsInBeam: r.exactFitsInBeam ?? null,
    exactFitsFoundAtDepth: r.exactFitsFoundAtDepth ?? null,
    librarySize: r.librarySize ?? null,
  };
}

export function runAcceptance(examples, oracle, excludedInputs) {
  const probeInputs = [];
  let oracleCalls = 0;
  const countingOracle = (x, z) => {
    oracleCalls += 1;
    probeInputs.push({ x, z });
    return oracle(x, z);
  };
  const t0 = performance.now();
  const r = induceProgramAcceptanceB(examples, countingOracle, excludedInputs);
  const wallMs = performance.now() - t0;
  if (oracleCalls !== r.oracleQueries) {
    throw new Error(`oracle count mismatch ${oracleCalls} vs ${r.oracleQueries}`);
  }
  return {
    path: r.path, finalAccept: r.finalAccept,
    signatureGradedAccept: r.signatureGradedAccept,
    status: r.status, program: r.program,
    meanAbsError: r.meanAbsError, totalAbsError: r.totalAbsError,
    signatureMargin: r.signatureMargin,
    distinctExactSignatures: r.distinctExactSignatures,
    evaluations: r.activeEvaluations, stage1Evaluations: r.evaluations,
    oracleQueries: r.oracleQueries, probeInputs, wallMs,
    probeMeanAbsError: r.probeMeanAbsError,
    acceptedProgramChanged: r.acceptedProgramChanged ?? false,
  };
}

/** Full pipeline: acceptance B -> (library reuse) -> discovery.
 *  useLibrary=false is the from-scratch arm. */
export function runPipeline(examples, oracle, excludedInputs, { useLibrary = true } = {}) {
  const t0 = performance.now();
  const acceptance = runAcceptance(examples, oracle, excludedInputs);
  const stages = { acceptance, reuse: null, discovery: null };
  let mechanism = 'abstain';
  let predict = { kind: 'const', value: 0 };
  let program = null;
  let status = 'abstain';
  if (acceptance.finalAccept) {
    mechanism = 'acceptance';
    status = 'exact';
    program = acceptance.program;
    predict = { kind: 'g0', program: acceptance.program };
  } else {
    if (useLibrary) {
      const reuse = nativeDiscovery(
        examples, libraryFromRenders(CANONICAL_RENDERS), REUSE_OPTS);
      stages.reuse = stageSummary(reuse);
      if (!reuse.abstain) {
        mechanism = 'reuse'; status = reuse.status;
        program = reuse.program;
        predict = { kind: 'terms', terms: reuse.program };
      }
    }
    if (mechanism === 'abstain') {
      const discovery = nativeDiscovery(examples, null, DISCOVERY_OPTS);
      stages.discovery = stageSummary(discovery);
      if (!discovery.abstain) {
        mechanism = 'discovery'; status = discovery.status;
        program = discovery.program;
        predict = { kind: 'terms', terms: discovery.program };
      } else {
        status = discovery.status;
      }
    }
  }
  const accepted = mechanism !== 'abstain';
  return {
    status, accepted, abstain: !accepted, mechanism, program, predict,
    stages,
    evaluations: acceptance.evaluations
      + (stages.reuse?.evaluations ?? 0)
      + (stages.discovery?.evaluations ?? 0),
    oracleQueries: acceptance.oracleQueries,
    wallMs: performance.now() - t0,
    rssAfterBytes: process.memoryUsage().rss,
  };
}

export function runReuseOnly(examples, renders, opts = REUSE_OPTS) {
  const t0 = performance.now();
  const r = nativeDiscovery(examples, libraryFromRenders(renders), opts);
  const accepted = !r.abstain;
  return {
    status: r.status, accepted, abstain: r.abstain,
    mechanism: accepted ? 'reuse' : 'abstain',
    program: r.program,
    predict: accepted ? { kind: 'terms', terms: r.program } : { kind: 'const', value: 0 },
    stages: { acceptance: null, reuse: stageSummary(r), discovery: null },
    evaluations: r.evaluations, oracleQueries: 0,
    wallMs: performance.now() - t0,
    rssAfterBytes: process.memoryUsage().rss,
  };
}

function runSupplied(examples) {
  const t0 = performance.now();
  const r = suppliedExhaustive(examples);
  const accepted = !r.abstain;
  return {
    status: r.status, accepted, abstain: r.abstain,
    mechanism: accepted ? 'supplied' : 'abstain',
    program: r.program, bestProgram: r.program,
    totalAbsError: r.totalAbsError, exactFitCount: r.exactFitCount,
    candidatesConsidered: r.candidatesConsidered,
    predict: accepted ? { kind: 'g0', program: r.program } : { kind: 'const', value: 0 },
    stages: {
      acceptance: null, reuse: null, discovery: null,
      supplied: {
        status: r.status, evaluations: r.evaluations, wallMs: r.wallMs,
        candidatesConsidered: r.candidatesConsidered,
        exactFitCount: r.exactFitCount, totalAbsError: r.totalAbsError,
      },
    },
    evaluations: r.evaluations, oracleQueries: 0,
    wallMs: performance.now() - t0,
    rssAfterBytes: process.memoryUsage().rss,
  };
}

function runTaskJob(job) {
  const { task, wrongRenders, randomRenders } = job;
  const oracle = truthFnFromDescriptor(task.descriptor);
  const excludedInputs = task.heldoutDirectInputs;
  const arms = {};
  arms.full = runPipeline(task.training, oracle, excludedInputs, { useLibrary: true });
  arms.from_scratch = runPipeline(task.training, oracle, excludedInputs, { useLibrary: false });
  arms.reuse_only = runReuseOnly(task.training, CANONICAL_RENDERS);
  arms.shuffled = runPipeline(task.shuffledTraining, oracle, excludedInputs, { useLibrary: true });
  arms.supplied = runSupplied(task.training);
  if (task.tier === 't1') {
    const oracleRenders = [...new Set([
      ...task.truthTerms.map((t) => t.render), 'x', 'z', '1',
    ])].sort();
    arms.supplied_oracle = runReuseOnly(task.training, oracleRenders);
    arms.supplied_oracle.oracleRenders = oracleRenders;
    arms.wrong_library = runReuseOnly(task.training, wrongRenders);
    arms.random_library = runReuseOnly(task.training, randomRenders);
    arms.depth5_reuse = runReuseOnly(task.training, CANONICAL_RENDERS,
      { ...REUSE_OPTS, maxDepth: 5 });
  }
  return { arms, peakRssBytes: process.resourceUsage().maxRSS * 1024 };
}

function runWorkerJob(job) {
  const t0 = performance.now();
  let out;
  if (job.kind === 'task') {
    out = runTaskJob(job);
  } else if (job.kind === 'certify') {
    const fn = truthFnFromDescriptor(job.descriptor);
    const cert = certifyNotInG0(fn);
    const repr = libraryRepresentability(fn);
    out = {
      cert: {
        programsEnumerated: cert.programsEnumerated,
        witnessPoints: cert.witnessPoints,
        matchingPrograms: cert.matchingPrograms,
        minMaxAbsDiff: cert.minMaxAbsDiff,
        evaluations: cert.evaluations, wallMs: cert.wallMs, pass: cert.pass,
      },
      libraryRepresentability: {
        representable: repr.representable, terms: repr.terms,
        subsetsChecked: repr.subsetsChecked,
        evaluations: repr.evaluations, wallMs: repr.wallMs,
      },
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
    };
  } else if (job.kind === 'wrong-construction') {
    const r = nativeDiscovery(job.examples, null, DISCOVERY_OPTS);
    out = {
      ...stageSummary(r),
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
    };
  } else if (job.kind === 'reload') {
    // Signature-verify serialized renders against expected renders in
    // this fresh process (functional-coverage storage pattern).
    const { terms } = buildLibrary();
    const byRender = new Map(terms.map((t) => [t.render, t]));
    let evaluations = 0;
    let verified = true;
    let renders = null;
    try {
      renders = JSON.parse(job.serialized).renders;
      if (!Array.isArray(renders) || renders.length !== job.expectedRenders.length) {
        verified = false;
      } else {
        for (let idx = 0; idx < renders.length && verified; idx += 1) {
          const node = byRender.get(renders[idx])?.node;
          const expectedNode = byRender.get(job.expectedRenders[idx])?.node;
          if (!node || !expectedNode) { verified = false; break; }
          for (let x = -12; x <= 12 && verified; x += 1) {
            for (let z = -12; z <= 12; z += 1) {
              evaluations += 2;
              if (evalNode(node, x, z) !== evalNode(expectedNode, x, z)) {
                verified = false; break;
              }
            }
          }
        }
      }
    } catch { verified = false; }
    out = { verified, renders, evaluations };
  } else {
    throw new Error(`unknown job kind ${job.kind}`);
  }
  out.jobWallMs = performance.now() - t0;
  return out;
}

if (process.argv.includes('--worker')) {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line.trim()) continue;
      const job = JSON.parse(line);
      try {
        const result = runWorkerJob(job);
        process.stdout.write(`${JSON.stringify({ jobId: job.jobId, ok: true, result })}\n`);
      } catch (err) {
        process.stdout.write(`${JSON.stringify({
          jobId: job.jobId, ok: false, error: String(err?.stack ?? err),
        })}\n`);
      }
    }
  });
}

// ---------------- parent ----------------
class WorkerPool {
  constructor(size) {
    this.workers = [];
    this.queue = [];
    this.nextId = 1;
    for (let i = 0; i < size; i += 1) {
      const child = spawn(process.execPath,
        [new URL('./run.mjs', import.meta.url).pathname, '--worker'],
        { stdio: ['pipe', 'pipe', 'inherit'] });
      const worker = { child, busy: false, pending: null, buffer: '' };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        worker.buffer += chunk;
        let nl;
        while ((nl = worker.buffer.indexOf('\n')) >= 0) {
          const line = worker.buffer.slice(0, nl);
          worker.buffer = worker.buffer.slice(nl + 1);
          if (!line.trim()) continue;
          const msg = JSON.parse(line);
          const pending = worker.pending;
          worker.pending = null;
          worker.busy = false;
          if (msg.ok) pending.resolve(msg.result);
          else pending.reject(new Error(`worker job failed: ${msg.error}`));
          this.pump();
        }
      });
      child.on('exit', (code) => {
        if (worker.pending) {
          worker.pending.reject(new Error(`worker exited code=${code}`));
          worker.pending = null;
        }
      });
      this.workers.push(worker);
    }
  }

  pump() {
    for (const worker of this.workers) {
      if (worker.busy || this.queue.length === 0) continue;
      const item = this.queue.shift();
      worker.busy = true;
      worker.pending = item;
      worker.child.stdin.write(`${JSON.stringify({ jobId: this.nextId++, ...item.job })}\n`);
    }
  }

  run(job) {
    return new Promise((resolve, reject) => {
      this.queue.push({ job, resolve, reject });
      this.pump();
    });
  }

  async runAll(jobs, onDone = null) {
    let done = 0;
    const results = await Promise.all(jobs.map(async (job) => {
      const r = await this.run(job);
      done += 1;
      if (onDone) onDone(done, jobs.length);
      return r;
    }));
    return results;
  }

  close() {
    for (const w of this.workers) w.child.stdin.end();
  }
}

function predictFn(arm, training) {
  const p = arm.predict;
  if (p.kind === 'const') return () => p.value;
  if (p.kind === 'g0') return (x, z) => predictG0(p.program, x, z);
  if (p.kind === 'terms') {
    const nodes = p.terms.map((t) => ({
      node: libraryFromRenders([t.render])[0].node, coeff: t.coeff,
    }));
    return (x, z) => predictTerms(nodes, x, z);
  }
  if (p.kind === 'retrieval') return retrievalOnly(training).predict;
  if (p.kind === 'nn') return memorizationNN(training).predict;
  if (p.kind === 'mode') return () => p.value;
  throw new Error(`unknown predict kind ${p.kind}`);
}

function scoreArm(arm, task) {
  const predict = predictFn(arm, task.training);
  let correct = 0;
  const byKind = {};
  let predictCalls = 0;
  const counted = (x, z) => { predictCalls += 1; return predict(x, z); };
  for (const h of task.heldout) {
    let pred;
    if (h.kind === 'composition') pred = counted(counted(h.x, h.z), h.w);
    else if (h.kind === 'aggregation') pred = counted(h.x, h.z) + counted(h.z, h.w);
    else pred = counted(h.x, h.z);
    byKind[h.kind] ??= { correct: 0, total: 0 };
    byKind[h.kind].total += 1;
    if (pred === h.y) { correct += 1; byKind[h.kind].correct += 1; }
  }
  const threshold = task.tier === 't3b' ? 38 : 40;
  const solved = arm.accepted === true && correct >= threshold;
  const fn = truthFnFromDescriptor(task.descriptor);
  let gridAgreement961 = null;
  if (arm.accepted) {
    gridAgreement961 = 0;
    for (let x = -15; x <= 15; x += 1) {
      for (let z = -15; z <= 15; z += 1) {
        if (predict(x, z) === fn(x, z)) gridAgreement961 += 1;
      }
    }
  }
  let structuralRecovery = null;
  if (task.tier === 't1' && Array.isArray(arm.program)) {
    const key = (t) => `${t.render}|${t.coeff}`;
    const a = arm.program.map(key).sort();
    const b = task.truthTerms.map(key).sort();
    structuralRecovery = a.length === b.length && a.every((v, i) => v === b[i]);
  } else if ((task.tier === 't0' || task.tier === 't3b')
    && arm.program && !Array.isArray(arm.program)) {
    structuralRecovery = arm.program.family === task.descriptor.family
      && JSON.stringify(arm.program.params) === JSON.stringify(task.descriptor.params);
  }
  const yCounts = new Map();
  for (const h of task.heldout) yCounts.set(h.y, (yCounts.get(h.y) ?? 0) + 1);
  const modeShare = Math.max(...yCounts.values()) / task.heldout.length;
  return {
    ...arm,
    heldoutCorrect: correct, heldoutTotal: task.heldout.length, byKind,
    solved,
    falseAcceptance: arm.accepted === true && correct < threshold,
    gridAgreement961, structuralRecovery,
    excessOverMode: correct / task.heldout.length - modeShare,
    predictCalls,
  };
}

function parentArms(task) {
  const arms = {};
  {
    const t0 = performance.now();
    const r = retrievalOnly(task.training);
    arms.retrieval_only = {
      status: 'retrieval', accepted: false, abstain: null,
      mechanism: 'retrieval', program: null,
      predict: { kind: 'retrieval' },
      stages: { acceptance: null, reuse: null, discovery: null },
      evaluations: r.evaluations, oracleQueries: 0,
      wallMs: performance.now() - t0, rssAfterBytes: process.memoryUsage().rss,
    };
  }
  {
    const r = emptyMode(task.training);
    arms.empty = {
      status: r.status, accepted: false, abstain: false,
      mechanism: 'empty_mode', program: null, mode: r.mode,
      predict: { kind: 'mode', value: r.mode },
      stages: { acceptance: null, reuse: null, discovery: null },
      evaluations: r.evaluations, oracleQueries: 0,
      wallMs: r.wallMs, rssAfterBytes: process.memoryUsage().rss,
    };
  }
  {
    const t0 = performance.now();
    arms.memorization = {
      status: 'memorization', accepted: false, abstain: false,
      mechanism: 'memorization_nn', program: null,
      predict: { kind: 'nn' },
      stages: { acceptance: null, reuse: null, discovery: null },
      // evaluations filled after scoring: 36 lookups per predict call
      evaluations: null, oracleQueries: 0,
      wallMs: performance.now() - t0, rssAfterBytes: process.memoryUsage().rss,
    };
  }
  return arms;
}

const ARM_NAMES = ['full', 'from_scratch', 'reuse_only', 'retrieval_only',
  'shuffled', 'empty', 'supplied', 'memorization'];
const T1_ARM_NAMES = ['supplied_oracle', 'wrong_library', 'random_library', 'depth5_reuse'];
const TIERS = ['t0', 't1', 't2', 't3a', 't3b'];

function summarize(tasks, armNames) {
  const out = {};
  for (const tier of TIERS) {
    out[tier] = {};
    const tierTasks = tasks.filter((t) => t.tier === tier);
    for (const arm of armNames) {
      const rows = tierTasks.filter((t) => t.arms[arm]);
      if (rows.length === 0) continue;
      const solved = rows.filter((t) => t.arms[arm].solved).length;
      const success = tier === 't2'
        ? rows.filter((t) => t.arms[arm].solved || t.arms[arm].abstain === true).length
        : null;
      out[tier][arm] = {
        n: rows.length, solved, solvedWilson95: wilson(solved, rows.length),
        success, successWilson95: success === null ? null : wilson(success, rows.length),
        accepted: rows.filter((t) => t.arms[arm].accepted).length,
        abstained: rows.filter((t) => t.arms[arm].abstain === true).length,
        falseAcceptance: rows.filter((t) => t.arms[arm].falseAcceptance).length,
        heldoutCorrectTotal: rows.reduce((s, t) => s + t.arms[arm].heldoutCorrect, 0),
        heldoutTotal: rows.reduce((s, t) => s + t.arms[arm].heldoutTotal, 0),
        evaluations: rows.reduce((s, t) => s + t.arms[arm].evaluations, 0),
        oracleQueries: rows.reduce((s, t) => s + t.arms[arm].oracleQueries, 0),
        wallMs: rows.reduce((s, t) => s + t.arms[arm].wallMs, 0),
        budgetExhaustedStages: rows.reduce((s, t) => s + ['reuse', 'discovery']
          .filter((st) => t.arms[arm].stages[st]?.status === 'budget_exhausted').length, 0),
      };
    }
  }
  return out;
}

function summarizeByFamily(tasks, armNames) {
  const out = {};
  for (const tier of TIERS) {
    out[tier] = {};
    const families = [...new Set(tasks.filter((t) => t.tier === tier).map((t) => t.family))];
    for (const family of families) {
      out[tier][family] = {};
      const famTasks = tasks.filter((t) => t.tier === tier && t.family === family);
      for (const arm of armNames) {
        const rows = famTasks.filter((t) => t.arms[arm]);
        if (rows.length === 0) continue;
        const solved = rows.filter((t) => t.arms[arm].solved).length;
        const success = tier === 't2'
          ? rows.filter((t) => t.arms[arm].solved || t.arms[arm].abstain === true).length
          : null;
        out[tier][family][arm] = {
          n: rows.length, solved, solvedWilson95: wilson(solved, rows.length),
          success, successWilson95: success === null ? null : wilson(success, rows.length),
          falseAcceptance: rows.filter((t) => t.arms[arm].falseAcceptance).length,
          abstained: rows.filter((t) => t.arms[arm].abstain === true).length,
        };
      }
    }
  }
  return out;
}

function designTable(tasks) {
  const out = {};
  for (const tier of TIERS) {
    out[tier] = {};
    const families = [...new Set(tasks.filter((t) => t.tier === tier).map((t) => t.family))];
    for (const family of families) {
      const rows = tasks.filter((t) => t.tier === tier && t.family === family);
      const signatures = new Set();
      let degenerate = 0;
      let modeShareSum = 0;
      const paramDistributions = {};
      for (const t of rows) {
        const fn = truthFnFromDescriptor(t.descriptor);
        const vals = [];
        for (let x = -15; x <= 15; x += 1) {
          for (let z = -15; z <= 15; z += 1) vals.push(fn(x, z));
        }
        signatures.add(createHash('sha256').update(vals.join(',')).digest('hex'));
        if (new Set(vals).size === 1) degenerate += 1;
        const yCounts = new Map();
        for (const h of t.heldout) yCounts.set(h.y, (yCounts.get(h.y) ?? 0) + 1);
        modeShareSum += Math.max(...yCounts.values()) / t.heldout.length;
        const params = t.descriptor.params
          ?? [...t.descriptor.coeffs.flat(), t.descriptor.constant];
        params.forEach((v, i) => {
          paramDistributions[i] ??= {};
          paramDistributions[i][v] = (paramDistributions[i][v] ?? 0) + 1;
        });
      }
      out[tier][family] = {
        n: rows.length,
        distinctFunctions: signatures.size,
        excludedDegenerateDraws: rows.reduce(
          (sum, t) => sum + (t.excludedDraws ?? 0), 0),
        degenerateConstantFraction: degenerate / rows.length,
        meanHeldoutModeShare: modeShareSum / rows.length,
        paramDistributions,
      };
    }
  }
  return out;
}

function computeLabels(tasks, summary, byFamily, gates) {
  const labels = {};
  const criteria = {};
  // T0
  {
    const fams = G0_FAMILIES.map((f) => byFamily.t0[f].full);
    const perFamilyOk = fams.every((r) => r.solved >= Math.ceil((14 / 16) * r.n));
    const pooledOk = summary.t0.full.solved >= Math.ceil((60 / 64) * summary.t0.full.n);
    const falseAbstention = {};
    for (const f of G0_FAMILIES) {
      falseAbstention[f] = tasks.filter((t) => t.tier === 't0' && t.family === f
        && t.arms.full.abstain).length;
    }
    const faOk = Object.entries(falseAbstention)
      .every(([f, c]) => c <= Math.max(1, Math.floor(byFamily.t0[f].full.n / 16)));
    criteria.t0 = { perFamilyOk, pooledOk, falseAbstention, falseAbstentionOk: faOk };
    labels.t0 = perFamilyOk && pooledOk && faOk
      ? 'PARTIALLY VERIFIED scoped in-grammar generalization' : 'NOT VERIFIED';
  }
  // T1
  {
    const t1 = tasks.filter((t) => t.tier === 't1');
    const repr = t1.filter((t) => t.representable);
    const solvedOn = (arm, rows) => rows.filter((t) => t.arms[arm].solved).length;
    const fullRepr = solvedOn('full', repr);
    const first20 = repr.slice(0, 20);
    const first20Solved = solvedOn('full', first20);
    const unreprFA = t1.filter((t) => !t.representable && t.arms.full.falseAcceptance).length;
    criteria.t1 = {
      representable: repr.length,
      fullSolvedRepresentable: fullRepr,
      reuseOnlySolvedRepresentable: solvedOn('reuse_only', repr),
      fromScratchSolvedRepresentable: solvedOn('from_scratch', repr),
      fullGteReuseOnly: fullRepr >= solvedOn('reuse_only', repr),
      fullGteFromScratchPlus4: fullRepr >= solvedOn('from_scratch', repr) + 4,
      first20Representable: first20.length, first20Solved,
      first20Ok: first20Solved >= Math.ceil(0.8 * first20.length),
      rateOk: repr.length > 0 && fullRepr / repr.length >= 0.8,
      unrepresentableFalseAcceptance: unreprFA,
      exercisedOk: gates.G5.t1RepresentableOk && gates.G5.t1DifferingOk,
    };
    labels.t1 = criteria.t1.fullGteReuseOnly && criteria.t1.fullGteFromScratchPlus4
      && criteria.t1.first20Ok && criteria.t1.rateOk && unreprFA === 0
      && criteria.t1.exercisedOk
      ? 'PARTIALLY VERIFIED scoped compositional reuse' : 'NOT VERIFIED';
  }
  // T2
  {
    const perFamily = {};
    let perFamilyOk = true;
    let faOk = true;
    for (const f of OOG_FAMILIES) {
      const r = byFamily.t2[f].full;
      perFamily[f] = { success: r.success, n: r.n, falseAcceptance: r.falseAcceptance };
      if (r.success < Math.ceil((20 / 24) * r.n)) perFamilyOk = false;
      if (r.falseAcceptance > Math.max(1, Math.floor(r.n / 24))) faOk = false;
    }
    const pooledFA = summary.t2.full.falseAcceptance;
    const pooledOk = pooledFA <= 2;
    const stage1FA = tasks.filter((t) => t.tier === 't2'
      && t.arms.full.stages.acceptance.signatureGradedAccept).length;
    const vetoOk = gates.G5.t2Stage1FalseAcceptsOk && pooledFA < stage1FA;
    criteria.t2 = {
      perFamily, perFamilyOk, falseAcceptanceOk: faOk && pooledOk,
      pooledFalseAcceptance: pooledFA, stage1FalseAccepts: stage1FA,
      vetoSubclaimOk: vetoOk,
    };
    labels.t2 = perFamilyOk && faOk && pooledOk
      ? 'PARTIALLY VERIFIED scoped discovery/abstention' : 'NOT VERIFIED';
    labels.t2Veto = vetoOk
      ? 'PARTIALLY VERIFIED scoped acceptance-B veto' : 'NOT VERIFIED';
  }
  // T3a / T3b
  for (const tier of ['t3a', 't3b']) {
    const controls = ['retrieval_only', 'shuffled', 'empty']
      .map((a) => summary[tier][a].solved);
    const delta = summary[tier].full.solved - Math.max(...controls);
    const perFamilyDelta = {};
    let perFamilyOk = true;
    for (const f of G0_FAMILIES) {
      const famControls = ['retrieval_only', 'shuffled', 'empty']
        .map((a) => byFamily[tier][f][a].solved);
      perFamilyDelta[f] = byFamily[tier][f].full.solved - Math.max(...famControls);
      if (perFamilyDelta[f] < 0) perFamilyOk = false;
    }
    const rateT0 = summary.t0.full.solved / summary.t0.full.n;
    const rate = summary[tier].full.solved / summary[tier].full.n;
    criteria[tier] = {
      delta, deltaOk: delta >= 4, perFamilyDelta, perFamilyOk,
      fullRate: rate, t0Rate: rateT0, rateWithin015: Math.abs(rate - rateT0) <= 0.15,
    };
    labels[tier] = delta >= 4 && perFamilyOk && criteria[tier].rateWithin015
      ? `PARTIALLY VERIFIED scoped ${tier === 't3a' ? 'surface' : 'domain'} transfer`
      : 'NOT VERIFIED';
  }
  labels.t3c = 'NOT VERIFIED (NOT RUN, adapter-assisted/deferred)';
  labels.llmAssisted = 'NOT RUN (no-spending; never simulated)';
  labels.generalNativeLearning = 'NOT VERIFIED';
  return { labels, criteria };
}

function fmtWilson(w) { return `[${w[0].toFixed(3)}, ${w[1].toFixed(3)}]`; }

function buildEvidence(results) {
  const { provenance, gates, summaries, labels, criteria } = results;
  const lines = [];
  lines.push('# Sprint Day 5 — Generalization / transfer T0–T3 (evidence, v2 redesigned rerun)');
  lines.push('');
  lines.push(`Run id: ${provenance.runId}. Preregistration sha256 `
    + `\`${provenance.preregSha256}\` (${provenance.preregBytes} B), frozen before `
    + 'implementation/data. Seed formula: '
    + '`seed(kind,i) = uint32BE(SHA256("wora-sprint-day5-transfer-v2:" + kind + ":" + i))`. '
    + `Environment: node ${provenance.environment.node}, ${provenance.environment.platform}/`
    + `${provenance.environment.arch}, ${provenance.environment.cpus} cpus, `
    + `${provenance.workers} workers. Started ${provenance.startedAt}, `
    + `finished ${provenance.finishedAt}, wall ${(provenance.wallMs / 1000).toFixed(1)} s `
    + `(cap 4 h). Acceptance B imported from the actual runtime module path `
    + '`../../api-server/src/os/substrate-learning.ts`; in staging that file and '
    + '`substrate.ts` are copied from runtime-learning-staging mirroring the repo '
    + 'layout so the import path matches the repo. Branch (repo landing): '
    + '`research/transfer-day5` stacked on `integration/runtime-learning-day4`; '
    + 'integration decision CONSOLIDATE evidence, no merge to main, no activation. '
    + '`llm_assisted` NOT RUN (no-spending, never simulated). T3c NOT RUN '
    + '(adapter-assisted/deferred, excluded from native claim).');
  lines.push('');
  lines.push('V1 failure preserved, not reinterpreted: v1 (PREREG.md sha256 '
    + '`fb7d818be0971013af312cdf770f354d68243e0d9d5714fa86e364d797ba8f4e`, 256 tasks, '
    + 'wall 550.6 s, exit 1) failed hard gate G3 — shuffled solved T0 1 vs bound 0 — '
    + 'because task t0-35 gated params [-1,-1,1,5] is functionally constant '
    + '(f(x,z)=5 on Z^2), so shuffling was identity. No v1 arm scores were emitted '
    + 'or extracted; all v1 tier claims NOT VERIFIED. V1 artifacts '
    + '(results.json, EVIDENCE.md, run.log in this directory, and the preserved '
    + 'snapshot copy under transfer-day5-v1-staging/) are unchanged. Registered v2 '
    + 'changes only: fresh seed domain `wora-sprint-day5-transfer-v2` everywhere '
    + 'including auxiliary streams; degenerate constant-truth exclusion (truth '
    + 'constant on witness [-15,15]^2 redrawn within the same task stream, every '
    + 'tier including T1 compositions and T3 presented surfaces, excluded draws '
    + 'counted per family in the design-input table below); counted-evaluation '
    + 'envelope 6,000,000,000. Code changed between v1 and v2: generator.mjs '
    + '(seed domain + exclusion), run.mjs (seed domain, envelope, v2 output '
    + 'filenames, excluded-draw reporting), test.mjs (v2 domain + exclusion test), '
    + 'verify-v2.mjs (new; v1 verify.mjs unchanged). lib.mjs unchanged. '
    + 'The v1 snapshot copy preserves v1 code and results.');
  lines.push('');
  lines.push('Design-input table, excluded degenerate draws per tier/family '
    + '(degenerateConstantFraction must be 0 after exclusion):');
  for (const tier of TIERS) {
    for (const [family, d] of Object.entries(results.designTable[tier])) {
      lines.push(`- ${tier} ${family}: n=${d.n}, excludedDegenerateDraws=`
        + `${d.excludedDegenerateDraws}, distinctFunctions=${d.distinctFunctions}, `
        + `degenerateConstantFraction=${d.degenerateConstantFraction}, `
        + `meanHeldoutModeShare=${d.meanHeldoutModeShare.toFixed(4)}.`);
    }
  }
  lines.push('');
  lines.push('## Gates (printed before arm accuracy)');
  lines.push('');
  lines.push(`- G1 certificates: T2 G0 non-equivalence ${gates.G1.t2Certified}/${gates.G1.t2Total} `
    + `(0 matching of 45,969 G0 programs each on [-15,15]^2: ${gates.G1.t2ZeroMatching}/${gates.G1.t2Total}); `
    + `T1 representability certification computed ${gates.G1.t1Certified}/${gates.G1.t1Total} `
    + `(representable ${gates.G1.t1Representable}). ${gates.G1.pass ? 'PASS' : 'FAIL'}.`);
  lines.push(`- G2 leakage: acquisition/held-out direct-input overlap ${gates.G2.overlap}, `
    + `exact-key hits ${gates.G2.exactKeyHits}, probe inputs disjoint from acquisition and `
    + `held-out direct inputs (violations ${gates.G2.probeViolations}), seed formula `
    + `re-verified ${gates.G2.seedFormulaVerified}/${gates.G2.seedFormulaTotal} rows, `
    + `derived seeds distinct ${gates.G2.derivedSeedsDistinct}/${gates.G2.derivedSeedsTotal}, `
    + `library reload identical ${gates.G2.libraryReloadIdentical}, tamper rejected `
    + `${gates.G2.tamperRejected}. Composition/aggregation (x,z) pairs coinciding with `
    + `training inputs (descriptive, not direct held-out inputs): `
    + `${gates.G2.compositionAggregationTrainCoincidences}. ${gates.G2.pass ? 'PASS' : 'FAIL'}.`);
  lines.push(`- G3 degenerate rates: empty excess-over-mode pooled by tier `
    + `${JSON.stringify(gates.G3.emptyPooledExcess)}; shuffled pooled `
    + `${JSON.stringify(gates.G3.shuffledPooledExcess)}; per-family max empty `
    + `${gates.G3.emptyPerFamilyMax.toFixed(4)}, shuffled ${gates.G3.shuffledPerFamilyMax.toFixed(4)} `
    + `(bounds pooled <=0.025, per family <=0.05); shuffled solved by tier `
    + `${JSON.stringify(gates.G3.shuffledSolvedByTier)}; shuffled final false acceptance `
    + `on T2 ${gates.G3.shuffledFalseAcceptanceT2}. ${gates.G3.pass ? 'PASS' : 'FAIL'}.`);
  lines.push(`- G4 binding constraints: max oracle probes per acceptance-B call `
    + `${gates.G4.maxOracleProbes} (budget 8 + follow-up/ambiguity as implemented); `
    + `max reuse-stage evaluations ${gates.G4.maxReuseEvaluations}, max discovery-stage `
    + `evaluations ${gates.G4.maxDiscoveryEvaluations} (cap 4,000,000/task-stage; `
    + `budget-exhausted stages ${gates.G4.budgetExhaustedStages} — cap binds); `
    + `max stage wall ${gates.G4.maxStageWallMs.toFixed(0)} ms (cap 120,000 ms — `
    + `${gates.G4.wallCapBinds ? 'binds' : 'untested, never binds'}); library sizes `
    + `canonical ${gates.G4.canonicalLibrarySize}, discovery ${gates.G4.discoveryLibrarySize}; `
    + `total counted evaluations ${gates.G4.totalEvaluations} vs envelope `
    + `${ENVELOPE_EVALUATIONS} (${gates.G4.envelopeExceeded ? 'ENVELOPE EXCEEDED — reported, '
      + 'binding cap is wall per prereg section 1' : 'within envelope'}); `
    + `peak RSS ${gates.G4.peakRssBytes} B.`);
  lines.push(`- G5 exercised minima (claim gates): T1 representable `
    + `${gates.G5.t1Representable} (>=20: ${gates.G5.t1RepresentableOk}), `
    + `reuse-only vs from-scratch differing predictions ${gates.G5.t1Differing} `
    + `(>=8: ${gates.G5.t1DifferingOk}); T2 stage-1 false accepts `
    + `${gates.G5.t2Stage1FalseAccepts} (>=3 for veto sub-claim: `
    + `${gates.G5.t2Stage1FalseAcceptsOk}); T3a surface changed `
    + `${gates.G5.t3aSurfaceChanged}/${gates.G5.t3aTotal} (>=24: ${gates.G5.t3aOk}); `
    + `T0 extrapolation exercised per family ${JSON.stringify(gates.G5.t0ExtrapolationPerFamily)} `
    + `(>=8/family: ${gates.G5.t0Ok}).`);
  lines.push('');
  lines.push('## Arm results (exact counts; solved = accepted + held-out 40/40, T3b >=38/40)');
  for (const tier of TIERS) {
    lines.push('');
    lines.push(`### ${tier.toUpperCase()} (n=${summaries.byTierArm[tier].full.n}) — label: ${labels[tier]}`);
    lines.push('');
    lines.push('| arm | solved | Wilson95 | accepted | abstained | false acc | held-out correct | evaluations | oracle | wall s |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const [arm, r] of Object.entries(summaries.byTierArm[tier])) {
      const success = r.success === null ? '' : ` (success ${r.success}/${r.n})`;
      lines.push(`| ${arm} | ${r.solved}/${r.n}${success} | ${fmtWilson(r.solvedWilson95)} `
        + `| ${r.accepted} | ${r.abstained} | ${r.falseAcceptance} `
        + `| ${r.heldoutCorrectTotal}/${r.heldoutTotal} | ${r.evaluations} `
        + `| ${r.oracleQueries} | ${(r.wallMs / 1000).toFixed(1)} |`);
    }
    lines.push('');
    lines.push('Per family (full / from_scratch / reuse_only / shuffled solved; T2 success):');
    for (const [family, arms] of Object.entries(summaries.byTierFamilyArm[tier])) {
      const cell = (a) => (arms[a]
        ? `${arms[a].solved}/${arms[a].n}${arms[a].success === null ? '' : ` succ ${arms[a].success}/${arms[a].n}`}`
        : '-');
      lines.push(`- ${family}: full ${cell('full')}, from_scratch ${cell('from_scratch')}, `
        + `reuse_only ${cell('reuse_only')}, shuffled ${cell('shuffled')}, `
        + `supplied ${cell('supplied')}, full false acc ${arms.full.falseAcceptance}.`);
    }
  }
  lines.push('');
  lines.push('## Criteria and labels (frozen section 5)');
  lines.push('');
  lines.push(`- T0: ${labels.t0}. Criteria ${JSON.stringify(criteria.t0)}.`);
  lines.push(`- T1: ${labels.t1}. Criteria ${JSON.stringify(criteria.t1)}.`);
  lines.push(`- T2: ${labels.t2}; veto sub-claim: ${labels.t2Veto}. `
    + `Criteria ${JSON.stringify(criteria.t2)}. Mechanism attribution (full arm, T2): `
    + `${JSON.stringify(summaries.t2MechanismAttribution)}. Library-representable T2 tasks `
    + `${summaries.t2LibraryRepresentable} (attributed to reuse, not discovery). `
    + `Structural recovery / grid equivalence reported per task `
    + `(gridAgreement961, structuralRecovery) in results-v2.json.`);
  lines.push(`- T3a: ${labels.t3a}. Criteria ${JSON.stringify(criteria.t3a)}.`);
  lines.push(`- T3b: ${labels.t3b}. Criteria ${JSON.stringify(criteria.t3b)}.`);
  lines.push(`- T3c: ${labels.t3c}. llm_assisted: ${labels.llmAssisted}.`);
  lines.push(`- General native learning: ${labels.generalNativeLearning} `
    + '(one seed set; ceiling PARTIALLY VERIFIED scoped per tier). '
    + 'T0/T1 success is not general intelligence.');
  lines.push('');
  lines.push('## Four capabilities, infrastructure vs cognitive, native vs external');
  lines.push('');
  lines.push(`- Storage (infrastructure): canonical 11-term library serialized `
    + `${results.storage.bytes} B sha256 \`${results.storage.sha256}\`, fresh-process `
    + `reload identical ${results.storage.reloadIdentical}, tamper rejected `
    + `${results.storage.tamperRejected}. PARTIALLY VERIFIED scoped (infrastructure only).`);
  lines.push(`- Retrieval: retrieval-only arm solved by tier `
    + `${JSON.stringify(Object.fromEntries(TIERS.map((t) => [t, summaries.byTierArm[t].retrieval_only.solved])))} `
    + 'with exact-key hits 0 by construction; retrieval is not learning. NOT VERIFIED as learning.');
  lines.push(`- Acquisition: T2 full-arm mechanism attribution `
    + `${JSON.stringify(summaries.t2MechanismAttribution)}; discovery/reuse/acceptance `
    + 'reported separately above. Scoped label as T2 label.');
  lines.push('- Native learning (general): NOT VERIFIED. Native vs external: supplied '
    + '(designer G0 exhaustive) and supplied-oracle arms are external/designer '
    + 'contribution, never blended into native scores; acceptance B, library reuse, '
    + 'and discovery are the native pipeline under test. Infrastructure (storage, '
    + 'serialization, worker execution) reported separately from cognitive results.');
  lines.push('');
  lines.push('## Costs');
  lines.push('');
  lines.push(`- Carried acquisition fixed cost ${ACQUISITION_FIXED_COST_EVALUATIONS} evaluations `
    + `(PR #79, counted in full, not re-spent). Amortized: `
    + `${JSON.stringify(summaries.amortization)}.`);
  lines.push(`- Total counted evaluations ${gates.G4.totalEvaluations}; oracle queries total `
    + `${summaries.totalOracleQueries}; wall ${(provenance.wallMs / 1000).toFixed(1)} s `
    + `end-to-end including setup/screening/verification; peak RSS ${gates.G4.peakRssBytes} B. `
    + 'Evaluation counts descriptive; no efficiency claim beyond counted numbers.');
  lines.push(`- Wrong library (T1): ${JSON.stringify(results.wrongLibrary.renders)} `
    + `construction evaluations ${results.wrongLibrary.constructionEvaluations}. `
    + `Random library: ${JSON.stringify(results.randomLibrary.renders)}.`);
  lines.push('');
  lines.push('## Reproduction');
  lines.push('');
  lines.push('```');
  lines.push('node experiments/transfer-day5/test.mjs');
  lines.push('node experiments/transfer-day5/run.mjs --smoke --out /tmp/transfer-day5-smoke-v2.json');
  lines.push('node experiments/transfer-day5/run.mjs 2>&1 | tee experiments/transfer-day5/run-v2.log');
  lines.push('node experiments/transfer-day5/verify-v2.mjs');
  lines.push('```');
  lines.push('');
  lines.push('Negatives preserved as they fall; no threshold weakening after results. '
    + 'Per-task raw rows, stage breakdowns, probe inputs, and counted costs are in '
    + 'results-v2.json with provenance inside the artifact.');
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const smoke = args.includes('--smoke');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1]
    : new URL('./results-v2.json', import.meta.url).pathname;
  const workersIdx = args.indexOf('--workers');
  const workerCount = workersIdx >= 0 ? Number(args[workersIdx + 1]) : 4;
  const domain = smoke ? 'wora-sprint-day5-transfer-smoke-v2' : SEED_DOMAIN;
  const startedAt = new Date().toISOString();
  const runT0 = performance.now();
  const preregBytes = readFileSync(new URL('./PREREG-V2.md', import.meta.url));
  const preregSha256 = createHash('sha256').update(preregBytes).digest('hex');
  console.log(`transfer-day5 ${smoke ? 'SMOKE (disjoint seeds, not evidence)' : 'frozen run'} `
    + `started ${startedAt} prereg sha256 ${preregSha256}`);

  const { tasks, derivedSeeds, seedOf } = generateAllTasks({ domain, smoke });
  console.log(`generated ${tasks.length} tasks`);
  const design = designTable(tasks);

  // Auxiliary seeds (wrong/random library) via domain separation.
  const wrongAcqCount = smoke ? 4 : 8;
  const wrongJobs = [];
  for (let i = 0; i < wrongAcqCount; i += 1) {
    const family = DISCOVERY_FAMILIES[i % DISCOVERY_FAMILIES.length];
    const acqSeed = seedOf('wrong-lib', i);
    const shuffleSeed = seedOf('shuffle-wrong-lib', i);
    const acq = generateWrongLibAcquisition(acqSeed, family);
    wrongJobs.push({
      kind: 'wrong-construction',
      examples: shuffledExamples(acq.training, shuffleSeed),
    });
  }
  const wrongAdjustSeed = seedOf('wrong-lib', 100);
  const randomLibSeed = seedOf('random-lib', 0);

  const pool = new WorkerPool(workerCount);
  let peakRssBytes = process.memoryUsage().rss;
  try {
    // Storage: serialize canonical library, reload + tamper in fresh process.
    const serialized = JSON.stringify({ renders: CANONICAL_RENDERS });
    const reload = await pool.run({
      kind: 'reload', serialized, expectedRenders: CANONICAL_RENDERS,
    });
    const { terms: fullLibrary } = buildLibrary();
    const tamperReplacement = fullLibrary.map((t) => t.render)
      .find((r) => !CANONICAL_RENDERS.includes(r));
    const tamperedRenders = [...CANONICAL_RENDERS];
    const tamperIndex = tamperedRenders.findIndex((r) => !['x', 'z', '1'].includes(r));
    tamperedRenders[tamperIndex] = tamperReplacement;
    const tamper = await pool.run({
      kind: 'reload',
      serialized: JSON.stringify({ renders: tamperedRenders }),
      expectedRenders: CANONICAL_RENDERS,
    });
    const storage = {
      renders: CANONICAL_RENDERS, bytes: Buffer.byteLength(serialized),
      sha256: createHash('sha256').update(serialized).digest('hex'),
      reloadIdentical: reload.verified === true
        && JSON.stringify(reload.renders) === JSON.stringify(CANONICAL_RENDERS),
      reloadEvaluations: reload.evaluations,
      tamperRejected: tamper.verified === false,
      tamperIndex, tamperReplacement, tamperEvaluations: tamper.evaluations,
    };

    // Wrong / random libraries (equal cardinality 11).
    const wrongResults = await pool.runAll(wrongJobs);
    const wrongPrograms = wrongResults.map((r) => r.program);
    const wrongAdjusted = adjustCardinality(
      extractRenders(wrongPrograms), CANONICAL_RENDERS.length,
      CANONICAL_RENDERS, wrongAdjustSeed);
    const wrongLibrary = {
      renders: wrongAdjusted.renders, adjustAction: wrongAdjusted.action,
      constructionEvaluations: wrongResults.reduce((s, r) => s + r.evaluations, 0),
      constructionWallMs: wrongResults.reduce((s, r) => s + r.jobWallMs, 0),
      acquisitionTasks: wrongAcqCount,
    };
    const randomLibrary = {
      renders: randomLibraryRenders(CANONICAL_RENDERS.length, randomLibSeed),
    };
    console.log(`wrong library ${JSON.stringify(wrongLibrary.renders)} `
      + `random library ${JSON.stringify(randomLibrary.renders)}`);

    // T2 certificates + library representability (worker jobs).
    const t2Tasks = tasks.filter((t) => t.tier === 't2');
    const certResults = await pool.runAll(
      t2Tasks.map((t) => ({ kind: 'certify', descriptor: t.descriptor })),
      (done, total) => { if (done % 24 === 0) console.log(`certify ${done}/${total}`); });
    t2Tasks.forEach((t, i) => {
      t.certificate = certResults[i].cert;
      t.libraryRepresentability = certResults[i].libraryRepresentability;
      peakRssBytes = Math.max(peakRssBytes, certResults[i].peakRssBytes ?? 0);
    });

    // Pre-arm gates G1/G2 (+ G5 parts computable from truths).
    const t1Tasks = tasks.filter((t) => t.tier === 't1');
    const G1 = {
      t2Certified: t2Tasks.filter((t) => t.certificate.pass).length,
      t2Total: t2Tasks.length,
      t2ZeroMatching: t2Tasks.filter((t) => t.certificate.matchingPrograms === 0).length,
      t1Certified: t1Tasks.length,
      t1Total: t1Tasks.length,
      t1Representable: t1Tasks.filter((t) => t.representable).length,
    };
    G1.pass = G1.t2Certified === G1.t2Total && G1.t1Certified === G1.t1Total;

    let overlap = 0;
    let exactKeyHits = 0;
    let compAggCoincidences = 0;
    for (const t of tasks) {
      const trainKeys = new Set(t.training.map((e) => `${e.x},${e.z}`));
      for (const h of t.heldout) {
        const k = `${h.x},${h.z}`;
        if (h.kind === 'extrapolation' || h.kind === 'interpolation') {
          if (trainKeys.has(k)) { overlap += 1; exactKeyHits += 1; }
        } else if (trainKeys.has(k)) {
          compAggCoincidences += 1;
        }
      }
    }
    let seedFormulaVerified = 0;
    for (const t of tasks) {
      if (deriveSeed(t.seedKind, t.seedIndex, domain) === t.seed) seedFormulaVerified += 1;
    }
    const G2 = {
      overlap, exactKeyHits,
      compositionAggregationTrainCoincidences: compAggCoincidences,
      probeViolations: null, // filled after arms (probe inputs recorded)
      seedFormulaVerified, seedFormulaTotal: tasks.length,
      derivedSeedsDistinct: new Set(derivedSeeds.map((d) => d.seed)).size,
      derivedSeedsTotal: derivedSeeds.length,
      libraryReloadIdentical: storage.reloadIdentical,
      tamperRejected: storage.tamperRejected,
    };
    console.log(`G1 ${JSON.stringify(G1)}`);
    console.log(`G2 pre-arm ${JSON.stringify(G2)}`);
    if (!G1.pass || overlap !== 0 || exactKeyHits !== 0
      || seedFormulaVerified !== tasks.length
      || G2.derivedSeedsDistinct !== G2.derivedSeedsTotal
      || !storage.reloadIdentical || !storage.tamperRejected) {
      const results = {
        provenance: {
          runId: `transfer-day5-${startedAt}`, preregSha256,
          preregBytes: preregBytes.length, seedDomain: domain, smoke,
          startedAt, finishedAt: new Date().toISOString(),
        },
        designTable: design, gates: { G1, G2, hardPass: false },
        storage, wrongLibrary, randomLibrary, arms: null,
        gateFailure: 'hard gate failure before arms; no arm scores emitted',
      };
      writeFileSync(outPath, JSON.stringify(results, null, 2));
      console.error('HARD GATE FAILURE before arms; no arm scores emitted');
      process.exitCode = 1;
      return;
    }

    // Arm jobs.
    const taskJobs = tasks.map((t) => ({
      kind: 'task',
      task: {
        id: t.id, tier: t.tier, descriptor: t.descriptor,
        training: t.training, shuffledTraining: t.shuffledTraining,
        heldoutDirectInputs: t.heldout.map((h) => ({ x: h.x, z: h.z })),
        truthTerms: t.truthTerms ?? null,
      },
      wrongRenders: wrongLibrary.renders,
      randomRenders: randomLibrary.renders,
    }));
    const armResults = await pool.runAll(taskJobs,
      (done, total) => { if (done % 32 === 0) console.log(`arm jobs ${done}/${total}`); });
    tasks.forEach((t, i) => {
      peakRssBytes = Math.max(peakRssBytes, armResults[i].peakRssBytes ?? 0);
      const arms = { ...armResults[i].arms, ...parentArms(t) };
      t.arms = {};
      for (const [name, arm] of Object.entries(arms)) {
        t.arms[name] = scoreArm(arm, t);
      }
      t.arms.memorization.evaluations = t.arms.memorization.predictCalls * 36;
      if (t.tier === 't2') {
        const acc = t.arms.full.stages.acceptance;
        t.arms.no_probe = scoreArm({
          status: acc.signatureGradedAccept ? 'exact' : 'abstain',
          accepted: acc.signatureGradedAccept,
          abstain: !acc.signatureGradedAccept,
          mechanism: acc.signatureGradedAccept ? 'acceptance_stage1' : 'abstain',
          program: acc.signatureGradedAccept ? acc.program : null,
          predict: acc.signatureGradedAccept
            ? { kind: 'g0', program: acc.program } : { kind: 'const', value: 0 },
          stages: { acceptance: null, reuse: null, discovery: null },
          evaluations: 0, oracleQueries: 0, wallMs: 0,
          derivedFrom: 'full arm recorded stage-1 fields; no additional evaluations',
        }, t);
        t.arms.force_fit = scoreArm({
          status: 'force_fit', accepted: true, abstain: false,
          mechanism: 'supplied_force_fit',
          program: t.arms.supplied.bestProgram,
          predict: { kind: 'g0', program: t.arms.supplied.bestProgram },
          stages: { acceptance: null, reuse: null, discovery: null },
          evaluations: 0, oracleQueries: 0, wallMs: 0,
          derivedFrom: 'supplied arm best G0 program by training error; no additional evaluations',
        }, t);
      }
      // False abstention flags.
      const inGrammar = t.tier !== 't2'
        && (t.tier !== 't1' || t.representable);
      for (const arm of Object.values(t.arms)) {
        arm.falseAbstention = inGrammar && arm.abstain === true;
      }
    });

    // G2 probe disjointness from recorded probe inputs.
    let probeViolations = 0;
    let maxOracleProbes = 0;
    let maxReuseEvaluations = 0;
    let maxDiscoveryEvaluations = 0;
    let maxStageWallMs = 0;
    let budgetExhaustedStages = 0;
    for (const t of tasks) {
      const trainKeys = new Set(t.training.map((e) => `${e.x},${e.z}`));
      const heldKeys = new Set(t.heldout.map((h) => `${h.x},${h.z}`));
      for (const armName of ['full', 'from_scratch', 'shuffled']) {
        const acc = t.arms[armName].stages.acceptance;
        maxOracleProbes = Math.max(maxOracleProbes, acc.oracleQueries);
        maxStageWallMs = Math.max(maxStageWallMs, acc.wallMs);
        for (const p of acc.probeInputs) {
          const k = `${p.x},${p.z}`;
          if (trainKeys.has(k) || heldKeys.has(k)) probeViolations += 1;
        }
      }
      for (const arm of Object.values(t.arms)) {
        if (arm.stages.reuse) {
          maxReuseEvaluations = Math.max(maxReuseEvaluations, arm.stages.reuse.evaluations);
          maxStageWallMs = Math.max(maxStageWallMs, arm.stages.reuse.wallMs);
          if (arm.stages.reuse.status === 'budget_exhausted') budgetExhaustedStages += 1;
        }
        if (arm.stages.discovery) {
          maxDiscoveryEvaluations = Math.max(
            maxDiscoveryEvaluations, arm.stages.discovery.evaluations);
          maxStageWallMs = Math.max(maxStageWallMs, arm.stages.discovery.wallMs);
          if (arm.stages.discovery.status === 'budget_exhausted') budgetExhaustedStages += 1;
        }
      }
    }
    G2.probeViolations = probeViolations;
    G2.pass = G2.overlap === 0 && G2.exactKeyHits === 0 && probeViolations === 0
      && G2.seedFormulaVerified === G2.seedFormulaTotal
      && G2.derivedSeedsDistinct === G2.derivedSeedsTotal
      && G2.libraryReloadIdentical && G2.tamperRejected;

    // G3 degenerate rates.
    const excessStats = (armName) => {
      const pooled = {};
      let perFamilyMax = -Infinity;
      for (const tier of TIERS) {
        const rows = tasks.filter((t) => t.tier === tier);
        pooled[tier] = rows.reduce((s, t) => s + t.arms[armName].excessOverMode, 0) / rows.length;
        const families = [...new Set(rows.map((t) => t.family))];
        for (const f of families) {
          const famRows = rows.filter((t) => t.family === f);
          const mean = famRows.reduce((s, t) => s + t.arms[armName].excessOverMode, 0) / famRows.length;
          perFamilyMax = Math.max(perFamilyMax, mean);
        }
      }
      return { pooled, perFamilyMax };
    };
    const emptyExcess = excessStats('empty');
    const shuffledExcess = excessStats('shuffled');
    const shuffledSolvedByTier = Object.fromEntries(TIERS.map((tier) => [
      tier, tasks.filter((t) => t.tier === tier && t.arms.shuffled.solved).length,
    ]));
    const G3 = {
      emptyPooledExcess: emptyExcess.pooled,
      shuffledPooledExcess: shuffledExcess.pooled,
      emptyPerFamilyMax: emptyExcess.perFamilyMax,
      shuffledPerFamilyMax: shuffledExcess.perFamilyMax,
      shuffledSolvedByTier,
      shuffledFalseAcceptanceT2: tasks.filter(
        (t) => t.tier === 't2' && t.arms.shuffled.falseAcceptance).length,
    };
    G3.pass = Object.values(G3.emptyPooledExcess).every((v) => v <= 0.025)
      && Object.values(G3.shuffledPooledExcess).every((v) => v <= 0.025)
      && G3.emptyPerFamilyMax <= 0.05 && G3.shuffledPerFamilyMax <= 0.05
      && Object.values(shuffledSolvedByTier).every((v) => v === 0)
      && G3.shuffledFalseAcceptanceT2 === 0;

    const allArmNames = [...ARM_NAMES, ...T1_ARM_NAMES, 'no_probe', 'force_fit'];
    const byTierArm = summarize(tasks, allArmNames);
    const byTierFamilyArm = summarizeByFamily(tasks, allArmNames);
    const totalEvaluations = tasks.reduce((s, t) => s
      + Object.values(t.arms).reduce((a, arm) => a + arm.evaluations, 0), 0)
      + wrongLibrary.constructionEvaluations
      + t2Tasks.reduce((s, t) => s + t.certificate.evaluations
        + t.libraryRepresentability.evaluations, 0)
      + storage.reloadEvaluations + storage.tamperEvaluations;
    const G4 = {
      maxOracleProbes, maxReuseEvaluations, maxDiscoveryEvaluations,
      stageEvalCap: STAGE_EVAL_CAP, budgetExhaustedStages,
      maxStageWallMs, stageWallCapMs: STAGE_WALL_CAP_MS,
      wallCapBinds: maxStageWallMs >= STAGE_WALL_CAP_MS,
      canonicalLibrarySize: CANONICAL_RENDERS.length,
      discoveryLibrarySize: fullLibrary.length,
      totalEvaluations, envelopeEvaluations: ENVELOPE_EVALUATIONS,
      envelopeExceeded: totalEvaluations > ENVELOPE_EVALUATIONS,
      peakRssBytes,
    };

    // G5 exercised minima.
    let t1Differing = 0;
    for (const t of t1Tasks) {
      const pReuse = predictFn(t.arms.reuse_only, t.training);
      const pScratch = predictFn(t.arms.from_scratch, t.training);
      let differ = false;
      for (let x = -12; x <= 12 && !differ; x += 1) {
        for (let z = -12; z <= 12; z += 1) {
          if (pReuse(x, z) !== pScratch(x, z)) { differ = true; break; }
        }
      }
      if (differ) t1Differing += 1;
    }
    const t3aTasks = tasks.filter((t) => t.tier === 't3a');
    const t0ExtrapolationPerFamily = Object.fromEntries(G0_FAMILIES.map((f) => [
      f, tasks.filter((t) => t.tier === 't0' && t.family === f
        && t.heldout.some((h) => h.kind === 'extrapolation')).length,
    ]));
    const G5 = {
      t1Representable: G1.t1Representable,
      t1RepresentableOk: G1.t1Representable >= (smoke ? 1 : 20),
      t1Differing, t1DifferingOk: t1Differing >= (smoke ? 1 : 8),
      t2Stage1FalseAccepts: t2Tasks.filter(
        (t) => t.arms.full.stages.acceptance.signatureGradedAccept).length,
      t3aSurfaceChanged: t3aTasks.filter((t) => !t.surfaceIdentical).length,
      t3aTotal: t3aTasks.length,
      t0ExtrapolationPerFamily,
    };
    G5.t2Stage1FalseAcceptsOk = G5.t2Stage1FalseAccepts >= 3;
    G5.t3aOk = G5.t3aSurfaceChanged >= Math.ceil(0.75 * G5.t3aTotal);
    G5.t0Ok = Object.values(t0ExtrapolationPerFamily).every((v) => v >= (smoke ? 1 : 8));

    const gates = { G1, G2, G3, G4, G5, hardPass: G1.pass && G2.pass && G3.pass };
    console.log(`G2 ${JSON.stringify(G2)}`);
    console.log(`G3 ${JSON.stringify(G3)}`);
    console.log(`G4 ${JSON.stringify(G4)}`);
    console.log(`G5 ${JSON.stringify(G5)}`);
    console.log(`hard gates ${gates.hardPass ? 'PASS' : 'FAIL'}`);

    const { labels, criteria } = computeLabels(tasks, byTierArm, byTierFamilyArm, gates);

    // Mechanism attribution + amortization.
    const t2MechanismAttribution = {};
    for (const t of t2Tasks) {
      const m = t.arms.full.mechanism;
      t2MechanismAttribution[m] ??= { tasks: 0, solved: 0, success: 0, falseAcceptance: 0 };
      t2MechanismAttribution[m].tasks += 1;
      if (t.arms.full.solved) t2MechanismAttribution[m].solved += 1;
      if (t.arms.full.solved || t.arms.full.abstain) t2MechanismAttribution[m].success += 1;
      if (t.arms.full.falseAcceptance) t2MechanismAttribution[m].falseAcceptance += 1;
    }
    const savingT1 = t1Tasks.reduce((s, t) => s
      + t.arms.from_scratch.evaluations - t.arms.full.evaluations, 0);
    const savingAll = tasks.reduce((s, t) => s
      + t.arms.from_scratch.evaluations - t.arms.full.evaluations, 0);
    let cumulative = 0;
    let breakEvenT1Task = null;
    t1Tasks.forEach((t, i) => {
      cumulative += t.arms.from_scratch.evaluations - t.arms.full.evaluations;
      if (breakEvenT1Task === null
        && cumulative >= ACQUISITION_FIXED_COST_EVALUATIONS) breakEvenT1Task = i + 1;
    });
    const amortization = {
      carriedFixedCost: ACQUISITION_FIXED_COST_EVALUATIONS,
      perT1Task: ACQUISITION_FIXED_COST_EVALUATIONS / t1Tasks.length,
      perAllTasks: ACQUISITION_FIXED_COST_EVALUATIONS / tasks.length,
      savingFromScratchMinusFullT1: savingT1,
      savingFromScratchMinusFullAllTiers: savingAll,
      breakEvenWithinT1AtTask: breakEvenT1Task,
    };

    const finishedAt = new Date().toISOString();
    const wallMs = performance.now() - runT0;
    const results = {
      provenance: {
        runId: `transfer-day5-${startedAt}`,
        preregSha256, preregBytes: preregBytes.length,
        preregFile: 'PREREG-V2.md',
        v1PreregSha256: 'fb7d818be0971013af312cdf770f354d68243e0d9d5714fa86e364d797ba8f4e',
        v1Outcome: 'hard gate G3 FAILED (shuffled solved T0 1 vs bound 0; degenerate constant gated truth t0-35); no v1 arm scores emitted or extracted; v1 tier claims NOT VERIFIED; preserved, not reinterpreted',
        registeredV2Changes: [
          'seed domain wora-sprint-day5-transfer-v2 everywhere incl auxiliary streams',
          'degenerate constant-truth exclusion on witness [-15,15]^2, redraw within same task stream, every tier incl T1 compositions and T3 presented surfaces, excluded draws counted per family',
          'counted-evaluation envelope 6000000000',
        ],
        seedFormula: 'seed(kind,i) = uint32BE(SHA256("wora-sprint-day5-transfer-v2:" + kind + ":" + i))',
        seedDomain: domain, smoke,
        branch: 'research/transfer-day5 (stacked on integration/runtime-learning-day4)',
        branchBase: 'integration/runtime-learning-day4 (Day-4 prereg f6152c8 on PR #74 head 9f75261)',
        acceptanceBImport: '../../api-server/src/os/substrate-learning.ts (actual runtime module; staging copy mirrors repo layout)',
        environment: {
          node: process.version, platform: platform(), arch: arch(),
          cpus: cpus().length,
        },
        workers: workerCount, startedAt, finishedAt, wallMs,
        wallCapMs: WALL_CAP_MS_TOTAL,
      },
      designTable: design, gates, storage, wrongLibrary, randomLibrary,
      summaries: {
        byTierArm, byTierFamilyArm, t2MechanismAttribution,
        t2LibraryRepresentable: t2Tasks.filter(
          (t) => t.libraryRepresentability.representable).length,
        amortization,
        totalOracleQueries: tasks.reduce((s, t) => s
          + Object.values(t.arms).reduce((a, arm) => a + arm.oracleQueries, 0), 0),
      },
      criteria, labels,
      llmAssisted: { status: 'NOT_RUN', reason: 'no-spending; never simulated' },
      t3c: { status: 'NOT_RUN', label: 'adapter-assisted/deferred, NOT VERIFIED' },
      tasks: tasks.map((t) => ({
        id: t.id, tier: t.tier, family: t.family, indexInTier: t.indexInTier,
        seedKind: t.seedKind, seedIndex: t.seedIndex, seed: t.seed,
        shuffleSeed: t.shuffleSeed, noiseSeed: t.noiseSeed ?? null,
        descriptor: t.descriptor, depth: t.depth ?? null,
        families: t.families ?? null, truthTerms: t.truthTerms ?? null,
        representable: t.representable ?? null,
        surfaceIdentical: t.surfaceIdentical ?? null,
        noisyCount: t.noisyCount ?? null,
        excludedDraws: t.excludedDraws ?? null,
        certificate: t.certificate ?? null,
        libraryRepresentability: t.libraryRepresentability ?? null,
        training: t.training, heldout: t.heldout, arms: t.arms,
      })),
    };

    if (!gates.hardPass) {
      const suppressed = { ...results, tasks: undefined, summaries: undefined,
        criteria: undefined, labels: undefined,
        gateFailure: 'hard gate failure; arm scores suppressed per prereg section 4' };
      writeFileSync(outPath, JSON.stringify(suppressed, null, 2));
      console.error('HARD GATE FAILURE; arm scores suppressed, nonzero exit');
      process.exitCode = 1;
      return;
    }

    writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log(`wrote ${outPath}`);
    for (const tier of TIERS) {
      const s = byTierArm[tier];
      console.log(`${tier}: full solved ${s.full.solved}/${s.full.n}`
        + `${s.full.success === null ? '' : ` success ${s.full.success}/${s.full.n}`}`
        + ` from_scratch ${s.from_scratch.solved}/${s.from_scratch.n}`
        + ` reuse_only ${s.reuse_only.solved}/${s.reuse_only.n}`
        + ` shuffled ${s.shuffled.solved}/${s.shuffled.n}`
        + ` supplied ${s.supplied.solved}/${s.supplied.n}`
        + ` label ${labels[tier]}`);
    }
    console.log(`labels ${JSON.stringify(labels)}`);
    console.log(`total evaluations ${totalEvaluations} wall ${(wallMs / 1000).toFixed(1)}s `
      + `peak RSS ${peakRssBytes}`);
    if (!smoke) {
      const evidencePath = new URL('./EVIDENCE-V2.md', import.meta.url).pathname;
      writeFileSync(evidencePath, buildEvidence(results));
      console.log(`wrote ${evidencePath}`);
    }
  } finally {
    pool.close();
  }
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href
  && !process.argv.includes('--worker');
if (isMain) {
  main().catch((err) => {
    console.error(err?.stack ?? err);
    process.exitCode = 1;
  });
}
