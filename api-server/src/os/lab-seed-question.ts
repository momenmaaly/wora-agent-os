/**
 * The owner's first research question, seeded ahead of anything the generator invents.
 *
 * He asked for a way of representing a problem and deciding that is not next-token
 * prediction, because a better version of next-token prediction is a better version of
 * what exists rather than a different kind. The token model may be used as a tool; what
 * must not be token-based is the representation and the decision.
 *
 * What can be judged today is the accuracy half: the existing routing kernel already
 * runs a declared development set and four held-out cases and reports selection
 * accuracy on them. What cannot be judged today is the cost half, because no kernel
 * records what a case cost: there is no per-case model-call, token or wall-clock metric
 * in any kernel, so "cheaper because it does not think in tokens" has nothing to stand
 * on yet. The item says so in its own criteria rather than pretending the measure
 * exists, and adding that metric is the first thing the work needs.
 */
import { insertResearchCandidate, type ResearchBacklogItem } from './research-loop.js';

export const SEED_QUESTION_PROVENANCE = 'owner-question:non-token-representation:v1';

export const SEED_QUESTION = {
  title: 'Represent and decide without next-token prediction, and beat the token path on the same held-out cases',
  question: 'Can a representation of a problem, and a decision procedure over it, that is not next-token prediction reach at least the selection accuracy of the current token-model path on the four declared held-out cases (assignment with a side constraint, TSP, VRP, Bayes update), in the same run, with the token model used only as a tool and never as the decider? The answer counts either way: a negative result is a finding.',
  hypothesis: 'A representation that encodes the problem structure directly, and a decision procedure that searches or checks over that structure, can match the token path on held-out selection accuracy without the decision being produced by next-token prediction.',
  kind: 'routing_holdout',
  successCriteria: [
    'Both arms are run on the same four declared held-out cases in the same run, and both accuracy numbers are recorded',
    'The non-token arm reaches at least the token arm selection_accuracy on those held-out cases',
    'The non-token arm decision is produced by the representation and its procedure, not by next-token prediction; the token model may appear only as a tool that the procedure calls',
    'A negative result is recorded with its numbers and kept: if the non-token arm does not beat or match the token arm, that is a finding, not a failed run and not a setup problem',
  ],
  failureCriteria: [
    'Any held-out case entered the design, the tuning or the prompt of either arm',
    'The "non-token" arm is the same token model under a different prompt, so the comparison measures wording rather than representation',
    'The decision in the non-token arm is produced by next-token prediction',
    'A negative result is dropped, hidden, or reported only as a paragraph without the held-out numbers',
    'A positive result is claimed without the per-case held-out numbers from the same run',
  ],
  holdoutCases: ['assignment-side-constraint', 'tsp', 'vrp', 'bayes'],
  // What the claim needs and the measure does not have yet, kept with the item so it
  // cannot drift into a claim the store cannot judge.
  missingMeasure: 'No research kernel records a per-case cost (model calls, tokens or wall-clock) for either arm, so the cost half of the claim cannot be judged today. Adding that metric to the routing kernel is required before any statement about expense can be made.',
} as const;

export function ensureSeedQuestion(workspaceId: string, actor = 'owner-question'): { item: ResearchBacklogItem | null; created: boolean } {
  const item = insertResearchCandidate(workspaceId, actor, {
    title: SEED_QUESTION.title,
    question: SEED_QUESTION.question,
    provenance: SEED_QUESTION_PROVENANCE,
    sourceKind: 'owner-question',
    suggestedKind: SEED_QUESTION.kind as never,
    expectedInformationGain: 0.9,
    feasibility: 0.8,
    relevance: 1,
    costTier: 'free-local',
    successCriteria: [...SEED_QUESTION.successCriteria],
    failureCriteria: [...SEED_QUESTION.failureCriteria],
  });
  return { item, created: Boolean(item) };
}
