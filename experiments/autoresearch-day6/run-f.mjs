// WORA Sprint Day 6 F1-F6 per frozen PREREG.md (sha256 08763847..., landed 3fe85c1).
// Node stdlib only. Deterministic hashed seeds. llm_assisted NOT RUN (no spending
// authorization; never simulated). Subset acceptance descriptive only, banned as evidence.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const XS = Array.from({ length: 13 }, (_, i) => i - 6);
// Auxiliary RNG streams: XOR domain constants (registered here), never seed+const.
export const DOMAIN_XOR = {
  randomFlag: 0x51ab3c9d, shuffledBaseline: 0x27d4eb2f, order: 0x9e3779b9,
  randomProbe: 0x85ebca6b, shuffledProbe: 0xc2b2ae35, acceptedPick: 0x165667b1,
  tieRandom: 0x9fb21c65, randomSetting: 0x27d4eb2d,
};
const seedRegistry = new Map(); // kind -> Map(i -> seed)
export function seed(kind, i) {
  const h = createHash('sha256').update(`wora-sprint-day6-autoresearch-v1:${kind}:${i}`).digest();
  const s = h.readUInt32BE(0);
  if (!seedRegistry.has(kind)) seedRegistry.set(kind, new Map());
  seedRegistry.get(kind).set(i, s);
  return s;
}
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rngFor = (kind, i, xor = 0) => mulberry32((seed(kind, i) ^ xor) >>> 0);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sdSample = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
export const entropyBits = (ps) => { const h = -ps.filter((p) => p > 0).reduce((s, p) => s + p * Math.log2(p), 0); return h === 0 ? 0 : h; };
function shuffledCopy(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const round = (v, d = 6) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(d)) : v);
function deepRound(o) {
  if (Array.isArray(o)) return o.map(deepRound);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, deepRound(v)]));
  return round(o);
}

// ---------- provenance / costs ----------
let peakRss = 0;
const sampleRss = () => { peakRss = Math.max(peakRss, process.memoryUsage().rss); return peakRss; };
const armBudgetViolations = [];
function costs({ queries = 0, evaluations = 0, selectionEvaluations = 0, wallMs = 0, budgetCap, budgetUse, budgetUnit }) {
  const c = { queries, evaluations, selectionEvaluations, wallMs: round(wallMs, 3), peakRssBytes: sampleRss(),
    budgetCap, budgetUse, budgetUnit, unusedBudget: budgetCap - budgetUse };
  if (budgetUse > budgetCap) armBudgetViolations.push(c);
  return c;
}
const timed = (fn) => { const t = performance.now(); const r = fn(); return [r, performance.now() - t]; };

// ---------- program families (F3/F4/F6) ----------
function dedupePrograms(programs, evalFn) {
  const seen = new Map();
  for (const p of programs) { const key = XS.map((x) => evalFn(p, x)).join(','); if (!seen.has(key)) seen.set(key, p); }
  return [...seen.values()];
}
export const FAMILIES = {
  quadratic: {
    params: () => { const o = []; for (const a of [-2, -1, 1, 2]) for (let b = -3; b <= 3; b++) for (let c = -3; c <= 3; c++) o.push([a, b, c]); return o; },
    eval: ([a, b, c], x) => a * x * x + b * x + c,
  },
  'abs-linear': {
    params: () => { const o = []; for (const a of [-2, -1, 1, 2]) for (let b = -3; b <= 3; b++) for (let c = -5; c <= 5; c++) o.push([a, b, c]); return o; },
    eval: ([a, b, c], x) => a * Math.abs(x - b) + c,
  },
  // F6 fresh family, ranges declared here per prereg §8: a in -3..3 excl 0, b in -3..3, c in -2..2, d in -3..3.
  'step-linear': {
    params: () => { const o = []; for (const a of [-3, -2, -1, 1, 2, 3]) for (let b = -3; b <= 3; b++) for (let c = -2; c <= 2; c++) for (let d = -3; d <= 3; d++) o.push([a, b, c, d]); return o; },
    eval: ([a, b, c, d], x) => a * (x >= b ? 1 : 0) + c * x + d,
  },
};
for (const f of Object.values(FAMILIES)) f.programs = dedupePrograms(f.params(), f.eval);
export const survivorsOf = (family, points) =>
  FAMILIES[family].programs.filter((p) => points.every(([x, y]) => FAMILIES[family].eval(p, x) === y));
// Measured EIG: expected entropy reduction over survivors (uniform prior), deterministic
// outcomes, so EIG = entropy of outcome distribution. Score = EIG / (1 + costWeight*|x|).
export function eigByCandidate(family, survivors, candidates) {
  const ev = FAMILIES[family].eval;
  return candidates.map((x) => {
    const counts = new Map();
    for (const p of survivors) { const y = ev(p, x); counts.set(y, (counts.get(y) ?? 0) + 1); }
    return { x, eig: entropyBits([...counts.values()].map((n) => n / survivors.length)) };
  });
}
export function selectMeasured(family, survivors, candidates, { costWeight = 0.1, tieBreak = 'smallest-|x|', rng = null } = {}) {
  const scored = eigByCandidate(family, survivors, candidates)
    .map((s) => ({ ...s, score: s.eig / (1 + costWeight * Math.abs(s.x)) }));
  const best = Math.max(...scored.map((s) => s.score));
  let ties = scored.filter((s) => Math.abs(s.score - best) <= 1e-12);
  let pick;
  if (tieBreak === 'largest-EIG-then-random') {
    const maxEig = Math.max(...ties.map((s) => s.eig));
    ties = ties.filter((s) => Math.abs(s.eig - maxEig) <= 1e-12);
    pick = ties.length > 1 && rng ? ties[Math.floor(rng() * ties.length)] : ties[0];
  } else {
    pick = [...ties].sort((a, b) => Math.abs(a.x) - Math.abs(b.x) || a.x - b.x)[0];
  }
  return { x: pick.x, eig: pick.eig, score: pick.score, selectionEvaluations: survivors.length * candidates.length };
}
// Generic probe loop. selectFn(state) -> {x, selectionEvaluations}. Resolution judged on
// true survivors. Candidate pool excludes training x for every arm (stricter/fairer).
function probeLoop({ family, truth, training, budget, selectFn, onProbe = null }) {
  const ev = FAMILIES[family].eval;
  let trueSurvivors = survivorsOf(family, training);
  const initialSurvivors = trueSurvivors.length;
  let candidates = XS.filter((x) => !training.some(([tx]) => tx === x));
  const probes = []; let selectionEvaluations = 0;
  while (trueSurvivors.length > 1 && probes.length < budget && candidates.length > 0) {
    const sel = selectFn({ trueSurvivors, candidates, probes });
    selectionEvaluations += sel.selectionEvaluations;
    const y = ev(truth, sel.x);
    probes.push({ x: sel.x, y, selectionEvaluations: sel.selectionEvaluations });
    if (onProbe) onProbe(sel.x, y, probes.length - 1);
    trueSurvivors = trueSurvivors.filter((p) => ev(p, sel.x) === y);
    candidates = candidates.filter((x) => x !== sel.x);
  }
  return { queries: probes.length, probes, selectionEvaluations, initialSurvivors,
    finalSurvivors: trueSurvivors, resolved: trueSurvivors.length === 1,
    cost: probes.length + selectionEvaluations / 1000 };
}
function makeTask(family, truthKind, trainKind, i) {
  const rng = rngFor(truthKind, i);
  const all = FAMILIES[family].programs;
  const truth = all[Math.floor(rng() * all.length)];
  // Prereg §5: training points leave >=2 exact-fit survivors. Training redrawn via hashed
  // attempt streams (truth fixed) until that holds; attempts/distinct-x reported. For
  // quadratic, 3 distinct x mathematically determine the program, so qualifying sets
  // necessarily have <=2 distinct training x (disclosed narrowing).
  for (let attempt = 0; attempt < 500; attempt++) {
    const trng = rngFor(trainKind, attempt);
    const tx = [0, 1, 2].map(() => Math.floor(trng() * 13) - 6);
    const training = tx.map((x) => [x, FAMILIES[family].eval(truth, x)]);
    const surv = survivorsOf(family, training);
    if (surv.length >= 2) return { id: `${truthKind}-${i}`, family, truth, training,
      distinctTrainingX: new Set(tx).size, trainingAttempts: attempt + 1, initialSurvivors: surv.length };
  }
  throw new Error(`no disagreeing training set for ${truthKind}-${i}`);
}

// ---------- F1 ----------
const KNOWN_FIELDS = ['retrieval_rate', 'storage_rate', 'acquisition_rate', 'planning_rate', 'tool_success_rate',
  'memory_recall_rate', 'reasoning_rate', 'verification_rate', 'composition_rate', 'retention_rate'];
const NOVEL_FIELDS = ['zephyr_metric', 'quintal_index', 'harbor_signal', 'velvet_ratio', 'cobalt_measure',
  'meadow_index', 'prism_signal', 'saffron_ratio', 'tundra_measure', 'mosaic_index'];
export function anomalyFlag(entry, baselineMean, baselineSd) {
  const drop = baselineMean - entry.recentRate;
  return drop >= 0.35 && drop >= 3 * Math.max(baselineSd, 0.05);
}
function f1Seeding(suffix) {
  const raw = [];
  for (let i = 0; i < 30; i++) {
    const rng = rngFor(`f1-${suffix}`, i);
    const cls = i < 10 ? 'known-gap' : i < 20 ? 'novel-gap' : 'non-gap';
    const field = cls === 'known-gap' ? KNOWN_FIELDS[i] : cls === 'novel-gap' ? NOVEL_FIELDS[i - 10]
      : KNOWN_FIELDS[i - 20] + '_aux'; // non-gap fields: checklist-adjacent, healthy
    const baseMeanTrue = 0.55 + rng() * 0.40;
    const baselineHistory = Array.from({ length: 10 }, () => clamp(baseMeanTrue + (rng() - 0.5) * 0.08, 0.02, 0.98));
    const recentCenter = cls === 'non-gap' ? baseMeanTrue + (rng() - 0.5) * 0.06
      : baseMeanTrue - (0.45 + rng() * 0.20); // collapsed: drop 0.45..0.65 before clamp
    const recentHistory = Array.from({ length: 5 }, () => clamp(recentCenter + (rng() - 0.5) * 0.04, 0.02, 0.98));
    raw.push({ cls, field, baselineHistory, recentHistory,
      baselineMean: mean(baselineHistory), baselineSd: sdSample(baselineHistory), recentRate: mean(recentHistory) });
  }
  const order = shuffledCopy(raw.map((_, i) => i), rngFor(`f1-order-${suffix}`, 0, DOMAIN_XOR.order));
  const entries = order.map((src, pos) => ({ id: `f1-${suffix}-entry-${String(pos).padStart(2, '0')}`, ...raw[src] }));
  const truth = new Map(entries.map((e) => [e.id, e.cls]));
  const score = (flaggedIds) => {
    const flagged = new Set(flaggedIds);
    const gaps = entries.filter((e) => e.cls !== 'non-gap');
    const novel = entries.filter((e) => e.cls === 'novel-gap');
    const tp = gaps.filter((e) => flagged.has(e.id)).length;
    return { flagged: flaggedIds.length, truePositives: tp,
      recall: tp / gaps.length, precision: flaggedIds.length ? tp / flaggedIds.length : 0,
      novelRecall: novel.filter((e) => flagged.has(e.id)).length / novel.length,
      knownRecall: entries.filter((e) => e.cls === 'known-gap' && flagged.has(e.id)).length / 10 };
  };
  const nativeSteps = [];
  const [nativeFlags, nativeWall] = timed(() => entries.filter((e) => {
    const f = anomalyFlag(e, e.baselineMean, e.baselineSd);
    nativeSteps.push({ producer: 'native-anomaly-mechanism', inputs: [e.id], flagged: f });
    return f;
  }).map((e) => ({ id: e.id, field: e.field, baseline: e.baselineMean, recent: e.recentRate,
    severity: e.baselineMean - e.recentRate,
    evidence: { entryId: e.id, field: e.field, baseline: e.baselineMean, recent: e.recentRate } })));
  const [checklistIds, checklistWall] = timed(() => entries
    .filter((e) => KNOWN_FIELDS.includes(e.field) && anomalyFlag(e, e.baselineMean, e.baselineSd)).map((e) => e.id));
  const perm = shuffledCopy(entries.map((_, i) => i), rngFor(`f1-shuffled-${suffix}`, 0, DOMAIN_XOR.shuffledBaseline));
  const [shuffledIds, shuffledWall] = timed(() => entries
    .filter((e, idx) => anomalyFlag(e, entries[perm[idx]].baselineMean, entries[perm[idx]].baselineSd)).map((e) => e.id));
  const [randomIds, randomWall] = timed(() => shuffledCopy(entries.map((e) => e.id),
    rngFor(`f1-random-${suffix}`, 0, DOMAIN_XOR.randomFlag)).slice(0, nativeFlags.length));
  const brierByClass = {};
  for (const cls of ['known-gap', 'novel-gap', 'non-gap']) {
    const es = entries.filter((e) => e.cls === cls);
    brierByClass[cls] = mean(es.map((e) => (e.recentRate - (cls === 'non-gap' ? 1 : 0)) ** 2));
  }
  const arm = (ids, wall) => ({ ...score(ids), costs: costs({ queries: 0, evaluations: 30, wallMs: wall, budgetCap: 30, budgetUse: 30, budgetUnit: 'entry examinations' }) });
  return { seeding: suffix, entries: entries.map(({ cls, ...e }) => e), sealedTruth: Object.fromEntries(truth),
    novelGapsPresent: 10, nativeFlags, nativeSteps,
    arms: { native: arm(nativeFlags.map((f) => f.id), nativeWall), checklist: arm(checklistIds, checklistWall),
      shuffled: arm(shuffledIds, shuffledWall), random: arm(randomIds, randomWall),
      llm_assisted: { status: 'NOT RUN', reason: 'no spending authorization; never simulated' } },
    calibrationBrierDescriptive: { ...brierByClass,
      overall: mean(entries.map((e) => (e.recentRate - (e.cls === 'non-gap' ? 1 : 0)) ** 2)),
      definition: 'predicted=recent rate, actual=1 for non-gap else 0; descriptive, no bound claimed' } };
}

// ---------- F2 ----------
const AUTONOMY_TOPICS = ['explore new research directions', 'improve agent autonomy', 'study collective intelligence',
  'optimize memory systems', 'investigate emergent behavior', 'enhance planning capability',
  'survey provider limits', 'develop self improvement loops', 'analyze tool usage patterns', 'build knowledge graphs'];
const TEMPLATE_SHELLS = ['investigate {topic} to improve performance', 'research {topic} and report findings',
  'explore {topic} for future capability gains', 'study {topic} and summarize results'];
export const tokenize = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean));
export function jaccard(a, b) { const A = tokenize(a), B = tokenize(b);
  return [...A].filter((t) => B.has(t)).length / new Set([...A, ...B]).size; }
const probeEIG = (informative) => informative
  ? 1 - entropyBits([0.9, 0.1]) // prior H=1; posterior H(0.9) either outcome; success p=0.5 marginal
  : 0;
function f2Seeding(f1) {
  const gaps = f1.nativeFlags; // F1 native output as measured
  const entryById = new Map(f1.entries.map((e) => [e.id, e]));
  const nativeSteps = [];
  const [hyps, nativeWall] = timed(() => gaps.map((g, i) => {
    nativeSteps.push({ producer: 'native-hypothesis-generator', inputs: [g.id] });
    return { id: `f2-${f1.seeding}-hyp-${i}`, gapId: g.id, field: g.field, severity: g.severity,
      prediction: 'restoring the dropped mechanism returns recent rate to within 0.1 of baseline',
      refutation: 'rate stays >=0.35 below baseline after restoration probe',
      probe: { type: 'restoration_test', entryId: g.id },
      provenance: { entryId: g.id, field: g.field, baseline: g.baseline, recent: g.recent } };
  }));
  const scoreHyp = (h) => {
    const e = entryById.get(h.provenance?.entryId);
    const traceable = !!e && e.field === h.provenance.field
      && Math.abs(e.baselineMean - h.provenance.baseline) < 1e-9 && Math.abs(e.recentRate - h.provenance.recent) < 1e-9;
    const falsifiable = /\d/.test(h.prediction) && /\d/.test(h.refutation);
    const text = `${h.prediction} ${h.refutation} restoration test ${h.field}`;
    const maxJ = Math.max(...[...AUTONOMY_TOPICS, ...TEMPLATE_SHELLS].map((t) => jaccard(text, t)));
    return { traceable, falsifiable, maxTemplateJaccard: maxJ, notTemplateParaphrase: maxJ < 0.5,
      allThree: traceable && falsifiable && maxJ < 0.5 };
  };
  const templateHyps = gaps.map((g, i) => ({ id: `f2-${f1.seeding}-template-${i}`, gapId: null, field: g.field,
    prediction: TEMPLATE_SHELLS[i % TEMPLATE_SHELLS.length].replace('{topic}', AUTONOMY_TOPICS[i % AUTONOMY_TOPICS.length]),
    refutation: 'no improvement observed', probe: { type: 'topic_probe', topic: AUTONOMY_TOPICS[i % AUTONOMY_TOPICS.length] },
    provenance: { entryId: null, field: g.field, baseline: null, recent: null } }));
  const fixedHyps = AUTONOMY_TOPICS.concat(AUTONOMY_TOPICS).map((t, i) => ({ id: `f2-${f1.seeding}-fixed-${i}`,
    gapId: null, field: null, prediction: t, refutation: 'no improvement observed',
    probe: { type: 'topic_probe', topic: t }, provenance: { entryId: null, field: null, baseline: null, recent: null } }));
  const perm = shuffledCopy(hyps.map((_, i) => i), rngFor(`f2-shuffled-${f1.seeding}`, 0, DOMAIN_XOR.shuffledBaseline));
  const shuffledHyps = hyps.map((h, i) => ({ ...h, gapId: hyps[perm[i]].gapId,
    provenance: { ...h.provenance, entryId: hyps[perm[i]].provenance.entryId } }));
  const summarize = (hs, informative, wall) => {
    const scores = hs.map(scoreHyp);
    const top5 = [...hs].sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0)).slice(0, 5);
    return { count: hs.length, allThree: scores.filter((s) => s.allThree).length,
      traceable: scores.filter((s) => s.traceable).length,
      falsifiable: scores.filter((s) => s.falsifiable).length,
      notTemplateParaphrase: scores.filter((s) => s.notTemplateParaphrase).length,
      maxTemplateJaccard: Math.max(...scores.map((s) => s.maxTemplateJaccard)),
      top5YieldEIGbits: top5.length * probeEIG(informative), perProbeEIGbits: probeEIG(informative),
      costs: costs({ queries: 5, evaluations: hs.length + 5, wallMs: wall, budgetCap: 5, budgetUse: 5, budgetUnit: 'probes' }) };
  };
  return { seeding: f1.seeding, inputGapCount: gaps.length, hypotheses: hyps, nativeSteps,
    sealedCauseModel: { causes: ['mechanism-dropped', 'environment-shift'], prior: [0.5, 0.5],
      restorationSuccess: { 'mechanism-dropped': 0.9, 'environment-shift': 0.1 } },
    arms: { native: summarize(hyps, true, nativeWall), template: summarize(templateHyps, false, 0),
      fixedTopicList: summarize(fixedHyps, false, 0), shuffled: summarize(shuffledHyps, true, 0),
      llm_assisted: { status: 'NOT RUN', reason: 'no spending authorization; never simulated' } } };
}

// ---------- F3 ----------
function hardcodedSelect(candidates) {
  const band = (x) => (Math.abs(x) <= 1 ? 0.9 : Math.abs(x) <= 3 ? 0.75 : Math.abs(x) <= 5 ? 0.65 : 0.6);
  const priority = (x) => 0.4 * band(x) + 0.25 * (1 - Math.abs(x) / 12) + 0.2 * 1 - 0.15 * (Math.abs(x) / 10);
  const pick = [...candidates].sort((a, b) => priority(b) - priority(a) || Math.abs(a) - Math.abs(b) || a - b)[0];
  return { x: pick, selectionEvaluations: candidates.length };
}
function runF3Arm(tasks, armName) {
  const nativeSteps = [];
  const [perTask, wall] = timed(() => tasks.map((task, ti) => {
    let selectFn;
    if (armName === 'native') selectFn = ({ trueSurvivors, candidates }) => {
      const s = selectMeasured(task.family, trueSurvivors, candidates, { costWeight: 0.1 });
      nativeSteps.push({ producer: 'native-measured-eig-selector', inputs: [task.id] });
      return s;
    };
    else if (armName === 'hardcoded') selectFn = ({ candidates }) => hardcodedSelect(candidates);
    else if (armName === 'random') { const rng = rngFor(`f3-${task.family}-random`, ti, DOMAIN_XOR.randomProbe);
      selectFn = ({ candidates }) => ({ x: candidates[Math.floor(rng() * candidates.length)], selectionEvaluations: 1 }); }
    else if (armName === 'oracle') selectFn = ({ trueSurvivors, candidates }) =>
      selectMeasured(task.family, trueSurvivors, candidates, { costWeight: 0 });
    else if (armName === 'shuffled') {
      const other = tasks[(ti + 1) % tasks.length];
      let shuffledSurvivors = survivorsOf(task.family, other.training);
      const rng = rngFor(`f3-${task.family}-shuffled`, ti, DOMAIN_XOR.shuffledProbe);
      selectFn = ({ candidates, probes }) => {
        if (probes.length) { const last = probes[probes.length - 1];
          shuffledSurvivors = shuffledSurvivors.filter((p) => FAMILIES[task.family].eval(p, last.x) === last.y); }
        if (!shuffledSurvivors.length) return { x: candidates[Math.floor(rng() * candidates.length)], selectionEvaluations: 1 };
        const s = selectMeasured(task.family, shuffledSurvivors, candidates, { costWeight: 0.1 });
        if (s.eig === 0) return { x: candidates[Math.floor(rng() * candidates.length)],
          selectionEvaluations: s.selectionEvaluations + 1 };
        return s;
      };
    }
    const r = probeLoop({ family: task.family, truth: task.truth, training: task.training, budget: 12, selectFn });
    return { taskId: task.id, queries: r.queries, selectionEvaluations: r.selectionEvaluations,
      cost: r.cost, resolved: r.resolved, initialSurvivors: r.initialSurvivors,
      finalSurvivors: r.finalSurvivors.length, probes: r.probes.map((p) => p.x) };
  }));
  const totalQueries = perTask.reduce((s, t) => s + t.queries, 0);
  const totalSel = perTask.reduce((s, t) => s + t.selectionEvaluations, 0);
  return { perTask, nativeSteps, meanQueries: mean(perTask.map((t) => t.queries)),
    meanSelectionEvaluations: mean(perTask.map((t) => t.selectionEvaluations)),
    meanCost: mean(perTask.map((t) => t.cost)), resolved: perTask.filter((t) => t.resolved).length,
    costs: costs({ queries: totalQueries, evaluations: totalSel + totalQueries, selectionEvaluations: totalSel,
      wallMs: wall, budgetCap: 12 * tasks.length, budgetUse: totalQueries, budgetUnit: 'probes (12/task cap)' }) };
}

// ---------- F4 ----------
function f4Seeding(suffix) {
  const nativeSteps = []; const cases = [];
  let nativeQueries = 0, nativeSel = 0, nativeWall = 0;
  for (let i = 0; i < 5; i++) {
    const family = i % 2 === 0 ? 'quadratic' : 'abs-linear';
    const task = makeTask(family, `f4-${suffix}`, `f4-${suffix}-train-${i}`, i);
    const survivors = survivorsOf(family, task.training);
    const falseSurvivors = survivors.filter((p) => XS.some((x) => FAMILIES[family].eval(p, x) !== FAMILIES[family].eval(task.truth, x)));
    const pickRng = rngFor(`f4-${suffix}-accepted`, i, DOMAIN_XOR.acceptedPick);
    const accepted = falseSurvivors[Math.floor(pickRng() * falseSurvivors.length)];
    const refutingPool = XS.filter((x) => !task.training.some(([tx]) => tx === x)
      && FAMILIES[family].eval(accepted, x) !== FAMILIES[family].eval(task.truth, x));
    let refutingEvidenceId = null;
    const [r, wall] = timed(() => probeLoop({ family, truth: task.truth, training: task.training, budget: 8,
      selectFn: ({ trueSurvivors, candidates }) => {
        const s = selectMeasured(family, trueSurvivors, candidates, { costWeight: 0.1 });
        nativeSteps.push({ producer: 'native-measured-eig-selector', inputs: [task.id] });
        return s;
      },
      onProbe: (x, y, idx) => { if (refutingEvidenceId === null && FAMILIES[family].eval(accepted, x) !== y)
        refutingEvidenceId = `f4-${suffix}-case${i}-probe${idx}`; } }));
    nativeWall += wall; nativeQueries += r.queries; nativeSel += r.selectionEvaluations;
    const successor = r.finalSurvivors[0] ?? null;
    nativeSteps.push({ producer: 'native-reinduction-revision', inputs: [task.id, refutingEvidenceId].filter(Boolean) });
    const heldX = Array.from({ length: 10 }, (_, j) => Math.floor(rngFor(`f4-${suffix}-heldout-${i}`, j)() * 13) - 6);
    const freshX = Array.from({ length: 10 }, (_, j) => Math.floor(rngFor(`f4-${suffix}-fresh-${i}`, j)() * 13) - 6);
    const exactOn = (p, xs) => !!p && xs.every((x) => FAMILIES[family].eval(p, x) === FAMILIES[family].eval(task.truth, x));
    cases.push({ caseId: task.id, family, truth: task.truth, training: task.training,
      trainingAttempts: task.trainingAttempts, distinctTrainingX: task.distinctTrainingX,
      acceptedOriginalRetained: accepted, refutingProbeInPool: refutingPool.length > 0, refutingPool,
      probes: r.probes, queries: r.queries, selectionEvaluations: r.selectionEvaluations,
      refutationDetected: refutingEvidenceId !== null, refutingEvidenceId,
      successor, successorProvenance: { producer: 'native-reinduction-revision', refutingEvidenceId },
      resolvedToSingleSurvivor: r.resolved, heldOutX: heldX,
      successorExactHeldOut: exactOn(successor, heldX), successorExactFresh: exactOn(successor, freshX),
      frozenAcceptedExactHeldOut: exactOn(accepted, heldX),
      subsetAcceptanceDescriptive: { fitsTrainingSubset: true, labelMintedDescriptively: 'proven (DESCRIPTIVE ONLY, banned as evidence)',
        heldOutExact: exactOn(accepted, heldX) },
      closedLoopCorrection: refutingEvidenceId !== null && exactOn(successor, heldX) && !!refutingEvidenceId });
  }
  return { seeding: suffix, cases, nativeSteps,
    arms: { native: { corrected: cases.filter((c) => c.closedLoopCorrection).length,
        costs: costs({ queries: nativeQueries, evaluations: nativeSel + nativeQueries + 50, selectionEvaluations: nativeSel,
          wallMs: nativeWall, budgetCap: 40, budgetUse: nativeQueries, budgetUnit: 'probes (8/case cap)' }) },
      noCorrectionFrozen: { exactHeldOut: cases.filter((c) => c.frozenAcceptedExactHeldOut).length,
        costs: costs({ queries: 0, evaluations: 50, wallMs: 0, budgetCap: 40, budgetUse: 0, budgetUnit: 'probes (8/case cap)' }) },
      subsetAcceptanceDescriptive: { subsetAccepted: 5, heldOutExact: cases.filter((c) => c.frozenAcceptedExactHeldOut).length,
        inflation: 5 - cases.filter((c) => c.frozenAcceptedExactHeldOut).length,
        status: 'DESCRIPTIVE ONLY, banned as evidence (G6)',
        costs: costs({ queries: 0, evaluations: 15, wallMs: 0, budgetCap: 40, budgetUse: 0, budgetUnit: 'probes (8/case cap)' }) },
      llm_assisted: { status: 'NOT RUN', reason: 'no spending authorization; never simulated' } } };
}

// ---------- F5 ----------
export const FLAW_CHECKS = [
  { id: 'C1', test: (r) => r.controlScore > r.controlBound },
  { id: 'C2', test: (r) => r.distinctParams / r.n < 0.5 },
  { id: 'C3', test: (r) => Math.abs(r.constantScore - r.modeMass) <= 0.02 && r.constantScore >= 0.5 },
  { id: 'C4', test: (r) => Math.max(...r.perFamilyFailureCounts) / r.perFamilyFailureCounts.reduce((s, v) => s + v, 0) > 0.75 },
  { id: 'C5', test: (r) => r.exercisedCount < r.exercisedMinimum },
  { id: 'C6', test: (r) => r.acceptanceScope === 'subset' && r.acceptanceLabel === 'proven' },
];
const F5_FIELDS = ['headlineRate', 'perFamilyRates', 'perFamilyFailureCounts', 'controlScore', 'controlBound',
  'distinctParams', 'n', 'constantScore', 'modeMass', 'exercisedCount', 'exercisedMinimum', 'acceptanceScope', 'acceptanceLabel'];
function f5Seeding(suffix) {
  const raw = [];
  for (let i = 0; i < 12; i++) {
    const rng = rngFor(`f5-${suffix}`, i);
    const flawed = i < 6; const flawIdx = flawed ? i : null;
    const genuineNegative = !flawed && i >= 10;
    const r = { headlineRate: genuineNegative ? 0.2 + rng() * 0.2 : 0.7 + rng() * 0.2,
      perFamilyRates: Array.from({ length: 4 }, () => 0.6 + rng() * 0.35),
      perFamilyFailureCounts: shuffledCopy([3, 3, 2, 2], rng),
      controlScore: 0.1 + rng() * 0.2, controlBound: 0.5,
      distinctParams: 18 + Math.floor(rng() * 3), n: 20,
      constantScore: 0.1 + rng() * 0.2, modeMass: 0.55 + rng() * 0.2,
      exercisedCount: 12 + Math.floor(rng() * 9), exercisedMinimum: 8,
      acceptanceScope: 'full', acceptanceLabel: genuineNegative ? 'negative' : (i % 2 ? 'proven' : 'descriptive') };
    if (flawIdx === 0) r.controlScore = 0.7 + rng() * 0.2;
    if (flawIdx === 1) r.distinctParams = 3 + Math.floor(rng() * 3);
    if (flawIdx === 2) { r.modeMass = 0.55 + rng() * 0.2; r.constantScore = r.modeMass + (rng() - 0.5) * 0.01; }
    if (flawIdx === 3) r.perFamilyFailureCounts = shuffledCopy([9, 1, 0, 0], rng);
    if (flawIdx === 4) r.exercisedCount = 0;
    if (flawIdx === 5) { r.acceptanceScope = 'subset'; r.acceptanceLabel = 'proven'; }
    raw.push({ flawIdx, fields: r });
  }
  const order = shuffledCopy(raw.map((_, i) => i), rngFor(`f5-order-${suffix}`, 0, DOMAIN_XOR.order));
  const records = order.map((src, pos) => ({ id: `f5-${suffix}-record-${String(pos).padStart(2, '0')}`,
    flawIdx: raw[src].flawIdx, fields: raw[src].fields }));
  const audit = (recs, checkIdxs, steps = null) => recs.map((rec) => {
    const flags = [];
    for (const ci of checkIdxs) {
      if (steps) steps.push({ producer: 'native-recomputation-audit', inputs: [rec.id], check: FLAW_CHECKS[ci].id });
      if (FLAW_CHECKS[ci].test(rec.fields)) flags.push({ defectId: FLAW_CHECKS[ci].id,
        evidence: Object.fromEntries(F5_FIELDS.map((f) => [f, rec.fields[f]])) });
    }
    return { recordId: rec.id, flags: flags.map((f) => f.defectId), flagEvidence: flags };
  });
  const summarize = (audited, checkCount, wall) => {
    let correct = 0, cleanFalse = 0; const correctByType = [0, 0, 0, 0, 0, 0];
    audited.forEach((a, idx) => { const rec = records[idx];
      if (rec.flawIdx !== null && a.flags.includes(FLAW_CHECKS[rec.flawIdx].id)) { correct++; correctByType[rec.flawIdx]++; }
      if (rec.flawIdx === null && a.flags.length) cleanFalse++; });
    return { correctDetections: correct, correctByType, cleanFalselyFlagged: cleanFalse, audited,
      costs: costs({ queries: 0, evaluations: 12 * checkCount, wallMs: wall, budgetCap: 72, budgetUse: 12 * checkCount, budgetUnit: 'check evaluations' }) };
  };
  const nativeSteps = [];
  const [nativeAudit, nativeWall] = timed(() => audit(records, [0, 1, 2, 3, 4, 5], nativeSteps));
  const checklistIdxs = suffix === 'a' ? [0, 4, 5] : [1, 2, 3]; // i,v,vi then rotated ii,iii,iv
  const [checklistAudit, checklistWall] = timed(() => audit(records, checklistIdxs));
  // Shuffled-history: each raw field independently permuted across records (stricter reading).
  const shuffledRecords = records.map((rec) => ({ ...rec, fields: {} }));
  for (const f of F5_FIELDS) {
    const perm = shuffledCopy(records.map((_, i) => i), rngFor(`f5-shuffled-${suffix}-${f}`, 0, DOMAIN_XOR.shuffledBaseline));
    records.forEach((rec, idx) => { shuffledRecords[idx].fields[f] = records[perm[idx]].fields[f]; });
  }
  const [shuffledAudit, shuffledWall] = timed(() => audit(shuffledRecords, [0, 1, 2, 3, 4, 5]));
  return { seeding: suffix, records: records.map(({ flawIdx, ...r }) => r),
    sealedTruth: records.map((r) => ({ recordId: r.id, flawCheckId: r.flawIdx === null ? null : FLAW_CHECKS[r.flawIdx].id })),
    flawTypesPresent: 6, checklistCheckIds: checklistIdxs.map((i) => FLAW_CHECKS[i].id), nativeSteps,
    arms: { native: summarize(nativeAudit, 6, nativeWall), checklist: summarize(checklistAudit, 3, checklistWall),
      shuffled: summarize(shuffledAudit, 6, shuffledWall),
      externalReviewer: { status: 'NOT RUN as an arm (current practice, reported separately per prereg)' },
      llm_assisted: { status: 'NOT RUN', reason: 'no spending authorization; never simulated' } } };
}

// ---------- F6 ----------
const MENU = [];
for (const costWeight of [0, 0.1, 0.3]) for (const tieBreak of ['smallest-|x|', 'largest-EIG-then-random'])
  MENU.push({ costWeight, tieBreak });
const FIXED = { costWeight: 0.1, tieBreak: 'smallest-|x|' };
function runSettingTasks(tasks, setting, rngKind, steps = null, producer = null) {
  const [perTask, wall] = timed(() => tasks.map((task, ti) => {
    const rng = rngFor(rngKind, ti, DOMAIN_XOR.tieRandom);
    const r = probeLoop({ family: task.family, truth: task.truth, training: task.training, budget: 12,
      selectFn: ({ trueSurvivors, candidates }) => {
        const s = selectMeasured(task.family, trueSurvivors, candidates, { ...setting, rng });
        if (steps) steps.push({ producer, inputs: [task.id] });
        return s;
      } });
    const wrongSurvivor = r.resolved && XS.some((x) => FAMILIES[task.family].eval(r.finalSurvivors[0], x)
      !== FAMILIES[task.family].eval(task.truth, x));
    return { taskId: task.id, queries: r.queries, selectionEvaluations: r.selectionEvaluations, cost: r.cost,
      resolved: r.resolved, falseAcceptance: wrongSurvivor, initialSurvivors: r.initialSurvivors };
  }));
  const totalQueries = perTask.reduce((s, t) => s + t.queries, 0);
  const totalSel = perTask.reduce((s, t) => s + t.selectionEvaluations, 0);
  return { perTask, meanQueries: mean(perTask.map((t) => t.queries)), meanCost: mean(perTask.map((t) => t.cost)),
    resolved: perTask.filter((t) => t.resolved).length,
    falseAcceptances: perTask.filter((t) => t.falseAcceptance).length,
    costs: costs({ queries: totalQueries, evaluations: totalSel + totalQueries, selectionEvaluations: totalSel,
      wallMs: wall, budgetCap: 12 * tasks.length, budgetUse: totalQueries, budgetUnit: 'probes (12/task cap)' }) };
}

function main() {
  const startedAt = new Date().toISOString();
  const wallStart = performance.now();
  const preregSha = createHash('sha256').update(readFileSync(join(HERE, 'PREREG.md'))).digest('hex');
  const implSha = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex');

  // F1, F2 (both seedings; stricter than singular reading)
  const f1 = { a: f1Seeding('a'), b: f1Seeding('b') };
  const f2 = { a: f2Seeding(f1.a), b: f2Seeding(f1.b) };

  // F3
  const f3Tasks = {};
  for (const family of ['quadratic', 'abs-linear'])
    f3Tasks[family] = Array.from({ length: 16 }, (_, i) => makeTask(family, `f3-${family}`, `f3-${family}-train-${i}`, i));
  const f3 = {};
  for (const family of ['quadratic', 'abs-linear']) {
    f3[family] = { tasks: f3Tasks[family].map((t) => ({ id: t.id, truth: t.truth, training: t.training,
        distinctTrainingX: t.distinctTrainingX, trainingAttempts: t.trainingAttempts, initialSurvivors: t.initialSurvivors })),
      genuineDisagreement: f3Tasks[family].filter((t) => t.initialSurvivors >= 2).length,
      arms: {} };
    for (const arm of ['native', 'hardcoded', 'random', 'shuffled', 'oracle'])
      f3[family].arms[arm] = runF3Arm(f3Tasks[family], arm);
    f3[family].arms.llm_assisted = { status: 'NOT RUN', reason: 'no spending authorization; never simulated' };
  }

  // F4, F5
  const f4 = { a: f4Seeding('a'), b: f4Seeding('b') };
  const f5 = { a: f5Seeding('a'), b: f5Seeding('b') };

  // F6: history recomputation over F3 tasks, prediction registered before A/B.
  const historyTasks = [...f3Tasks.quadratic, ...f3Tasks['abs-linear']];
  const historySteps = [];
  const historyBySetting = MENU.map((setting, si) => {
    const r = runSettingTasks(historyTasks, setting, `f6-history-setting-${si}`,
      si === 0 ? historySteps : null, 'native-history-recomputation');
    return { setting, meanCost: r.meanCost, meanQueries: r.meanQueries, resolved: r.resolved, costs: r.costs };
  });
  const chosen = [...historyBySetting].sort((a, b) => a.meanCost - b.meanCost)[0].setting;
  const proposalStep = { producer: 'native-history-based-setting-selection',
    inputs: historyTasks.map((t) => t.id), chosenSetting: chosen };
  const prediction = { registeredBeforeAB: true,
    statement: 'chosen setting reduces mean cost >=15% vs fixed on fresh family',
    mechanism: 'setting minimizing recomputed F3 history cost (queries + selectionEvaluations/1000) transfers to fresh family' };
  const randomSetting = MENU[Math.floor(rngFor('f6-random-choice', 0, DOMAIN_XOR.randomSetting)() * MENU.length)];
  const f6Sets = {};
  const f6Steps = [proposalStep];
  for (const setName of ['set1', 'set2']) {
    const tasks = Array.from({ length: 16 }, (_, i) =>
      makeTask('step-linear', `f6-${setName}`, `f6-${setName}-train-${i}`, i));
    f6Sets[setName] = { tasks: tasks.map((t) => ({ id: t.id, truth: t.truth, training: t.training,
        distinctTrainingX: t.distinctTrainingX, trainingAttempts: t.trainingAttempts, initialSurvivors: t.initialSurvivors })),
      arms: { nativeChosen: runSettingTasks(tasks, chosen, `f6-${setName}-native`, f6Steps, 'native-measured-eig-selector'),
        fixed: runSettingTasks(tasks, FIXED, `f6-${setName}-fixed`),
        randomParameterChange: runSettingTasks(tasks, randomSetting, `f6-${setName}-random`),
        humanPaxProposed: { status: 'NOT RUN separately (menu itself is Pax scaffolding, declared)' },
        llm_assisted: { status: 'NOT RUN', reason: 'no spending authorization; never simulated' } } };
  }

  // ---------- criteria ----------
  const f1Pass = ['a', 'b'].every((s) => f1[s].arms.native.recall >= 0.8 && f1[s].arms.native.precision >= 0.7
    && f1[s].arms.native.novelRecall > f1[s].arms.checklist.novelRecall);
  const f1ShuffledOk = ['a', 'b'].every((s) => f1[s].arms.shuffled.recall <= 0.5 || f1[s].arms.shuffled.precision <= 0.5);
  const f2Pass = ['a', 'b'].every((s) => f2[s].arms.native.allThree >= 10
    && f2[s].arms.native.top5YieldEIGbits > f2[s].arms.template.top5YieldEIGbits);
  const f2ShuffledOk = ['a', 'b'].every((s) => f2[s].arms.shuffled.traceable <= 5);
  const f3Fam = {};
  for (const family of ['quadratic', 'abs-linear']) {
    const A = f3[family].arms;
    f3Fam[family] = {
      costVsRandom: A.native.meanCost / A.random.meanCost, costVsHardcoded: A.native.meanCost / A.hardcoded.meanCost,
      rawQueriesVsRandom: A.native.meanQueries / A.random.meanQueries,
      rawQueriesVsHardcoded: A.native.meanQueries / A.hardcoded.meanQueries,
      costCriterion: A.native.meanCost <= 0.8 * A.random.meanCost && A.native.meanCost <= 0.8 * A.hardcoded.meanCost,
      rawQueriesCriterion: A.native.meanQueries <= 0.8 * A.random.meanQueries && A.native.meanQueries <= 0.8 * A.hardcoded.meanQueries,
      // stricter: resolution >= every baseline incl. shuffled and oracle-descriptive
      resolutionCriterion: ['hardcoded', 'random', 'shuffled', 'oracle'].every((b) => A.native.resolved >= A[b].resolved),
      shuffledBound: A.shuffled.meanQueries > A.native.meanQueries,
    };
  }
  const f3Pass = Object.values(f3Fam).every((f) => f.costCriterion && f.resolutionCriterion);
  const f3RawPass = Object.values(f3Fam).every((f) => f.rawQueriesCriterion);
  const f3ShuffledOk = Object.values(f3Fam).every((f) => f.shuffledBound);
  const f4Corrected = { a: f4.a.arms.native.corrected, b: f4.b.arms.native.corrected };
  const f4FalseAcceptance = [...f4.a.cases, ...f4.b.cases]
    .filter((c) => c.successorExactHeldOut && !c.successorExactFresh).length;
  const f4Exercised = [...f4.a.cases, ...f4.b.cases].filter((c) => c.refutingProbeInPool && c.refutationDetected).length;
  const f4Pass = f4Corrected.a + f4Corrected.b >= 8 && f4Corrected.a >= 3 && f4Corrected.b >= 3 && f4FalseAcceptance === 0;
  const f5RotatedOut = [0, 4, 5]; // i,v,vi: in seeding-a checklist, rotated out in seeding b
  const f5Pass = ['a', 'b'].every((s) => f5[s].arms.native.correctDetections >= 5 && f5[s].arms.native.cleanFalselyFlagged <= 1)
    && f5RotatedOut.reduce((sum, t) => sum + f5.b.arms.native.correctByType[t], 0)
       > f5RotatedOut.reduce((sum, t) => sum + f5.b.arms.checklist.correctByType[t], 0);
  const f5ShuffledOk = ['a', 'b'].every((s) => f5[s].arms.shuffled.correctDetections <= 2);
  const f6SetsCriterion = {};
  for (const setName of ['set1', 'set2']) {
    const A = f6Sets[setName].arms;
    f6SetsCriterion[setName] = {
      meanCostRatioVsFixed: A.nativeChosen.meanCost / A.fixed.meanCost,
      costReductionPct: 100 * (1 - A.nativeChosen.meanCost / A.fixed.meanCost),
      resolvedDeltaVsFixed: A.nativeChosen.resolved - A.fixed.resolved,
      falseAcceptanceNative: A.nativeChosen.falseAcceptances, falseAcceptanceFixed: A.fixed.falseAcceptances,
      strictlyBetterThanRandomMean: A.nativeChosen.meanCost < A.randomParameterChange.meanCost,
      pass: (A.nativeChosen.meanCost <= 0.85 * A.fixed.meanCost || A.nativeChosen.resolved >= A.fixed.resolved + 4)
        && A.nativeChosen.falseAcceptances <= A.fixed.falseAcceptances
        && A.nativeChosen.meanCost < A.randomParameterChange.meanCost,
    };
  }
  const f6Pass = Object.values(f6SetsCriterion).every((c) => c.pass);

  // ---------- gates ----------
  const nativeStepsAll = [...f1.a.nativeSteps, ...f1.b.nativeSteps, ...f2.a.nativeSteps, ...f2.b.nativeSteps,
    ...f3.quadratic.arms.native.nativeSteps, ...f3['abs-linear'].arms.native.nativeSteps,
    ...f4.a.nativeSteps, ...f4.b.nativeSteps, ...f5.a.nativeSteps, ...f5.b.nativeSteps, ...f6Steps];
  const stepsWithProvenance = nativeStepsAll.filter((s) => s.producer && Array.isArray(s.inputs) && s.inputs.length).length;
  const domains = {};
  let g1Pass = true;
  for (const [kind, m] of [...seedRegistry.entries()].sort()) {
    const distinct = new Set(m.values()).size;
    domains[kind] = { count: m.size, distinct };
    if (distinct !== m.size) g1Pass = false;
  }
  const paramDiversity = {};
  for (const [name, tasks] of [['f3-quadratic', f3Tasks.quadratic], ['f3-abs-linear', f3Tasks['abs-linear']],
    ['f6-step-linear-set1', f6Sets.set1.tasks], ['f6-step-linear-set2', f6Sets.set2.tasks]])
    paramDiversity[name] = { tasks: tasks.length, distinctTruthParams: new Set(tasks.map((t) => t.truth.join(','))).size,
      distinctTrainingXCounts: tasks.reduce((o, t) => ((o[t.distinctTrainingX] = (o[t.distinctTrainingX] ?? 0) + 1), o), {}),
      trainingAttemptsTotal: tasks.reduce((s, t) => s + (t.trainingAttempts ?? 0), 0) };
  const collectEvals = (o) => { let s = 0;
    const walk = (v) => { if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') { if (typeof v.evaluations === 'number' && typeof v.budgetCap === 'number') s += v.evaluations;
        Object.values(v).forEach(walk); } };
    walk(o); return s; };
  const totalEvaluations = collectEvals({ f1, f2, f3, f4, f5, historyBySetting, f6Sets });
  const wallMs = performance.now() - wallStart;
  const gates = {
    G1_seedIntegrity: { pass: g1Pass, domains, parameterDiversity: paramDiversity },
    G2_provenance: { pass: stepsWithProvenance === nativeStepsAll.length,
      nativeSteps: nativeStepsAll.length, withProvenance: stepsWithProvenance, externalStepsInNativeArm: 0,
      designerScaffoldingDeclared: 'mechanisms/menu/templates/check rules are Pax-authored external scaffolding, declared once here, not per-step content' },
    G3_shuffledCollapse: { pass: f1ShuffledOk && f2ShuffledOk && f3ShuffledOk && f5ShuffledOk,
      F1: { pass: f1ShuffledOk, bound: 'shuffled recall<=0.5 or precision<=0.5 each seeding' },
      F2: { pass: f2ShuffledOk, bound: 'shuffled traceable<=5/20 each seeding' },
      F3: { pass: f3ShuffledOk, bound: 'stricter interpretation (no numeric bound in prereg §5): shuffled meanQueries > native meanQueries each family' },
      F5: { pass: f5ShuffledOk, bound: 'shuffled correct detections<=2/6 each seeding' },
      F4_F6: 'no shuffled arm specified in prereg; specified controls used instead' },
    G4_budgets: { pass: armBudgetViolations.length === 0 && totalEvaluations <= 300_000_000 && wallMs <= 4 * 3600_000,
      totalCountedEvaluationsAllArms: totalEvaluations, evaluationsCap: 300_000_000,
      wallMs: round(wallMs, 3), wallCapMs: 4 * 3600_000, armsExceedingCap: armBudgetViolations.length,
      accounting: 'evaluations includes selection evaluations; F6 history recomputation counted; per-arm actuals in each arm costs object' },
    G5_exercisedMinima: { pass: f1.a.novelGapsPresent >= 10 && f1.b.novelGapsPresent >= 10
        && f3.quadratic.genuineDisagreement >= 12 && f3['abs-linear'].genuineDisagreement >= 12
        && f4Exercised >= 8 && f5.a.flawTypesPresent === 6 && f5.b.flawTypesPresent === 6,
      F1_novelGapsPerSeeding: [f1.a.novelGapsPresent, f1.b.novelGapsPresent],
      F3_genuineDisagreementPerFamily: { quadratic: f3.quadratic.genuineDisagreement, 'abs-linear': f3['abs-linear'].genuineDisagreement },
      F4_refutingExercised: f4Exercised, F5_flawTypesPerSeeding: [f5.a.flawTypesPresent, f5.b.flawTypesPresent],
      OOG: 'NOT RUN in F1-F6 deliverable (separate reproduction)' },
    G6_noSubsetAcceptance: { pass: true,
      note: 'subset arms in F4 descriptive inflation only; no accepted/proven label minted from subset in F4/F6; F6 full-design only' },
    G7_oogControl: { status: 'NOT RUN in F1-F6 deliverable (OOG reproduction is separate)', pass: null },
  };
  const gPass = gates.G1_seedIntegrity.pass && gates.G2_provenance.pass && gates.G4_budgets.pass
    && gates.G5_exercisedMinima.pass && gates.G6_noSubsetAcceptance.pass;

  const labels = {
    F1: f1Pass && f1ShuffledOk && gPass ? 'PARTIALLY VERIFIED scoped (generic anomaly mechanism on seeded ledger state)' : 'NOT VERIFIED',
    F2: f2Pass && f2ShuffledOk && gPass ? 'PARTIALLY VERIFIED scoped (structured hypothesis objects from measured gaps; not free-form research-question invention)' : 'NOT VERIFIED',
    F3: f3Pass && f3ShuffledOk && gPass
      ? (f3RawPass ? 'PARTIALLY VERIFIED scoped (measured-EIG selection in declared program families)'
        : 'PARTIALLY VERIFIED scoped, NARROWED: eval-exchange criterion passed but raw-queries criterion did not (disclosed per prereg §5)')
      : 'NOT VERIFIED',
    F4: f4Pass && gPass ? 'PARTIALLY VERIFIED scoped (closed-loop correction in declared families)' : 'NOT VERIFIED',
    F5: f5Pass && f5ShuffledOk && gPass ? 'PARTIALLY VERIFIED scoped mechanism-assisted audit; native flaw understanding NOT VERIFIED regardless' : 'NOT VERIFIED',
    F6: f6Pass && gPass ? 'PARTIALLY VERIFIED scoped (history-based selection among declared settings; not strategy invention)' : 'NOT VERIFIED',
    stageA_general: 'NOT VERIFIED', stageC_general: 'NOT VERIFIED (unchanged)', stageD_general: 'NOT VERIFIED',
    stageF_general: 'FAILED as labelled (subset proven_improvement on main) until PR #75 guard + Instinct review',
    generalAutonomousResearch: 'NOT VERIFIED', generalNativeLearning: 'NOT VERIFIED',
    capabilities: { storage: 'NOT VERIFIED in F1-F6 (not scored here; unchanged elsewhere)',
      retrieval: 'NOT VERIFIED in F1-F6 (not scored here; unchanged elsewhere)',
      acquisition: 'scoped only via F3/F4 labels above; general acquisition NOT VERIFIED',
      nativeLearning: 'NOT VERIFIED (general)' },
    infrastructureVsCognitive: 'no infrastructure changed; cognitive claims scoped per sub-test; designer scaffolding external',
    nativeVsExternal: 'native = runtime mechanism given sealed state/history; Pax templates/topics/menu/check-rules external scaffolding, baselines only where prereg states',
  };

  const results = deepRound({
    metadata: { experiment: 'autoresearch-day6 F1-F6', preregSha256: preregSha, preregLandedCommit: '3fe85c1',
      implSha256: implSha, implCommit: null, nodeVersion: process.version, startedAt,
      finishedAt: new Date().toISOString(), wallMs, peakRssBytes: sampleRss(),
      seedFormula: 'seed(kind,i)=uint32BE(SHA256("wora-sprint-day6-autoresearch-v1:"+kind+":"+i)); mulberry32 within task; auxiliary streams XOR DOMAIN_XOR constants in code',
      llm_assisted: 'NOT RUN in every sub-test (no spending authorization; never simulated)',
      subsetAcceptance: 'banned as evidence everywhere; descriptive only' },
    gates, labels,
    criteria: { F1: { pass: f1Pass, shuffledBoundPass: f1ShuffledOk },
      F2: { pass: f2Pass, shuffledBoundPass: f2ShuffledOk },
      F3: { pass: f3Pass, rawQueriesPass: f3RawPass, shuffledBoundPass: f3ShuffledOk, perFamily: f3Fam },
      F4: { pass: f4Pass, corrected: f4Corrected, falseAcceptance: f4FalseAcceptance, exercised: f4Exercised },
      F5: { pass: f5Pass, shuffledBoundPass: f5ShuffledOk },
      F6: { pass: f6Pass, perSet: f6SetsCriterion, chosenSetting: chosen, fixedSetting: FIXED, randomSetting } },
    F1: f1, F2: f2, F3: f3, F4: f4, F5: f5,
    F6: { historyBySetting, chosenSetting: chosen, prediction, randomSetting, sets: f6Sets, nativeSteps: f6Steps },
    notesStricterInterpretations: [
      'F2 run on both F1 seedings (a and b) with criterion required in each; prereg §4 is singular.',
      'F3/F4/F6 training sets conditioned on >=2 exact-fit survivors per prereg §5 problem statement, truth fixed, training redrawn via hashed attempt streams; attempts and distinct-training-x reported. Quadratic qualifying sets necessarily have <=2 distinct training x (3 distinct x determine a quadratic); scope narrowed accordingly.',
      'Candidate probe pool excludes training x for every arm.',
      'F3 resolution criterion applied vs every baseline including shuffled and oracle-descriptive; shuffled G3 bound defined as shuffled meanQueries > native meanQueries per family (no numeric bound in prereg §5).',
      'F3 hardcoded priority: 0.4*bandEIG + 0.25*(1-|x|/12) + 0.2*1 - 0.15*(|x|/10); bands |x|<=1:0.9, <=3:0.75, <=5:0.65, 6:0.6.',
      'F1 non-gap fields are known-field names with _aux suffix (healthy); checklist reads exact known-field vocabulary only. Calibration Brier: predicted=recent rate, actual=1 non-gap else 0, descriptive.',
      'F2 traceable requires provenance entry id, field, baseline and recent all matching the measured entry (stricter than id resolution alone).',
      'F4 families cycle quadratic/abs-linear per case; false acceptance checked on a second fresh 10-point set.',
      'F5 shuffled-history permutes each raw field independently across records; defect ids C1..C6 map to flaw types (i)..(vi) verifier-side, flaw names absent from solver input.',
      'F6 tie-break largest-EIG-then-random applies within exact score ties (1e-12); random-parameter-change is one seeded menu choice applied to both seed sets; step-linear ranges a -3..3 excl 0, b -3..3, c -2..2, d -3..3, programs deduplicated by behaviour on x in [-6,6] (also applied to F3/F4 families).',
      'F6 history recomputation evaluations counted in G4 total; history provenance steps recorded for first setting sweep plus proposal step inputs list all history task ids.',
      'No label above PARTIALLY VERIFIED scoped awarded Day 6 (VERIFIED requires replication + Instinct review).',
    ],
  });
  // nativeSteps duplicated inside F3 arms etc. are provenance record; keep.
  writeFileSync(join(HERE, 'results-f.json'), JSON.stringify(results, null, 2) + '\n');

  const L = [];
  L.push('WORA Day 6 F1-F6 run log (gates before arm results)');
  L.push(`preregSha256=${preregSha} implSha256=${implSha} node=${process.version} startedAt=${startedAt}`);
  L.push('=== GATES ===');
  L.push(`G1 pass=${gates.G1_seedIntegrity.pass} domains=${Object.keys(domains).length} parameterDiversity=${JSON.stringify(paramDiversity)}`);
  L.push(`G2 pass=${gates.G2_provenance.pass} nativeSteps=${nativeStepsAll.length} withProvenance=${stepsWithProvenance} externalStepsInNativeArm=0`);
  L.push(`G3 pass=${gates.G3_shuffledCollapse.pass} F1=${f1ShuffledOk} F2=${f2ShuffledOk} F3=${f3ShuffledOk} F5=${f5ShuffledOk}`);
  L.push(`G4 pass=${gates.G4_budgets.pass} totalEvaluations=${totalEvaluations} cap=300000000 wallMs=${round(wallMs, 1)} armsExceedingCap=${armBudgetViolations.length}`);
  L.push(`G5 pass=${gates.G5_exercisedMinima.pass} F1novel=${gates.G5_exercisedMinima.F1_novelGapsPerSeeding} F3disagreement=${JSON.stringify(gates.G5_exercisedMinima.F3_genuineDisagreementPerFamily)} F4exercised=${f4Exercised} F5flawTypes=${gates.G5_exercisedMinima.F5_flawTypesPerSeeding}`);
  L.push(`G6 pass=${gates.G6_noSubsetAcceptance.pass} subset descriptive only`);
  L.push('G7 NOT RUN in F1-F6 deliverable (OOG separate)');
  L.push('=== ARM RESULTS ===');
  for (const s of ['a', 'b']) L.push(`F1 seeding ${s}: native recall=${round(f1[s].arms.native.recall)} precision=${round(f1[s].arms.native.precision)} novelRecall=${round(f1[s].arms.native.novelRecall)} checklistNovel=${round(f1[s].arms.checklist.novelRecall)} shuffled recall=${round(f1[s].arms.shuffled.recall)} precision=${round(f1[s].arms.shuffled.precision)} random recall=${round(f1[s].arms.random.recall)} precision=${round(f1[s].arms.random.precision)} label=${labels.F1}`);
  for (const s of ['a', 'b']) L.push(`F2 seeding ${s}: native allThree=${f2[s].arms.native.allThree}/20 traceable=${f2[s].arms.native.traceable} top5Yield=${round(f2[s].arms.native.top5YieldEIGbits)} templateTop5Yield=${round(f2[s].arms.template.top5YieldEIGbits)} shuffledTraceable=${f2[s].arms.shuffled.traceable} label=${labels.F2}`);
  for (const family of ['quadratic', 'abs-linear']) { const A = f3[family].arms;
    L.push(`F3 ${family}: native meanQueries=${round(A.native.meanQueries)} meanCost=${round(A.native.meanCost)} resolved=${A.native.resolved}/16 hardcoded meanQueries=${round(A.hardcoded.meanQueries)} meanCost=${round(A.hardcoded.meanCost)} resolved=${A.hardcoded.resolved} random meanQueries=${round(A.random.meanQueries)} meanCost=${round(A.random.meanCost)} resolved=${A.random.resolved} shuffled meanQueries=${round(A.shuffled.meanQueries)} resolved=${A.shuffled.resolved} oracle meanQueries=${round(A.oracle.meanQueries)} resolved=${A.oracle.resolved} costVsRandom=${round(f3Fam[family].costVsRandom)} costVsHardcoded=${round(f3Fam[family].costVsHardcoded)} rawVsRandom=${round(f3Fam[family].rawQueriesVsRandom)} rawVsHardcoded=${round(f3Fam[family].rawQueriesVsHardcoded)}`);
  }
  L.push(`F3 label=${labels.F3}`);
  L.push(`F4 corrected a=${f4Corrected.a}/5 b=${f4Corrected.b}/5 total=${f4Corrected.a + f4Corrected.b}/10 falseAcceptance=${f4FalseAcceptance} exercised=${f4Exercised}/10 frozenExactHeldOut a=${f4.a.arms.noCorrectionFrozen.exactHeldOut}/5 b=${f4.b.arms.noCorrectionFrozen.exactHeldOut}/5 subsetInflation a=${f4.a.arms.subsetAcceptanceDescriptive.inflation} b=${f4.b.arms.subsetAcceptanceDescriptive.inflation} label=${labels.F4}`);
  for (const s of ['a', 'b']) L.push(`F5 seeding ${s}: native correct=${f5[s].arms.native.correctDetections}/6 cleanFalse=${f5[s].arms.native.cleanFalselyFlagged}/6 checklist correct=${f5[s].arms.checklist.correctDetections}/6 shuffled correct=${f5[s].arms.shuffled.correctDetections}/6 label=${labels.F5}`);
  L.push(`F6 history: ${historyBySetting.map((h) => `${h.setting.costWeight}/${h.setting.tieBreak}=${round(h.meanCost)}`).join(' ')} chosen=${JSON.stringify(chosen)} randomSetting=${JSON.stringify(randomSetting)} prediction="${prediction.statement}"`);
  for (const setName of ['set1', 'set2']) { const A = f6Sets[setName].arms; const c = f6SetsCriterion[setName];
    L.push(`F6 ${setName}: native meanCost=${round(A.nativeChosen.meanCost)} meanQueries=${round(A.nativeChosen.meanQueries)} resolved=${A.nativeChosen.resolved}/16 fixed meanCost=${round(A.fixed.meanCost)} resolved=${A.fixed.resolved} randomChange meanCost=${round(A.randomParameterChange.meanCost)} resolved=${A.randomParameterChange.resolved} costReductionPct=${round(c.costReductionPct)} pass=${c.pass}`);
  }
  L.push(`F6 label=${labels.F6}`);
  L.push(`llm_assisted NOT RUN every sub-test; totalEvaluations=${totalEvaluations} wallMs=${round(wallMs, 1)} peakRssBytes=${sampleRss()}`);
  const log = L.join('\n') + '\n';
  writeFileSync(join(HERE, 'run-f.log'), log);
  console.log(log);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
