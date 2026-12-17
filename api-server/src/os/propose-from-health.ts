/**
 * The machine proposes its own next question.
 *
 * Until now every item in the queue was put there by someone else: a person, a health run, a
 * recovery pass. The work the machine chose for itself is the difference between a queue
 * drainer and something that decides what to work on, and the record has to show which is
 * which - so a proposal is an ordinary backlog item with requested_by 'agent' and nothing
 * else. It goes through the same plan, the same repair guard, the same verification and the
 * same failure path; there is no second execution path for work the machine picked.
 *
 * The candidates come from what the machine already measured: the health findings it filed.
 * A finding is a real failing check on a real commit, which makes it the one kind of work the
 * machine can propose without inventing anything.
 *
 * Ranking, in this order, on keys that are all readable from the rows:
 *   proven     seen on more than one health run, so it is not a one-off
 *   unblocks   other open findings in the same file, so one fix closes more than one
 *   untried    never proposed before; a fingerprint that has had its proposals is not first
 *   newest     the most recent sighting breaks a tie
 * Cost is not scored. Nothing measures what a file costs to repair, and a made-up cost would
 * rank candidates on a number the machine invented - the same defect as a plan asserting output
 * it has not seen. What would make it measurable is a per-file duration from the suite run.
 */
import { addBacklogItem } from './mission-runtime.js';
import { listFindings, objectiveFor, titleFor, type HealthFinding } from './health-findings.js';
import { getOsDb } from './db.js';

/** How many times one fingerprint may be proposed before the machine stops choosing it. */
export const PROPOSAL_CAP = 2;

const OPEN_ITEM_STATUSES = ['pending', 'ready', 'running'];

export interface ProposalCandidate {
  fingerprint: string;
  file: string;
  test: string;
  kind: string;
  proven: boolean;
  unblocks: number;
  untried: boolean;
  lastSeenAt: string;
}

export interface ProposalOutcome {
  proposed: boolean;
  reason: string;
  candidate: ProposalCandidate | null;
  itemId: string | null;
  considered: number;
}

/** Positive when `a` should be proposed before `b`. Exported so the order is testable on its own. */
export function compareCandidates(a: ProposalCandidate, b: ProposalCandidate): number {
  if (a.proven !== b.proven) return a.proven ? 1 : -1;
  if (a.unblocks !== b.unblocks) return a.unblocks - b.unblocks;
  if (a.untried !== b.untried) return a.untried ? 1 : -1;
  return a.lastSeenAt.localeCompare(b.lastSeenAt);
}

export function chooseCandidate(candidates: ProposalCandidate[]): ProposalCandidate | null {
  if (!candidates.length) return null;
  return [...candidates].sort(compareCandidates).at(-1) ?? null;
}

function openItemFor(workspaceId: string, fingerprint: string): { id: string; status: string } | null {
  const placeholders = OPEN_ITEM_STATUSES.map(() => '?').join(',');
  const row = getOsDb().prepare(
    `SELECT id, status FROM os_master_mission_backlog WHERE workspace_id = ? AND status IN (${placeholders})
       AND id IN (SELECT backlog_id FROM os_health_findings WHERE workspace_id = ? AND fingerprint = ? AND backlog_id IS NOT NULL AND state = 'open') LIMIT 1`,
  ).get(workspaceId, ...OPEN_ITEM_STATUSES, workspaceId, fingerprint) as { id: string; status: string } | undefined;
  return row ?? null;
}

function proposalsFor(workspaceId: string, fingerprint: string): number {
  const row = getOsDb().prepare(
    `SELECT COUNT(*) AS n FROM os_master_mission_backlog
       WHERE workspace_id = ? AND requested_by = 'agent'
         AND id IN (SELECT backlog_id FROM os_health_findings WHERE workspace_id = ? AND fingerprint = ? AND backlog_id IS NOT NULL AND state = 'open')`,
  ).get(workspaceId, workspaceId, fingerprint) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

/**
 * Propose one item, or say why not.
 *
 * The caller decides when this may run - the drain calls it only when the queue has nothing
 * ready, which is what keeps a proposal from competing with queued work - and this function
 * proposes at most one item per call.
 */
export function proposeFromHealth(input: {
  workspaceId: string;
  masterId: string;
  actor: string;
  repoDir?: string;
}): ProposalOutcome {
  const findings = listFindings(input.workspaceId, 'open');
  if (!findings.length) return { proposed: false, reason: 'no open health finding to propose from', candidate: null, itemId: null, considered: 0 };
  const perFile = new Map<string, number>();
  for (const finding of findings) perFile.set(finding.file, (perFile.get(finding.file) ?? 0) + 1);
  const candidates: ProposalCandidate[] = [];
  const skipped: string[] = [];
  for (const finding of findings) {
    if (openItemFor(input.workspaceId, finding.fingerprint)) { skipped.push(`${finding.fingerprint}: already open in the queue`); continue; }
    const proposed = proposalsFor(input.workspaceId, finding.fingerprint);
    if (proposed >= PROPOSAL_CAP) { skipped.push(`${finding.fingerprint}: proposed ${proposed} times, at the cap`); continue; }
    candidates.push({
      fingerprint: finding.fingerprint,
      file: finding.file,
      test: finding.test,
      kind: finding.kind,
      // Seen on two different health runs: the row keeps the first and the last sighting, so a
      // difference between them is the only evidence of a second run that a finding carries.
      proven: Boolean(finding.firstSeenAt) && Boolean(finding.lastSeenAt) && finding.firstSeenAt !== finding.lastSeenAt,
      unblocks: Math.max(0, (perFile.get(finding.file) ?? 1) - 1),
      untried: proposed === 0,
      lastSeenAt: finding.lastSeenAt,
    });
  }
  const candidate = chooseCandidate(candidates);
  if (!candidate) {
    return { proposed: false, reason: `nothing to propose: ${skipped.length ? skipped.join('; ') : 'no candidate survived the filters'}`, candidate: null, itemId: null, considered: findings.length };
  }
  const finding = findings.find((entry) => entry.fingerprint === candidate.fingerprint) as HealthFinding;
  const item = addBacklogItem(input.workspaceId, input.masterId, {
    title: titleFor(finding),
    // No source frame is stored on the finding, so the objective says it cannot name a file
    // rather than handing the planner one derived from the test's name.
    objective: objectiveFor(finding, input.repoDir ?? 'repo/wora-agent-os'),
    kind: 'engineering',
    requiresModel: true,
    priority: 120,
    requestedBy: 'agent',
  }, input.actor);
  return {
    proposed: true,
    reason: `proposed ${candidate.fingerprint} (${candidate.proven ? 'proven' : 'seen once'}, unblocks ${candidate.unblocks}, ${candidate.untried ? 'untried' : 'proposed before'})`,
    candidate,
    itemId: item.id,
    considered: findings.length,
  };
}
