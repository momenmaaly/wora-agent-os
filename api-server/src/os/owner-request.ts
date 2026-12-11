/**
 * A request he writes to the bot, turned into a queue item.
 *
 * Not a mission and not a second executor: the item goes into the same backlog the
 * queue already drains, so it goes through the same gate, the same leases and the
 * same recording as everything else. Anything else would be a second path with its
 * own failure modes, and the accounting defect of 11 December lived in the mission
 * path.
 *
 * Two rules shape the parse. His words are the objective, not a rewrite of them:
 * he writes in Egyptian Arabic and a paraphrase that reads well in English can be
 * the wrong request. And a greeting or a question about the system is not a
 * mission, so it is answered and nothing is queued.
 */
import { addBacklogItem, getActiveMasterMission, listBacklog, listMasterMissions, registerMasterMission, type BacklogKind } from './mission-runtime.js';
import { DECISION_WORDS, YES, NO } from './approval-reply.js';

export type OwnerMessageKind = 'request' | 'greeting' | 'question' | 'decision-like' | 'empty';

export interface OwnerRequest {
  kind: OwnerMessageKind;
  /** His words, trimmed. The objective when the message is a request. */
  objective: string;
  /** A target the message names, when it names one: a URL, a repository, a file path. */
  target: string | null;
  /** The first 80 characters of the objective, for the queue title. */
  title: string;
}

const GREETINGS = new Set([
  'سلام', 'سلام عليكم', 'السلام عليكم', 'صباح الخير', 'مساء الخير', 'هاي', 'أهلا', 'اهلا', 'ازيك', 'إزيك',
  'hi', 'hello', 'hey', 'good morning', 'good evening',
]);

/** A question about the system itself, not work to do. Matched as whole phrases. */
const SYSTEM_QUESTION = /(?:^|\s)(?:إيه|ايه|what|how)\s+(?:أخبارك|اخبارك|الدنيا|الحالة|status|الوضع|شغال|بتعمل|you doing)(?:\s|$)|^(?:\?+|؟+)$/u;

/* Most specific first: a URL, then a path that names a file, then a bare path. A
   looser pattern first would cut "src/os/parse.mjs" down to "src/os". */
const TARGET = /(?:https?:\/\/[^\s]+|\b[\w.-]+\/[\w.-]*\/[\w.-]*\.[a-z0-9]{1,5}\b|\b[\w-]+\.(?:ts|tsx|js|mjs|json|md|yml|yaml)\b|\b[\w.-]+\/[\w.-]+\b)/u;

function normalise(text: string): string {
  return text.trim().replace(/\s+/gu, ' ');
}

/** What the message is, read from its words and nothing else. */
export function classifyOwnerMessage(raw: string): OwnerRequest {
  const objective = normalise(raw ?? '');
  const title = objective.slice(0, 80);
  if (!objective) return { kind: 'empty', objective: '', target: null, title: '' };
  const lowered = objective.toLowerCase().replace(/[!.،,]+$/u, '').trim();
  if (GREETINGS.has(lowered)) return { kind: 'greeting', objective, target: null, title };
  /* A decision word on its own, or a number in front of one, is an approval that
     lost its notice: it is answered as such and never becomes work. "ماشي" is in
     the yes set and in his dialect it is approval most of the time and a shrug the
     rest, so it must not turn into a queue item either way. */
  const stripped = lowered.replace(/^\d+\s*/u, '').trim();
  const decisionWord = YES.has(lowered) || NO.has(lowered) || YES.has(stripped) || NO.has(stripped);
  if (decisionWord || /^\d+$/u.test(lowered)) {
    return { kind: 'decision-like', objective, target: null, title };
  }
  if (SYSTEM_QUESTION.test(lowered)) return { kind: 'question', objective, target: null, title };
  const match = objective.match(TARGET);
  return { kind: 'request', objective, target: match ? match[0] : null, title };
}

/** What a greeting or a system question gets: one line, nothing queued. */
export const GREETING_LINE = 'أهلاً. اكتب الطلب اللي عايزه وأنفذه في البلوك الجاي، وهقولك فهمت إيه.';

/** What a queued request gets: what was understood, that it is queued, and when it runs. */
export function requestEchoLine(request: OwnerRequest, queued: boolean, reason: string | null): string {
  if (!queued) return `مقدرتش أحطه في الطابور: ${reason ?? 'سبب غير معروف'}.`;
  const understood = request.target
    ? `فهمت إنك عايز: ${request.objective} (على ${request.target}).`
    : `فهمت إنك عايز: ${request.objective}.`;
  return `${understood}\nحطيته في الطابور، وينفذ في البلوك الجاي. مش هقولك خلص قبل ما يخلص.`;
}

export interface EnqueueResult {
  queued: boolean;
  backlogId: string | null;
  masterId: string | null;
  reason: string | null;
}

const KIND: BacklogKind = 'operations';

/**
 * Put the request in the queue.
 *
 * The poll writes its offset after the handling returns, so a crash in between
 * replays the same update. The same words from the same owner are therefore the
 * same request: an open item with that objective is returned instead of a second
 * one being created, so a replay cannot double-queue his work.
 */
export function enqueueOwnerRequest(input: {
  workspaceId: string;
  text: string;
  actor: string;
}): EnqueueResult {
  const request = classifyOwnerMessage(input.text);
  if (request.kind !== 'request') return { queued: false, backlogId: null, masterId: null, reason: `not a request: ${request.kind}` };
  try {
    const master = getActiveMasterMission(input.workspaceId)
      ?? listMasterMissions(input.workspaceId, 1)[0]
      ?? registerMasterMission(input.workspaceId, {
        key: 'mission-queue',
        title: 'Mission queue',
        objective: 'Keep one queue of work a runner picks up and executes without a person.',
        objectives: [{ title: 'Owner requests', priority: 100, milestones: [], backlog: [] }],
      }, input.actor);
    const existing = listBacklog(input.workspaceId, master.id).find((entry) => entry.track === 'owner-request'
      && entry.objective === request.objective
      && !['completed', 'failed', 'cancelled'].includes(entry.status));
    if (existing) return { queued: true, backlogId: existing.id, masterId: master.id, reason: null };
    const item = addBacklogItem(input.workspaceId, master.id, {
      title: request.title,
      objective: request.objective,
      kind: KIND,
      track: 'owner-request',
      priority: 100,
      requiresModel: true,
      status: 'ready',
    }, input.actor);
    return { queued: true, backlogId: item.id, masterId: master.id, reason: null };
  } catch (error) {
    return { queued: false, backlogId: null, masterId: null, reason: error instanceof Error ? error.message : String(error) };
  }
}
