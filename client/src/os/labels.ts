import type { MissionSummary, OsTask, OutcomeStatus } from './api.js';

type Translate = (path: string) => string;
type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const MISSION_STATUS: Record<MissionSummary['status'], string> = {
  planning: 'statusPlanning', running: 'statusRunning', paused: 'statusPaused', awaiting_approval: 'statusAwaitingApproval',
  completed: 'statusCompleted', failed: 'statusFailed', cancelled: 'statusCancelled',
};

const TASK_STATUS: Record<OsTask['status'], string> = {
  created: 'taskCreated', planned: 'taskPlanned', assigned: 'taskAssigned', running: 'taskRunning', reviewing: 'taskReviewing',
  completed: 'taskCompleted', failed: 'taskFailed', blocked: 'taskBlocked', cancelled: 'taskCancelled',
};

export function missionStatusLabel(t: Translate, status: MissionSummary['status']): string {
  return t(`execution.${MISSION_STATUS[status]}`);
}

export function taskStatusLabel(t: Translate, status: OsTask['status']): string {
  return t(`execution.${TASK_STATUS[status]}`);
}

export function outcomeStatusLabel(t: Translate, status: OutcomeStatus | string): string {
  if (status === 'verified') return t('execution.outcomeVerified');
  if (status === 'partially_verified') return t('execution.outcomePartiallyVerified');
  if (status === 'failed') return t('execution.outcomeFailed');
  if (status === 'unverified') return t('execution.outcomeUnverified');
  if (status === 'degraded') return t('execution.outcomeDegraded');
  if (status === 'requires_human_review') return t('execution.outcomeRequiresReview');
  if (status === 'pending') return t('execution.outcomePending');
  if (status === 'blocked') return t('execution.outcomeBlocked');
  return status || t('execution.outcomeUnknown');
}

/** A degraded outcome means the work finished on a plan no model chose. It must
 *  never read like a clean success in a list or a badge. */
export function outcomeTone(status: OutcomeStatus | string | null | undefined): Tone {
  if (status === 'verified') return 'success';
  if (status === 'degraded') return 'warning';
  if (status === 'failed') return 'danger';
  if (status === 'partially_verified' || status === 'unverified' || status === 'requires_human_review') return 'warning';
  return 'neutral';
}

export function verificationStatusLabel(t: Translate, result: string): string {
  if (result === 'passed') return t('execution.verificationPassed');
  if (result === 'failed') return t('execution.verificationFailed');
  if (result === 'inconclusive') return t('execution.verificationInconclusive');
  return result || t('execution.verificationUnknown');
}

export function riskLabel(t: Translate, risk: string): string {
  if (risk === 'high') return t('execution.riskHigh');
  if (risk === 'medium') return t('execution.riskMedium');
  if (risk === 'low') return t('execution.riskLow');
  return risk;
}

export function missionTone(status: MissionSummary['status']): Tone {
  if (status === 'completed') return 'success';
  if (status === 'failed' || status === 'cancelled') return 'danger';
  if (status === 'awaiting_approval' || status === 'paused') return 'warning';
  if (status === 'running' || status === 'planning') return 'brand';
  return 'neutral';
}

export function taskTone(status: OsTask['status']): Tone {
  if (status === 'completed') return 'success';
  if (status === 'failed' || status === 'cancelled') return 'danger';
  if (status === 'blocked') return 'warning';
  if (status === 'running' || status === 'reviewing') return 'brand';
  return 'neutral';
}

/**
 * The mission-list pill. A completed mission reads clean only when its outcome is
 * verified; a degraded, unverified or partially verified outcome must not look
 * like a clean success at a glance.
 */
export function missionPillTone(status: MissionSummary['status'], outcome?: string): Tone {
  if (status === 'completed' && outcome !== undefined && outcome !== 'verified') {
    return outcome === 'failed' ? 'danger' : 'warning';
  }
  return missionTone(status);
}

/** What the pill says. A completed mission names its outcome unless it is verified. */
export function missionPillLabel(t: Translate, status: MissionSummary['status'], outcome?: string): string {
  const statusText = missionStatusLabel(t, status);
  if (status === 'completed' && outcome !== undefined && outcome !== 'verified') {
    return `${statusText} · ${outcomeStatusLabel(t, outcome)}`;
  }
  return statusText;
}
