/**
 * WORA OS — reading his answer to an approval notice.
 *
 * The notice is written by one code path and the reply is read by another, and
 * that is exactly where they drift: the text says 1 and 2, the mapping holds the
 * ids in the order the notice numbered them, and if those two ever disagree the
 * first anyone knows is a decision landing on the wrong mission.
 *
 * So the number in the text is a position, never an id, and the mapping is
 * stored when the notice is sent and matched through the message he replied to.
 * A number from a notice we no longer hold resolves to nothing rather than to
 * whatever now happens to be at that position.
 *
 * He writes Arabic and answers in one word, so both scripts are accepted, as are
 * the Arabic-Indic digits his keyboard produces even though the notice prints
 * Western ones. Anything not understood comes back as a reason rather than as
 * silence, because a channel that ignores a message teaches him it is broken.
 */

export interface NoticeMapping {
  /** The Telegram message id of the notice he replied to. */
  messageId: string;
  /** Approval ids in the order the notice numbered them. */
  approvalIds: string[];
}

export type ReplyIntent =
  | { kind: 'decision'; decision: 'approved' | 'denied'; approvalId: string; index: number }
  | { kind: 'ambiguous'; reason: string }
  | { kind: 'stale'; reason: string }
  | { kind: 'unrecognised'; reason: string };

/** Arabic-Indic and Eastern Arabic-Indic digits to ASCII, so ٢ and 2 are the same number. */
export function normaliseDigits(text: string): string {
  return text.replace(/[\u0660-\u0669]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/gu, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

export const YES = new Set([
  'ok', 'okay', 'okey', 'approve', 'approved', 'yes', 'y', 'تمام', 'موافق', 'موافقة', 'موافقه', 'نعم',
  'اوك', 'أوك', 'اوكي', 'أوكي', 'ماشي', 'ايوه', 'أيوه', 'اكد', 'أكد',
]);
export const NO = new Set([
  'no', 'n', 'deny', 'denied', 'reject', 'cancel', 'لا', 'لأ', 'لاء', 'رفض', 'مرفوض', 'ارفض', 'أرفض',
  'الغاء', 'إلغاء', 'الغي', 'ألغي',
]);

function decisionWord(token: string): 'approved' | 'denied' | null {
  if (YES.has(token)) return 'approved';
  if (NO.has(token)) return 'denied';
  return null;
}

/** Strip punctuation and case so "1 ok." and "١ تمام،" read the same. */
function tokens(text: string): string[] {
  return normaliseDigits(text)
    .toLowerCase()
    .replace(/[.,!?؟،;:"'()\[\]]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean);
}

/**
 * One message can carry more than one decision ("1 ok 2 no"), because asking him
 * to send two messages to answer two questions is how a reply gets half sent.
 */
export function parseApprovalReply(input: { text: string; mapping: NoticeMapping | null }): ReplyIntent[] {
  if (!input.mapping) {
    return [{ kind: 'stale', reason: 'this reply is not attached to a notice I still hold, so I cannot tell which request it answers' }];
  }
  const ids = input.mapping.approvalIds;
  if (!ids.length) return [{ kind: 'stale', reason: 'the notice it answers had no requests in it' }];
  const list = tokens(input.text);
  if (!list.length) return [{ kind: 'unrecognised', reason: 'the message was empty' }];

  const decisions = new Map<number, 'approved' | 'denied'>();
  const conflicts = new Set<number>();
  const unknownNumbers = new Set<number>();
  let bareDecision: 'approved' | 'denied' | null = null;
  let bareCount = 0;

  for (let index = 0; index < list.length; index += 1) {
    const token = list[index]!;
    if (/^\d+$/u.test(token)) {
      const position = Number(token);
      // The decision word may come before or after the number, and nothing else
      // is needed in the message.
      const before = index > 0 ? decisionWord(list[index - 1]!) : null;
      const after = index + 1 < list.length ? decisionWord(list[index + 1]!) : null;
      const decision = after ?? before;
      if (!decision) {
        return [{ kind: 'ambiguous', reason: `I read the number ${token} but not whether you mean ok or no` }];
      }
      if (position < 1 || position > ids.length) {
        unknownNumbers.add(position);
        continue;
      }
      const existing = decisions.get(position);
      if (existing && existing !== decision) conflicts.add(position);
      else decisions.set(position, decision);
      continue;
    }
    const decision = decisionWord(token);
    if (decision) {
      bareDecision = decision;
      bareCount += 1;
    }
  }

  if (unknownNumbers.size) {
    return [{ kind: 'stale', reason: `there is no request number ${[...unknownNumbers].join(', ')} in the notice this answers, which listed ${ids.length}` }];
  }
  if (conflicts.size) {
    return [{ kind: 'ambiguous', reason: `you gave two answers for request ${[...conflicts].join(', ')}, so I have not acted on either` }];
  }
  if (decisions.size) {
    return [...decisions.entries()]
      .sort(([a], [b]) => a - b)
      .map(([position, decision]) => ({ kind: 'decision' as const, decision, approvalId: ids[position - 1]!, index: position }));
  }
  if (bareDecision) {
    if (ids.length === 1) return [{ kind: 'decision', decision: bareDecision, approvalId: ids[0]!, index: 1 }];
    if (bareCount > 1) return [{ kind: 'ambiguous', reason: 'I read more than one answer without a number to attach it to' }];
    return [{ kind: 'ambiguous', reason: `there are ${ids.length} requests in that notice, so tell me which one: for example 1 ok` }];
  }
  return [{ kind: 'unrecognised', reason: 'I did not read a decision in that. Reply with the number and ok or no, for example 1 ok' }];
}

/**
 * The two words the instruction names, and the only ones it may name.
 *
 * They are exported so the sentence and the parser are built from one list: a
 * notice that tells him to reply with something the parser refuses is a question
 * that cannot be answered, and it is the same class of bug as a notice that
 * promises an interval the schedule does not keep.
 */
export const DECISION_WORDS = { approved: 'تمام', denied: 'لا' } as const;

/**
 * The instruction line, generated from what the parser actually accepts.
 *
 * With one request there is nothing to number: the parser decides a bare word,
 * and a bare word is what he would type anyway. With more than one the number is
 * the request, not the answer - `1` selects and `تمام` decides - so the line
 * shows one example rather than two halves that look like 1-yes and 1-no.
 */
export function instructionLine(count: number): string {
  const yes = DECISION_WORDS.approved;
  const no = DECISION_WORDS.denied;
  if (count <= 1) return `رد بـ ${yes} أو ${no}.`;
  return `رد برقم الطلب وبعده ${yes} أو ${no}، مثال: 1 ${yes}.`;
}

/** What the confirmation and the correction message say they accept. */
export function acceptanceLine(count: number): string {
  return count === 1
    ? 'اقبل: 1 ok أو 1 لا'
    : `اقبل: رقم الطلب وبعده ok أو لا، مثال 1 ok (عندك ${count} طلبات)`;
}
