/**
 * WORA OS — the block's half of the notice path.
 *
 * A pending approval carries the window he set, one hour for a class C push, and
 * the poll that owns the Telegram credential is dispatched at five-hour
 * boundaries. An approval created just after a poll therefore dies hours before
 * anyone could be told about it. The block is the process that knows the approval
 * exists, and it already holds a token with `actions: write` (it dispatches the
 * pacer with it), so it dispatches the poll in the same run.
 *
 * This module is the decision and the call. The workflow step that runs it sits
 * after the block's own checkpoint upload, because the poll restores the release
 * and would otherwise read a store that does not have the approval in it yet.
 */
import { announcedApprovalIds, pendingApprovalQueue } from './approval-attention.js';

export interface OwnerPollDispatchResult {
  /** True only when GitHub accepted the dispatch and a run was created. */
  dispatched: boolean;
  /** The approvals that had no notice yet, which is why the poll was called. */
  approvals: string[];
  status: number | null;
  error: string | null;
}

/**
 * Pending approvals with no notice recorded for them. This is the condition for
 * dispatching the poll, and it is read from the store rather than from the block's
 * own run: an approval whose dispatch failed on an earlier run is still waiting,
 * and the next block that sees it tries again.
 */
export function unannouncedPendingApprovals(workspaceId: string, now: Date = new Date()): string[] {
  const announced = new Set(announcedApprovalIds(workspaceId));
  return pendingApprovalQueue(workspaceId, now)
    .map((item) => item.id)
    .filter((id) => !announced.has(id));
}

export async function dispatchOwnerPoll(input: {
  workspaceId: string;
  fetchImpl?: typeof fetch;
  token?: string;
  repository?: string;
  apiUrl?: string;
  workflow?: string;
  now?: Date;
}): Promise<OwnerPollDispatchResult> {
  const approvals = unannouncedPendingApprovals(input.workspaceId, input.now ?? new Date());
  if (approvals.length === 0) return { dispatched: false, approvals, status: null, error: null };
  const token = (input.token ?? process.env['GITHUB_TOKEN'] ?? '').trim();
  const repository = (input.repository ?? process.env['GITHUB_REPOSITORY'] ?? '').trim();
  const apiUrl = (input.apiUrl ?? process.env['GITHUB_API_URL'] ?? 'https://api.github.com').trim().replace(/\/$/u, '');
  const workflow = input.workflow ?? 'wora-owner-inbox.yml';
  if (!token || !repository) {
    // Named, not guessed at: the notice waits for the next boundary and the block
    // log says why.
    return { dispatched: false, approvals, status: null, error: 'no token or repository in the environment, so the poll cannot be dispatched' };
  }
  const doFetch = input.fetchImpl ?? fetch;
  try {
    const response = await doFetch(`${apiUrl}/repos/${repository}/actions/workflows/${workflow}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    const status = response.status;
    return {
      dispatched: status === 204,
      approvals,
      status,
      error: status === 204 ? null : `the dispatch was refused with HTTP ${String(status)}`,
    };
  } catch (error) {
    return { dispatched: false, approvals, status: null, error: error instanceof Error ? error.message : String(error) };
  }
}
