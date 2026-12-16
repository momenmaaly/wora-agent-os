/**
 * The research generator, connected to the owner's objective and run by the block.
 *
 * It writes the objective into the store as the master mission once, asks the planner
 * for candidates derived from that objective, refuses any proposal that cannot be
 * judged, puts the survivors through the same promotion gate as everything else, and
 * files at most MAX_FILED_PER_BLOCK of the validated ones into the queue the drain
 * works from. Filing more than the drain can finish would make the queue grow faster
 * than it empties, which is worse than an idle one.
 *
 * Every line it prints is a count or an id, plus the title of what it produced, so the
 * block log says what was emitted rather than that something ran.
 */
import { getActiveMasterMission, addBacklogItem, registerMasterMission } from '../os/mission-runtime.js';
import { ensureLabMasterMission, LAB_OBJECTIVE } from '../os/lab-objective.js';
import { ensureSeedQuestion, SEED_QUESTION } from '../os/lab-seed-question.js';
import { generateResearchBacklog, insertResearchCandidate, promoteBacklogItem } from '../os/research-loop.js';
import { MAX_FILED_PER_BLOCK, missionObjectiveFor, parseProposals, proposalPrompt } from '../os/research-generation.js';
import { invokeWithProviderChain, resolvePlannerConfig, PlannerHttpError } from '../os/planner.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? 'window').trim() || 'window';
const actor = 'research-generator';
const wanted = Math.max(1, Math.min(Number(process.env['WORA_RESEARCH_CANDIDATES'] ?? '4') || 4, 8));

const lab = ensureLabMasterMission(workspaceId, (spec) => {
  const master = registerMasterMission(workspaceId, { ...spec, status: 'active', phase: 'discovery' }, actor);
  return { id: master.id, version: master.version };
});
console.log(`RESEARCH_MASTER ${JSON.stringify(lab)}`);

const created: Array<{ id: string; title: string; kind: string; source: string }> = [];
// The owner's own question comes first, ahead of anything the generator invents.
const seed = ensureSeedQuestion(workspaceId);
if (seed.item) created.push({ id: seed.item.id, title: seed.item.title, kind: seed.item.suggestedKind, source: 'owner-question' });
console.log(`RESEARCH_SEED ${JSON.stringify({ id: seed.item?.id ?? null, created: seed.created, missingMeasure: SEED_QUESTION.missingMeasure })}`);
const rejected: Array<{ title: string; reason: string }> = [];
const promoted: Array<{ id: string; kind: string; manifest: string }> = [];

// 1. Candidates derived from the objective, if a planner is configured.
const config = resolvePlannerConfig();
if ('error' in config) {
  console.log(`RESEARCH_PLANNER unavailable=${JSON.stringify(config.error.slice(0, 160))}`);
} else {
  try {
    const prompt = proposalPrompt(LAB_OBJECTIVE, wanted);
    // The chain, not one provider: a 429 from the primary must not end the work while a
    // second configured provider is answering.
    const { reply, provider, model } = await invokeWithProviderChain(prompt.system, prompt.user);
    const verdict = parseProposals(reply.text);
    rejected.push(...verdict.rejected);
    for (const proposal of verdict.accepted) {
      const item = insertResearchCandidate(workspaceId, actor, {
        title: proposal.title, question: proposal.question,
        provenance: `lab-objective:${lab.id}:v${lab.version}`, sourceKind: 'objective',
        suggestedKind: proposal.kind as never,
        expectedInformationGain: proposal.expectedInformationGain, feasibility: proposal.feasibility, relevance: proposal.relevance,
        costTier: 'free-local', successCriteria: proposal.successCriteria, failureCriteria: proposal.failureCriteria,
      });
      if (item) created.push({ id: item.id, title: item.title, kind: item.suggestedKind, source: 'objective' });
      else rejected.push({ title: proposal.title, reason: 'the same question is already in the backlog' });
    }
    console.log(`RESEARCH_PROPOSED ${JSON.stringify({ provider, model, proposed: verdict.accepted.length + verdict.rejected.length, accepted: verdict.accepted.length })}`);
  } catch (error) {
    // The body, not only the status: a 429's own text names the quota and the window it
    // resets in, and without it a rate limit and a misconfiguration read the same.
    const detail = error instanceof PlannerHttpError ? `${error.message}: ${error.detail.slice(0, 300)}` : error instanceof Error ? error.message.slice(0, 300) : String(error);
    console.log(`RESEARCH_PLANNER failed=${JSON.stringify(detail)}`);
  }
}

// 2. The deterministic sources, so a model outage still produces work from the store.
const built = generateResearchBacklog({ workspaceId, actor, max: 8 });
for (const item of built.created) created.push({ id: item.id, title: item.title, kind: item.suggestedKind, source: item.sourceKind });

// 3. The same gate as everything else: no criteria or no holdout means no mission.
for (const item of created) {
  try {
    const manifest = promoteBacklogItem({ workspaceId, backlogId: item.id, actor });
    promoted.push({ id: item.id, kind: manifest.kind, manifest: manifest.id });
  } catch (error) {
    rejected.push({ title: item.title, reason: `promotion refused: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}` });
  }
}

// 4. File a bounded number into the queue the drain works from.
const master = getActiveMasterMission(workspaceId);
let filed = 0;
const filedIds: string[] = [];
if (!master) {
  console.log('RESEARCH_NOT_FILED {"why":"no active master mission"}');
} else {
  // The owner's question is filed first and at the top of the queue; the generator's own
  // candidates fill what is left of the cap.
  const ordered = [...promoted].sort((a, b) => (a.id === seed.item?.id ? -1 : b.id === seed.item?.id ? 1 : 0));
  for (const item of ordered.slice(0, MAX_FILED_PER_BLOCK)) {
    const backlog = addBacklogItem(workspaceId, master.id, {
      /* What this item actually does is summarise text with a frequency-based extractor, and
         that plan is deterministic by design. Filing it requiresModel: true made the record
         report a contradiction as a failure: the item required a model, its plan could not
         have one, so every one of these was recorded failed with its task completed - twelve
         of twelve in one window, all of them work that had happened. The flag is false, and
         the title says summarise rather than research, because that is what runs. */
      title: `Summarise: ${item.kind} (${item.id})`,
      objective: missionObjectiveFor({ id: item.id, suggestedKind: item.kind, sourceKind: item.id === seed.item?.id ? 'owner-question' : 'objective' }),
      kind: 'research', requiresModel: false, priority: item.id === seed.item?.id ? 200 : 90,
    }, actor);
    filed += 1;
    filedIds.push(backlog.id);
  }
}

console.log(`RESEARCH_GENERATOR ${JSON.stringify({
  masterId: lab.id, created: created.length, promoted: promoted.length, rejected: rejected.length,
  filed, filedIds, cap: MAX_FILED_PER_BLOCK, deterministicCreated: built.created.length, deterministicReason: built.reason,
})}`);
for (const item of created) console.log(`RESEARCH_ITEM ${JSON.stringify({ id: item.id, kind: item.kind, source: item.source, title: item.title.slice(0, 160) })}`);
for (const item of rejected.slice(0, 12)) console.log(`RESEARCH_REJECTED ${JSON.stringify({ title: item.title.slice(0, 120), reason: item.reason.slice(0, 240) })}`);
