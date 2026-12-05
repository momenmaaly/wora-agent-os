/**
 * WORA Personal — versioned ASI candidate hypotheses.
 *
 * These are explicitly unverified hypotheses, not discoveries. Each candidate
 * carries prior art, a mechanism, a measurable prediction, risks, resource
 * requirements and a falsification criterion. The catalog is static and
 * versioned so a later experiment can cite exactly what it tested.
 */
import { getOsDb, newId, nowIso, audit } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';

export const ASI_HYPOTHESES_VERSION = '1.0.0';
export type AsiPathType = 'orchestration' | 'training' | 'architecture' | 'hybrid';

export interface AsiPriorArt {
  title: string;
  url: string;
  relation: string;
  difference: string;
}

export interface AsiHypothesis {
  schemaVersion: '1.0';
  catalogVersion: string;
  id: string;
  name: string;
  thesis: string;
  pathType: AsiPathType;
  status: 'unverified_hypothesis';
  priorArt: AsiPriorArt[];
  priorArtSimilarity: number;
  assumptions: string[];
  mechanism: string[];
  expectedMeasurableEffect: string[];
  risks: string[];
  falsificationCriteria: string[];
  requiredResources: {
    freeLocal: string[];
    paidCompute: string[];
    data: string[];
    models: string[];
  };
  nextExperiment: string;
}

const HYPOTHESES: AsiHypothesis[] = [
  {
    schemaVersion: '1.0', catalogVersion: ASI_HYPOTHESES_VERSION,
    id: 'asi-h-contextual-orchestration',
    name: 'Contextual Orchestration Ladder (COL)',
    thesis: 'A verifier-gated, context-scoped evidence ledger can raise verified task completion per unit cost without changing model weights.',
    pathType: 'orchestration', status: 'unverified_hypothesis',
    priorArt: [
      { title: 'ReAct: Synergizing Reasoning and Acting in Language Models', url: 'https://arxiv.org/abs/2210.03629', relation: 'Interleaves reasoning with tool actions.', difference: 'COL adds a durable outcome ledger and context-conditioned method eligibility rather than per-episode prompting.' },
      { title: 'Reflexion: Language Agents with Verbal Reinforcement Learning', url: 'https://arxiv.org/abs/2303.11366', relation: 'Uses verbal feedback from failures to improve later attempts.', difference: 'COL stores structured, trusted tool outcomes with context relevance and excludes operational failures from method learning.' },
      { title: 'Toolformer: Language Models Can Teach Themselves to Use Tools', url: 'https://arxiv.org/abs/2302.04761', relation: 'Learns when to call APIs.', difference: 'COL does not train the model; it routes among existing deterministic and model tools and verifies outputs independently.' },
    ],
    priorArtSimilarity: 0.55,
    assumptions: [
      'Independent verification is available for the target task family.',
      'Context features (problem structure, constraints, input traits) are observable before tool selection.',
      'A single trusted failure should lower confidence without eliminating a still-compatible method.',
    ],
    mechanism: [
      'Extract problem structure and input traits before planning.',
      'Score compatible methods using context-scoped Beta-smoothed evidence and cost/feasibility terms.',
      'Execute the selected method through the existing tool registry and verifier.',
      'Append a redacted outcome record; operational failures remain visible but are excluded from method suitability.',
    ],
    expectedMeasurableEffect: [
      'Higher verified task completion on held-out structured tasks than fixed routing.',
      'Lower false acceptance of invalid solver outputs than an executor-trusting baseline.',
      'Fewer repeated failures after context-specific negative evidence.',
    ],
    risks: [
      'Small or biased evidence samples can still mis-rank methods.',
      'Verifier coverage is narrower than the tool catalog.',
      'Orchestration-only gains may plateau without stronger base models.',
    ],
    falsificationCriteria: [
      'No verified-completion advantage over first-compatible routing on the declared holdout.',
      'Any regression in constraint preservation or security checks.',
      'Context-scoped evidence performs no better than pooled global history under controlled misleading histories.',
    ],
    requiredResources: {
      freeLocal: ['Existing CPU tools', 'SQLite evidence store', 'Independent verifier'],
      paidCompute: [], data: ['Structured benchmark cases'], models: ['Optional local model for planning; not required for deterministic tools'],
    },
    nextExperiment: 'routing_under_constraints',
  },
  {
    schemaVersion: '1.0', catalogVersion: ASI_HYPOTHESES_VERSION,
    id: 'asi-h-verified-experience-replay',
    name: 'Verified Experience Replay for Continual Learning (VERA)',
    thesis: 'Fine-tuning a small local model on verifier-approved trajectories with replay and negative examples improves held-out tool-use success at fixed inference cost.',
    pathType: 'training', status: 'unverified_hypothesis',
    priorArt: [
      { title: 'Training language models to follow instructions with human feedback', url: 'https://arxiv.org/abs/2203.02155', relation: 'Uses preference feedback to shape model behavior.', difference: 'VERA uses automatic verifier outcomes and stores both successful and rejected trajectories, not human preference labels.' },
      { title: 'Direct Preference Optimization: Your Language Model is Secretly a Reward Model', url: 'https://arxiv.org/abs/2305.18290', relation: 'Trains on preferred/rejected pairs without a separate reward model.', difference: 'VERA constructs pairs from independent verification and replay, and gates promotion on held-out task performance.' },
      { title: 'Voyager: An Open-Ended Embodied Agent with Large Language Models', url: 'https://arxiv.org/abs/2305.16291', relation: 'Accumulates reusable skills in an open-ended environment.', difference: 'VERA targets model-weight updates with catastrophic-forgetting checks; it does not assume an embodied environment.' },
    ],
    priorArtSimilarity: 0.6,
    assumptions: [
      'A sufficiently large set of verifier-approved trajectories can be collected without leaking secrets or private data.',
      'A small local model can be trained within an owner-approved compute budget.',
      'Held-out tasks can be kept disjoint from training and replay data.',
    ],
    mechanism: [
      'Capture redacted task, tool-call and verified-outcome trajectories.',
      'Balance successful and failed trajectories; add replay from earlier distributions.',
      'Fine-tune a small local model with a held-out split and forgetting checks.',
      'Promote only if held-out verified success improves at matched inference budget.',
    ],
    expectedMeasurableEffect: [
      'Higher held-out verified tool-use success than the base model.',
      'No more than a declared regression on retained tasks.',
      'Better calibration of when to call a tool versus answer directly.',
    ],
    risks: [
      'Training on verifier-approved but narrow data can overfit the verifier.',
      'Catastrophic forgetting and data contamination.',
      'Compute cost can exceed value; this hypothesis may be rejected on cost-effectiveness.',
    ],
    falsificationCriteria: [
      'No held-out improvement at matched inference budget.',
      'Regression above the declared tolerance on retained tasks.',
      'Gains disappear when the verifier is removed from evaluation.',
    ],
    requiredResources: {
      freeLocal: ['Existing CPU for data preparation', 'Existing local model for baseline evaluation'],
      paidCompute: ['Owner-approved GPU hours for fine-tuning', 'Owner-approved evaluation runs'],
      data: ['Verifier-approved trajectories', 'Held-out task set', 'Replay buffer'],
      models: ['Small open-weight base model', 'Optional adapter training stack'],
    },
    nextExperiment: 'verified_replay_pilot',
  },
  {
    schemaVersion: '1.0', catalogVersion: ASI_HYPOTHESES_VERSION,
    id: 'asi-h-world-model-planning',
    name: 'Verifier-Coupled World-Model Planning (VCWMP)',
    thesis: 'A learned latent world model with verifier-coupled rollouts improves sample efficiency and transfer on structured planning tasks compared with model-free policies.',
    pathType: 'architecture', status: 'unverified_hypothesis',
    priorArt: [
      { title: 'Mastering Diverse Domains through World Models (DreamerV3)', url: 'https://arxiv.org/abs/2301.04104', relation: 'Learns a latent world model and trains policies in imagination.', difference: 'VCWMP couples imagined plans to an external deterministic verifier before execution and records falsification evidence.' },
      { title: 'Mastering Atari, Go, Chess and Shogi by Planning with a Learned Model (MuZero)', url: 'https://arxiv.org/abs/1911.08265', relation: 'Learns a model and plans with tree search.', difference: 'VCWMP targets tool-rich software/science tasks where a symbolic verifier can reject infeasible imagined plans.' },
      { title: 'Mastering the game of Go without human knowledge (AlphaZero)', url: 'https://arxiv.org/abs/1712.01815', relation: 'Combines learned models with search and self-play.', difference: 'VCWMP does not assume a self-play game or a perfect simulator; verifier coverage is partial and must be measured.' },
    ],
    priorArtSimilarity: 0.5,
    assumptions: [
      'A useful latent state can be learned from structured task traces.',
      'An external verifier can reject a meaningful fraction of invalid imagined plans.',
      'Transfer tasks share structure without sharing exact answers.',
    ],
    mechanism: [
      'Encode task state and candidate actions into a latent model.',
      'Roll out competing plans in imagination and score them with the learned model.',
      'Send high-value plans to the deterministic verifier before execution.',
      'Train on verified outcomes and record where imagination and verification disagree.',
    ],
    expectedMeasurableEffect: [
      'Higher success per environment step than a model-free baseline.',
      'Positive transfer to held-out structured tasks.',
      'Lower verifier rejection rate after training, without hiding rejected plans.',
    ],
    risks: [
      'Model error can produce confident but infeasible plans.',
      'Verifier gaps can create false confidence.',
      'Training and simulation cost may dominate near-term value.',
    ],
    falsificationCriteria: [
      'No sample-efficiency advantage over a model-free baseline on held-out tasks.',
      'Verifier rejection rate does not improve with more imagined rollouts.',
      'Transfer performance is at or below the baseline.',
    ],
    requiredResources: {
      freeLocal: ['Existing CPU simulators', 'Deterministic verifiers', 'Small synthetic environments'],
      paidCompute: ['Owner-approved GPU hours for world-model training', 'Owner-approved large-scale rollout evaluation'],
      data: ['Structured planning traces', 'Held-out transfer tasks'],
      models: ['Latent world model', 'Policy/value network'],
    },
    nextExperiment: 'world_model_pilot',
  },
  {
    schemaVersion: '1.0', catalogVersion: ASI_HYPOTHESES_VERSION,
    id: 'asi-h-calibrated-deliberation',
    name: 'Calibrated Multi-Agent Deliberation (CMAD)',
    thesis: 'A cost-matched critic/debate protocol with explicit calibration improves factuality and uncertainty estimates over a single agent.',
    pathType: 'hybrid', status: 'unverified_hypothesis',
    priorArt: [
      { title: 'AI safety via debate', url: 'https://arxiv.org/abs/1805.00899', relation: 'Uses adversarial debate for scalable oversight.', difference: 'CMAD adds verifier-backed evidence and cost matching, and measures calibration rather than only judge preference.' },
      { title: 'Improving Factuality and Reasoning in Language Models through Multiagent Debate', url: 'https://arxiv.org/abs/2305.14325', relation: 'Multiple agents debate to improve answers.', difference: 'CMAD requires a falsifiable evidence trail and rejects unverifiable consensus.' },
      { title: 'Self-Consistency Improves Chain of Thought Reasoning in Language Models', url: 'https://arxiv.org/abs/2203.11171', relation: 'Samples multiple reasoning paths and votes.', difference: 'CMAD uses heterogeneous critics and external checks rather than homogeneous sampling.' },
    ],
    priorArtSimilarity: 0.6,
    assumptions: [
      'Critics can be made sufficiently independent to reduce correlated errors.',
      'Token and latency budgets can be matched to the single-agent baseline.',
      'Calibration can be measured on held-out questions with known answers or verifier outcomes.',
    ],
    mechanism: [
      'Generate an answer and explicit uncertainty from a primary agent.',
      'Run independent critics with different evidence and tool access.',
      'Require claims to cite verifier output or a source; unresolved disagreement is reported, not averaged away.',
      'Score factuality and calibration against held-out ground truth at matched cost.',
    ],
    expectedMeasurableEffect: [
      'Higher held-out factuality than a single agent at matched token budget.',
      'Better calibration (lower Brier score) for confidence.',
      'More correct abstentions on unverifiable questions.',
    ],
    risks: [
      'Debate can amplify confident errors or collapse to consensus.',
      'Cost can exceed the value of the improvement.',
      'Judge or critic bias can create false rigor.',
    ],
    falsificationCriteria: [
      'No factuality or calibration gain at matched cost.',
      'Higher false confidence on unverifiable questions.',
      'Gains disappear when the judge is swapped or blinded.',
    ],
    requiredResources: {
      freeLocal: ['Existing local model for pilot runs', 'Verifier-backed question set'],
      paidCompute: ['Owner-approved model API or GPU budget for matched-cost evaluation'],
      data: ['Held-out factuality and calibration set', 'Unverifiable-question set'],
      models: ['Primary model', 'Independent critic models'],
    },
    nextExperiment: 'calibrated_deliberation_pilot',
  },
];

export function listAsiHypotheses(): AsiHypothesis[] {
  return HYPOTHESES.map((hypothesis) => redactSecrets(hypothesis).value);
}

export function getAsiHypothesis(id: string): AsiHypothesis | null {
  return listAsiHypotheses().find((hypothesis) => hypothesis.id === id) ?? null;
}

/** Persist the catalog as versioned artifacts and candidate knowledge records.
 *  Re-running is idempotent; knowledge records stay candidates. */
export function seedAsiHypotheses(workspaceId: string, actor = 'asi-program'): { artifactId: string; knowledgeIds: string[]; version: string } {
  const db = getOsDb();
  const catalog = listAsiHypotheses();
  const stamp = nowIso();
  const existing = db.prepare("SELECT id FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-hypotheses' AND name = ?")
    .get(workspaceId, `asi-hypotheses:v${ASI_HYPOTHESES_VERSION}`) as { id?: string } | undefined;
  let artifactId = existing?.id ?? '';
  if (!artifactId) {
    artifactId = newId('asi');
    db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
      VALUES (?, NULL, ?, ?, 'asi-hypotheses', ?, ?)`)
      .run(artifactId, workspaceId, `asi-hypotheses:v${ASI_HYPOTHESES_VERSION}`, JSON.stringify({ version: ASI_HYPOTHESES_VERSION, hypotheses: catalog }), stamp);
  }
  const knowledgeIds = catalog.map((hypothesis) => recordKnowledge({
    workspaceId, kind: 'hypothesis', title: `asi-hypothesis:${hypothesis.id}`,
    content: `${hypothesis.name}: ${hypothesis.thesis} Mechanism: ${hypothesis.mechanism.join(' ')} Falsification: ${hypothesis.falsificationCriteria.join(' ')}`,
    provenance: `asi-hypotheses:${ASI_HYPOTHESES_VERSION}`,
    sourceUrl: hypothesis.priorArt[0]?.url ?? null,
    confidence: 0.35,
    relatedType: 'asi-hypothesis', relatedId: hypothesis.id,
    evidence: {
      pathType: hypothesis.pathType, priorArt: hypothesis.priorArt, priorArtSimilarity: hypothesis.priorArtSimilarity,
      assumptions: hypothesis.assumptions, expectedMeasurableEffect: hypothesis.expectedMeasurableEffect,
      risks: hypothesis.risks, falsificationCriteria: hypothesis.falsificationCriteria,
      requiredResources: hypothesis.requiredResources, nextExperiment: hypothesis.nextExperiment,
    },
    actor,
  }).id);
  audit(db, { workspaceId, actor, action: 'asi.hypotheses.seeded', subject: artifactId, detail: { version: ASI_HYPOTHESES_VERSION, count: catalog.length } });
  return { artifactId, knowledgeIds, version: ASI_HYPOTHESES_VERSION };
}
