/**
 * Turning the laboratory objective into candidates that can be judged.
 *
 * The model proposes; this module decides what counts as a candidate at all. A proposal
 * without a success criterion, a failure criterion and at least one held-out case is
 * refused here, before it can reach the promotion gate, so the gate is never the only
 * thing standing between a vague idea and a mission. The prose a proposal carries is
 * for a human reading the backlog; the mission that later runs it is told the item's id
 * and kind, not the model's sentences.
 */
export interface ProposedCandidate {
  title: string;
  question: string;
  hypothesis: string;
  kind: string;
  successCriteria: string[];
  failureCriteria: string[];
  holdoutCases: string[];
  expectedInformationGain: number;
  feasibility: number;
  relevance: number;
}

export interface ProposalVerdict { accepted: ProposedCandidate[]; rejected: Array<{ title: string; reason: string }> }

/** Kinds the research loop has a kernel for; anything else is mapped to one of these. */
const KINDS = ['routing_holdout', 'verification_mutation', 'language_roundtrip', 'extension_manifest_integrity'] as const;

export const MAX_FILED_PER_BLOCK = 3;

const text = (value: unknown, max = 400): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value: unknown, max = 12): string[] => (Array.isArray(value) ? value.map((entry) => text(entry, 200)).filter(Boolean).slice(0, max) : []);
const score = (value: unknown, fallback: number): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : fallback;
};

/**
 * Read what the model wrote, and refuse anything that cannot be judged.
 * The JSON may arrive inside a code fence or with prose around it, so the first array
 * is taken rather than the whole reply.
 */
export function parseProposals(raw: string): ProposalVerdict {
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) return { accepted: [], rejected: [{ title: '(no array)', reason: 'the reply carried no JSON array' }] };
  let parsed: unknown;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { return { accepted: [], rejected: [{ title: '(unparseable)', reason: 'the JSON array did not parse' }] }; }
  if (!Array.isArray(parsed)) return { accepted: [], rejected: [{ title: '(not an array)', reason: 'the reply was not an array of candidates' }] };
  const accepted: ProposedCandidate[] = [];
  const rejected: ProposalVerdict['rejected'] = [];
  for (const entry of parsed.slice(0, 24)) {
    const item = (entry ?? {}) as Record<string, unknown>;
    const title = text(item['title'], 180);
    const question = text(item['question'], 1_000);
    const successCriteria = list(item['successCriteria']);
    const failureCriteria = list(item['failureCriteria']);
    const holdoutCases = list(item['holdoutCases']);
    const kind = text(item['kind'], 60);
    const why: string[] = [];
    if (title.length < 8) why.push('no usable title');
    if (question.length < 20) why.push('no question a run could answer');
    if (!successCriteria.length) why.push('no success criterion');
    if (!failureCriteria.length) why.push('no failure criterion');
    if (!holdoutCases.length) why.push('no held-out case');
    if (why.length) { rejected.push({ title: title || '(untitled)', reason: why.join('; ') }); continue; }
    accepted.push({
      title, question, hypothesis: text(item['hypothesis'], 400),
      kind: (KINDS as readonly string[]).includes(kind) ? kind : 'routing_holdout',
      successCriteria, failureCriteria, holdoutCases,
      expectedInformationGain: score(item['expectedInformationGain'], 0.6),
      feasibility: score(item['feasibility'], 0.6),
      relevance: score(item['relevance'], 0.7),
    });
  }
  return { accepted, rejected };
}

/**
 * What a mission is told about one filed item. Derived from our own fields: the item id
 * and its kind, never the proposal's prose, so the model's sentences cannot become an
 * instruction to another model.
 */
export function missionObjectiveFor(item: { id: string; suggestedKind: string; sourceKind: string }): string {
  return `Run the registered research experiment for backlog item ${item.id} (kind ${item.suggestedKind}, source ${item.sourceKind}). `
    + `The item's manifest in the research store carries its hypothesis, its development and held-out cases, its metrics and its stopping criteria: read them from there, run the experiment once, and record the result with its limitations. `
    + 'Do not reuse a held-out case as a development case, and do not treat a result the manifest validation rejects as evidence. '
    + 'Acceptance: a completed research run is stored for that item with its metrics and limitations, and its held-out cases are the ones the manifest declared.';
}

export function proposalPrompt(objective: string, count: number): { system: string; user: string } {
  return {
    system: 'You propose bounded, falsifiable research experiments. You reply with a JSON array only, no prose.',
    user: [
      `The laboratory objective is: ${objective}`,
      '',
      `Propose ${count} candidate experiments that would move that objective forward and could be run here with no paid compute.`,
      'Each element must be an object with exactly these keys:',
      '{"title": string, "question": string, "hypothesis": string, "kind": one of "routing_holdout" | "verification_mutation" | "language_roundtrip" | "extension_manifest_integrity", "successCriteria": string[], "failureCriteria": string[], "holdoutCases": string[], "expectedInformationGain": number 0-1, "feasibility": number 0-1, "relevance": number 0-1}',
      'Rules: successCriteria and failureCriteria must each name the observation that would settle it; failureCriteria must name what would falsify the hypothesis, not a restatement of success; holdoutCases must name at least one case that never entered the design of the method.',
      'Reply with the array and nothing else.',
    ].join('\n'),
  };
}
