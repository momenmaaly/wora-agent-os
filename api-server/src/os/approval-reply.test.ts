/**
 * WORA OS — the notice and the parser have to agree.
 *
 * The notice is written by approval-attention.ts and the reply is read by
 * approval-reply.ts. Two code paths, one contract: the number in the text is a
 * position in the mapping that was stored when the notice was sent. If those
 * drift, a decision lands on the wrong mission and the first anyone knows is the
 * wrong patch being pushed.
 *
 * These tests take the exact string the builder produces and feed replies to the
 * parser against the mapping the send path will store for it, so the two sides
 * are checked against each other rather than each against its own idea.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildAttentionMessage } = await import('./approval-attention.js');
const { parseApprovalReply, instructionLine, DECISION_WORDS } = await import('./approval-reply.js');

const item = (id: string, mission: string) => ({
  id, actionSummary: `Push scratch/gate#wora/${mission} to the remote.`, target: `scratch/gate#wora/${mission}`,
  amountUsd: null, expiresAt: null, minutesLeft: 1_440, toolId: 'code.push', actionClass: 'C',
});

const pending = [item('apr_first', 'msn_1111111111111111'), item('apr_second', 'msn_2222222222222222')];
const notice = buildAttentionMessage({ pending, expired: [] });
/** What the send path stores with the message it sends. */
const mapping = { messageId: '9001', approvalIds: pending.map((entry) => entry.id) };

test('the two-item notice numbers its items 1 and 2, and the mapping follows that order', () => {
  assert.match(notice, /^وورا عايزة موافقتك: حاجتين مستنيين\.$/mu);
  assert.match(notice, /^1\. /mu);
  assert.match(notice, /^2\. /mu);
  assert.deepEqual(mapping.approvalIds, ['apr_first', 'apr_second']);
});

test('"1 ok" resolves to the first request and to nothing else', () => {
  const intents = parseApprovalReply({ text: '1 ok', mapping });
  assert.equal(intents.length, 1, 'one reply, one decision');
  assert.deepEqual(intents[0], { kind: 'decision', decision: 'approved', approvalId: 'apr_first', index: 1 });
});

test('"٢ ok" is the second request, because Arabic-Indic digits are the same number', () => {
  const intents = parseApprovalReply({ text: '٢ ok', mapping });
  assert.equal(intents.length, 1);
  assert.deepEqual(intents[0], { kind: 'decision', decision: 'approved', approvalId: 'apr_second', index: 2 });
});

test('"2 لا" is a denial of the second request', () => {
  const intents = parseApprovalReply({ text: '2 لا', mapping });
  assert.equal(intents.length, 1);
  assert.deepEqual(intents[0], { kind: 'decision', decision: 'denied', approvalId: 'apr_second', index: 2 });
});

test('one message can answer both requests, and each lands on its own', () => {
  const intents = parseApprovalReply({ text: '1 ok 2 لا', mapping });
  assert.deepEqual(intents, [
    { kind: 'decision', decision: 'approved', approvalId: 'apr_first', index: 1 },
    { kind: 'decision', decision: 'denied', approvalId: 'apr_second', index: 2 },
  ]);
});

test('a bare answer with two requests open is refused rather than guessed', () => {
  const intents = parseApprovalReply({ text: 'تمام', mapping });
  assert.equal(intents[0]!.kind, 'ambiguous');
});

test('a bare answer with one request open is accepted', () => {
  const single = { messageId: '9002', approvalIds: ['apr_first'] };
  assert.deepEqual(parseApprovalReply({ text: 'تمام', mapping: single }), [
    { kind: 'decision', decision: 'approved', approvalId: 'apr_first', index: 1 },
  ]);
});

test('a number that was never in that notice resolves to nothing', () => {
  const intents = parseApprovalReply({ text: '7 ok', mapping });
  assert.equal(intents[0]!.kind, 'stale');
});

test('a reply with no notice attached resolves to nothing rather than to the newest one', () => {
  const intents = parseApprovalReply({ text: '1 ok', mapping: null });
  assert.equal(intents[0]!.kind, 'stale');
});

test('a number with no decision, and a message with no decision, both come back as reasons', () => {
  assert.equal(parseApprovalReply({ text: '1', mapping })[0]!.kind, 'ambiguous');
  assert.equal(parseApprovalReply({ text: 'مرحبا', mapping })[0]!.kind, 'unrecognised');
});

test('two contradictory answers for the same number are refused', () => {
  const intents = parseApprovalReply({ text: '1 ok 1 لا', mapping });
  assert.equal(intents[0]!.kind, 'ambiguous');
});

test('the numeral in the text is a position, so the same reply on a shorter notice would hit another request', () => {
  // The guard against this is the mapping being stored per message, not the
  // number alone: the same "2 ok" on a one-item notice is out of range.
  const shorter = { messageId: '9003', approvalIds: ['apr_first'] };
  assert.equal(parseApprovalReply({ text: '2 ok', mapping: shorter })[0]!.kind, 'stale');
});

/*
 * The instruction line and the parser must not disagree. A notice that tells him
 * to send something the parser refuses is a question that cannot be answered,
 * and he has no way to tell that from a bot that is broken.
 */
test('every word the instruction line names is a word the parser decides', () => {
  const mapping = { messageId: 'm1', approvalIds: ['apr_1'] };
  const yes = parseApprovalReply({ text: DECISION_WORDS.approved, mapping });
  assert.equal(yes.length, 1);
  assert.equal(yes[0]!.kind, 'decision');
  assert.equal(yes[0]!.kind === 'decision' && yes[0]!.decision, 'approved');
  const no = parseApprovalReply({ text: DECISION_WORDS.denied, mapping });
  assert.equal(no[0]!.kind, 'decision');
  assert.equal(no[0]!.kind === 'decision' && no[0]!.decision, 'denied');
});

test('a one-request instruction carries no number, so there is nothing to get wrong', () => {
  const line = instructionLine(1);
  assert.doesNotMatch(line, /\d/u, 'one request needs no position, and a digit is a second way to get it wrong');
  assert.match(line, new RegExp(DECISION_WORDS.approved, 'u'));
  assert.match(line, new RegExp(DECISION_WORDS.denied, 'u'));
});

test('a multi-request instruction shows one example, and that example decides the first request', () => {
  const line = instructionLine(3);
  const example = line.match(/مثال: (\d+) (\S+?)\./u);
  assert.ok(example, 'the line has to show a whole example, not two halves that look like 1-yes and 1-no');
  const mapping = { messageId: 'm2', approvalIds: ['apr_1', 'apr_2', 'apr_3'] };
  const parsed = parseApprovalReply({ text: `${example![1]} ${example![2]}`, mapping });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.kind, 'decision');
  assert.equal(parsed[0]!.kind === 'decision' && parsed[0]!.approvalId, 'apr_1');
  assert.equal(parsed[0]!.kind === 'decision' && parsed[0]!.decision, 'approved');
  // And the number on its own is not an answer: the word decides, the number selects.
  assert.equal(parseApprovalReply({ text: '1', mapping })[0]!.kind, 'ambiguous');
});
