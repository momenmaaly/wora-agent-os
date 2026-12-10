/**
 * WORA Personal — durable owner briefings and two-way voice escalation.
 *
 * Briefings are generated from persisted records only. A scheduled row is not
 * a delivered call: delivery requires an explicitly configured telephony
 * provider and public webhook base URL, and remains visibly blocked otherwise.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { notificationStatus, sendOwnerMessage, type NotifyResult } from './notify.js';

export const BRIEFING_TIMEZONE = 'Africa/Cairo';
export const BRIEFING_HOUR = 22;

export type BriefingStatus = 'scheduled' | 'ready' | 'delivery_blocked' | 'delivered' | 'failed';
export type DeliveryStatus = 'not_attempted' | 'blocked' | 'initiated' | 'delivered' | 'failed';

export interface BriefingSections {
  accomplishments: string[];
  research: string[];
  models: string[];
  engineering: string[];
  missions: string[];
  health: string[];
  failures: string[];
  priorities: string[];
  ownerActions: string[];
}

export interface BriefingRecord {
  id: string;
  workspaceId: string;
  scheduledFor: string;
  timezone: string;
  status: BriefingStatus;
  summary: string;
  sections: BriefingSections;
  deliveryStatus: DeliveryStatus;
  deliveryError: string | null;
  attempts: number;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VoiceStatus {
  provider: 'twilio' | null;
  configured: boolean;
  delivery: 'ready' | 'blocked';
  missing: string[];
  publicWebhookConfigured: boolean;
  ownerPhoneConfigured: boolean;
  lastCall: Record<string, unknown> | null;
  limitations: string[];
}

interface TimerParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

function partsInZone(date: Date, timeZone = BRIEFING_TIMEZONE): TimerParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute'), second: value('second') };
}

/** Convert a wall-clock time in a named zone to UTC, correcting for the zone offset at the target. */
function zonedWallToUtc(parts: TimerParts, timeZone = BRIEFING_TIMEZONE): number {
  let guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second ?? 0);
  for (let attempt = 0; attempt < 3; attempt++) {
    const observed = partsInZone(new Date(guess), timeZone);
    if (observed.year === parts.year && observed.month === parts.month && observed.day === parts.day
      && observed.hour === parts.hour && observed.minute === parts.minute) return guess;
    const observedAsUtc = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute, observed.second);
    guess -= (observedAsUtc - guess);
  }
  return guess;
}

/** The next 22:00 Africa/Cairo occurrence strictly after `now`. */
export function nextBriefingAt(now = new Date(), timeZone = BRIEFING_TIMEZONE, hour = BRIEFING_HOUR): { iso: string; local: string } {
  const localNow = partsInZone(now, timeZone);
  let target = { ...localNow, hour, minute: 0, second: 0 };
  let utc = zonedWallToUtc(target, timeZone);
  if (utc <= now.getTime()) {
    target = { ...target, day: target.day + 1 };
    const base = new Date(Date.UTC(target.year, target.month - 1, target.day, 12, 0, 0));
    const observed = partsInZone(base, timeZone);
    target = { year: observed.year, month: observed.month, day: observed.day, hour, minute: 0, second: 0 };
    utc = zonedWallToUtc(target, timeZone);
  }
  return { iso: new Date(utc).toISOString(), local: `${String(target.year).padStart(4, '0')}-${String(target.month).padStart(2, '0')}-${String(target.day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:00 ${timeZone}` };
}

/** The slot that is currently due (today's 22:00 if it has passed; otherwise null). */
export function dueBriefingSlot(now = new Date(), timeZone = BRIEFING_TIMEZONE, hour = BRIEFING_HOUR): string | null {
  const p = partsInZone(now, timeZone);
  if (p.hour < hour) return null;
  const utc = zonedWallToUtc({ ...p, hour, minute: 0, second: 0 }, timeZone);
  return new Date(utc).toISOString();
}

function countSince(table: string, workspaceId: string, since: string, extra = ''): number {
  const row = getOsDb().prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ? AND created_at >= ? ${extra}`).get(workspaceId, since) as { n: number };
  return Number(row.n);
}

function missionRows(workspaceId: string, since: string, limit = 8): Array<{ id: string; objective: string; status: string }> {
  return getOsDb().prepare('SELECT id, objective, status FROM os_missions WHERE workspace_id = ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT ?')
    .all(workspaceId, since, limit) as Array<{ id: string; objective: string; status: string }>;
}

function dossierRows(workspaceId: string, since: string, limit = 8): Array<{ name: string; content: string }> {
  return getOsDb().prepare("SELECT name, content FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-dossier' AND created_at >= ? ORDER BY created_at DESC LIMIT ?")
    .all(workspaceId, since, limit) as Array<{ name: string; content: string }>;
}

function discoveryRows(workspaceId: string, since: string, limit = 8): Array<{ objective: string; status: string }> {
  return getOsDb().prepare('SELECT objective, status FROM os_discoveries WHERE workspace_id = ? AND created_at >= ? ORDER BY score DESC LIMIT ?')
    .all(workspaceId, since, limit) as Array<{ objective: string; status: string }>;
}

function engineeringRows(workspaceId: string, since: string, limit = 8): Array<{ objective: string; status: string; branch: string | null; pr_url: string | null }> {
  return getOsDb().prepare('SELECT objective, status, branch, pr_url FROM os_improvement_cycles WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?')
    .all(workspaceId, since, limit) as Array<{ objective: string; status: string; branch: string | null; pr_url: string | null }>;
}

function modelRows(workspaceId: string, since: string, limit = 8): Array<{ provider: string; model: string; status: string }> {
  return getOsDb().prepare('SELECT provider, model, status FROM os_model_probes WHERE workspace_id = ? AND checked_at >= ? ORDER BY checked_at DESC LIMIT ?')
    .all(workspaceId, since, limit) as Array<{ provider: string; model: string; status: string }>;
}

function failureRows(workspaceId: string, since: string): Array<{ action: string; subject: string; created_at: string }> {
  return getOsDb().prepare("SELECT action, subject, created_at FROM os_audit WHERE workspace_id = ? AND created_at >= ? AND (action LIKE '%.failed' OR action LIKE '%blocked%' OR action LIKE '%failure%') ORDER BY created_at DESC LIMIT 12")
    .all(workspaceId, since) as Array<{ action: string; subject: string; created_at: string }>;
}

/** Build a briefing from persisted records; no generated claim is accepted without a row. */
export function buildBriefingSections(workspaceId: string, now = new Date()): BriefingSections {
  const since = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const missions = missionRows(workspaceId, since);
  const dossiers = dossierRows(workspaceId, since);
  const discoveries = discoveryRows(workspaceId, since);
  const engineering = engineeringRows(workspaceId, since);
  const models = modelRows(workspaceId, since);
  const failures = failureRows(workspaceId, since);
  const completed = missions.filter((mission) => mission.status === 'completed');
  const active = missions.filter((mission) => ['planning', 'running', 'awaiting_approval', 'paused'].includes(mission.status));
  const pending = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_approvals WHERE workspace_id = ? AND status = 'pending'").get(workspaceId) as { n: number };
  const autonomy = getOsDb().prepare('SELECT enabled, failures FROM os_autonomy_state WHERE workspace_id = ?').get(workspaceId) as { enabled?: number; failures?: number } | undefined;
  return {
    accomplishments: [
      `${completed.length} mission(s) completed in the last 24 hours; ${countSince('os_tasks', workspaceId, since, "AND status = 'completed'")} task(s) completed.`,
      `${countSince('os_artifacts', workspaceId, since)} artifact(s) persisted.`,
    ],
    research: dossiers.length ? dossiers.map((row) => {
      const data = parseJson<Record<string, unknown>>(row.content, {});
      return `${String(data['id'] ?? row.name)}: ${String(data['status'] ?? 'unknown')}, ${Array.isArray(data['sources']) ? data['sources'].length : 0} source(s), ${Array.isArray(data['claims']) ? data['claims'].length : 0} claim(s).`;
    }) : ['No research dossier was completed in the last 24 hours.'],
    models: models.length ? models.map((row) => `${row.provider}/${row.model}: ${row.status}`) : ['No provider probe was recorded in the last 24 hours.'],
    engineering: engineering.length ? engineering.map((row) => `${row.objective}: ${row.status}${row.pr_url ? ` (${row.pr_url})` : ''}`) : ['No engineering cycle was recorded in the last 24 hours.'],
    missions: missions.length ? missions.map((row) => `${row.id} [${row.status}]: ${row.objective}`) : ['No mission activity in the last 24 hours.'],
    health: [
      `Autonomy: ${autonomy?.enabled ? 'enabled' : 'paused/stopped'}; recorded failures ${Number(autonomy?.failures ?? 0)}.`,
      `Pending approvals: ${Number(pending.n)}.`,
      `Database: ${process.env['WORA_OS_DB'] ?? 'data/wora-os.db'}.`,
    ],
    failures: failures.length ? failures.map((row) => `${row.action} on ${row.subject} at ${row.created_at}`) : ['No recorded failure or blocked audit event in the last 24 hours.'],
    priorities: discoveries.length ? discoveries.slice(0, 5).map((row) => `${row.status}: ${row.objective}`) : active.length ? active.map((row) => `Continue ${row.id}: ${row.objective}`) : ['Discover and score the next public objective.'],
    ownerActions: [
      Number(pending.n) > 0 ? `Review ${Number(pending.n)} pending approval(s).` : '',
      voiceStatus().configured ? '' : `Configure telephony for spoken delivery: ${voiceStatus().missing.join(', ')}.`,
    ].filter(Boolean),
  };
}

function briefingSummary(sections: BriefingSections): string {
  return [
    `WORA daily briefing for ${new Date().toISOString()}.`,
    ...sections.accomplishments,
    ...sections.research.slice(0, 3),
    ...sections.failures.slice(0, 3),
    ...sections.ownerActions,
  ].join(' ');
}

function viewBriefing(row: Record<string, unknown>): BriefingRecord {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), scheduledFor: String(row['scheduled_for']),
    timezone: String(row['timezone'] ?? BRIEFING_TIMEZONE), status: String(row['status']) as BriefingStatus,
    summary: String(row['summary'] ?? ''), sections: parseJson<BriefingSections>(String(row['sections'] ?? '{}'), emptySections()),
    deliveryStatus: String(row['delivery_status'] ?? 'not_attempted') as DeliveryStatus, deliveryError: row['delivery_error'] ? String(row['delivery_error']) : null,
    attempts: Number(row['attempts'] ?? 0), deliveredAt: row['delivered_at'] ? String(row['delivered_at']) : null,
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function emptySections(): BriefingSections {
  return { accomplishments: [], research: [], models: [], engineering: [], missions: [], health: [], failures: [], priorities: [], ownerActions: [] };
}

export function getBriefing(workspaceId: string, id: string): BriefingRecord | null {
  const row = getOsDb().prepare('SELECT * FROM os_briefings WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? viewBriefing(row) : null;
}

export function latestBriefing(workspaceId: string): BriefingRecord | null {
  const row = getOsDb().prepare('SELECT * FROM os_briefings WHERE workspace_id = ? ORDER BY scheduled_for DESC LIMIT 1').get(workspaceId) as Record<string, unknown> | undefined;
  return row ? viewBriefing(row) : null;
}

export function listBriefings(workspaceId: string, limit = 20): BriefingRecord[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_briefings WHERE workspace_id = ? ORDER BY scheduled_for DESC LIMIT ?').all(workspaceId, bounded) as unknown as Array<Record<string, unknown>>).map(viewBriefing);
}

export function generateBriefing(input: { workspaceId: string; actor: string; scheduledFor?: string; now?: Date }): BriefingRecord {
  const now = input.now ?? new Date();
  const scheduledFor = input.scheduledFor ?? now.toISOString();
  const sections = buildBriefingSections(input.workspaceId, now);
  const summary = briefingSummary(sections);
  const existing = getOsDb().prepare('SELECT * FROM os_briefings WHERE workspace_id = ? AND scheduled_for = ?').get(input.workspaceId, scheduledFor) as Record<string, unknown> | undefined;
  if (existing) {
    getOsDb().prepare(`UPDATE os_briefings SET summary = ?, sections = ?, status = 'ready', updated_at = ? WHERE id = ?`)
      .run(summary, JSON.stringify(sections), nowIso(), String(existing['id']));
    return viewBriefing(getOsDb().prepare('SELECT * FROM os_briefings WHERE id = ?').get(String(existing['id'])) as Record<string, unknown>);
  }
  const id = newId('brf');
  const stamp = nowIso();
  getOsDb().prepare(`INSERT INTO os_briefings (id, workspace_id, scheduled_for, timezone, status, summary, sections, delivery_status, attempts, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'ready', ?, ?, 'not_attempted', 0, ?, ?)`)
    .run(id, input.workspaceId, scheduledFor, BRIEFING_TIMEZONE, summary, JSON.stringify(sections), stamp, stamp);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor, action: 'briefing.generated', subject: id, detail: { scheduledFor, sections: Object.fromEntries(Object.entries(sections).map(([key, value]) => [key, value.length])) } });
  return getBriefing(input.workspaceId, id)!;
}

/* ─── Telephony provider and honest status ─── */
export function voiceStatus(env: NodeJS.ProcessEnv = process.env): VoiceStatus {
  const missing: string[] = [];
  for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'WORA_OWNER_PHONE', 'WORA_PUBLIC_BASE_URL']) {
    if (!env[key]?.trim()) missing.push(key);
  }
  const configured = missing.length === 0;
  const last = getOsDb().prepare('SELECT provider, provider_call_id, status, to_last4, error, started_at FROM os_voice_calls ORDER BY started_at DESC LIMIT 1').get() as Record<string, unknown> | undefined;
  return {
    provider: env['TWILIO_ACCOUNT_SID']?.trim() ? 'twilio' : null,
    configured,
    delivery: configured ? 'ready' : 'blocked',
    missing,
    publicWebhookConfigured: Boolean(env['WORA_PUBLIC_BASE_URL']?.trim()),
    ownerPhoneConfigured: Boolean(env['WORA_OWNER_PHONE']?.trim()),
    lastCall: last ?? null,
    limitations: [
      'No call is placed unless Twilio credentials, owner phone, and a public webhook base URL are configured.',
      'Paid telephony requires explicit owner financial approval before activation.',
      'A scheduled briefing is not proof of delivery; delivery status comes from the provider call record.',
    ],
  };
}

function signToken(value: string, secret: string, expiresAt: number): string {
  const body = `${value}.${expiresAt}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('hex')}`;
}

export function voiceToken(briefingId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = env['AUTH_SECRET'] ?? env['WORA_SECRET_KEY'];
  if (!secret) return null;
  return signToken(briefingId, secret, Date.now() + 2 * 60 * 60_000);
}

export function verifyVoiceToken(token: string, env: NodeJS.ProcessEnv = process.env): { ok: boolean; briefingId: string | null; reason: string } {
  const secret = env['AUTH_SECRET'] ?? env['WORA_SECRET_KEY'];
  if (!secret) return { ok: false, briefingId: null, reason: 'AUTH_SECRET is not configured; voice webhook tokens cannot be verified.' };
  const [briefingId, expiresRaw, signature] = token.split('.');
  if (!briefingId || !expiresRaw || !signature) return { ok: false, briefingId: null, reason: 'Malformed voice token.' };
  const expected = createHmac('sha256', secret).update(`${briefingId}.${expiresRaw}`).digest('hex');
  const left = Buffer.from(signature, 'utf8'); const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length || !timingSafeEqual(left, right)) return { ok: false, briefingId: null, reason: 'Invalid voice token signature.' };
  if (Number(expiresRaw) <= Date.now()) return { ok: false, briefingId: null, reason: 'Voice token expired.' };
  return { ok: true, briefingId, reason: 'valid' };
}

function xmlEscape(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;').replace(/'/gu, '&apos;');
}

export function briefingTwiml(briefing: BriefingRecord, baseUrl: string): string {
  const token = voiceToken(briefing.id);
  const action = `${baseUrl.replace(/\/$/u, '')}/api/os/voice/respond?token=${encodeURIComponent(token ?? '')}`;
  const text = `${briefing.summary} Say continue to discuss, or reply with an instruction.`.slice(0, 1_500);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Zeina" language="ar-EG">${xmlEscape(text)}</Say><Gather input="speech" language="ar-EG" speechTimeout="auto" action="${xmlEscape(action)}" method="POST"><Say voice="Polly.Zeina" language="ar-EG">${xmlEscape('هل تريد إضافة تعليمات؟')}</Say></Gather><Say voice="Polly.Zeina" language="ar-EG">${xmlEscape('شكرًا. انتهى التنبيه.')}</Say></Response>`;
}

export interface VoiceCallResult { status: 'initiated' | 'delivered' | 'failed' | 'blocked'; providerCallId: string | null; error: string | null }

/** Place a real Twilio call. Tests point WORA_TWILIO_API_BASE at a local server; no fake call is reported otherwise. */
export async function placeBriefingCall(input: { workspaceId: string; briefing: BriefingRecord; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch }): Promise<VoiceCallResult> {
  const env = input.env ?? process.env;
  const status = voiceStatus(env);
  const db = getOsDb();
  const callId = newId('call');
  if (!status.configured) {
    db.prepare(`INSERT INTO os_voice_calls (id, workspace_id, briefing_id, provider, status, to_last4, error, started_at, updated_at) VALUES (?, ?, ?, 'twilio', 'blocked', ?, ?, ?, ?)`)
      .run(callId, input.workspaceId, input.briefing.id, (env['WORA_OWNER_PHONE'] ?? '').slice(-4), status.missing.join(', '), nowIso(), nowIso());
    db.prepare(`UPDATE os_briefings SET delivery_status = 'blocked', delivery_error = ?, status = 'delivery_blocked', updated_at = ? WHERE id = ?`)
      .run(`Missing ${status.missing.join(', ')}`, nowIso(), input.briefing.id);
    return { status: 'blocked', providerCallId: null, error: status.missing.join(', ') };
  }
  const sid = env['TWILIO_ACCOUNT_SID']!.trim();
  const token = env['TWILIO_AUTH_TOKEN']!.trim();
  const baseUrl = env['WORA_TWILIO_API_BASE']?.replace(/\/$/u, '') ?? 'https://api.twilio.com';
  const publicBase = env['WORA_PUBLIC_BASE_URL']!.trim();
  const twimlToken = voiceToken(input.briefing.id, env);
  if (!twimlToken) {
    const error = 'AUTH_SECRET/WORA_SECRET_KEY is missing; cannot sign the voice webhook token.';
    db.prepare(`INSERT INTO os_voice_calls (id, workspace_id, briefing_id, provider, status, to_last4, error, started_at, updated_at) VALUES (?, ?, ?, 'twilio', 'blocked', ?, ?, ?, ?)`)
      .run(callId, input.workspaceId, input.briefing.id, (env['WORA_OWNER_PHONE'] ?? '').slice(-4), error, nowIso(), nowIso());
    return { status: 'blocked', providerCallId: null, error };
  }
  const body = new URLSearchParams({
    To: env['WORA_OWNER_PHONE']!.trim(), From: env['TWILIO_FROM_NUMBER']!.trim(),
    Url: `${publicBase.replace(/\/$/u, '')}/api/os/voice/twiml/${encodeURIComponent(input.briefing.id)}?token=${encodeURIComponent(twimlToken)}`,
    StatusCallback: `${publicBase.replace(/\/$/u, '')}/api/os/voice/status?token=${encodeURIComponent(twimlToken)}`,
  });
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${baseUrl}/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(), signal: AbortSignal.timeout(20_000),
    });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) throw new Error(`Twilio HTTP ${response.status}: ${String(data['message'] ?? 'call failed').slice(0, 300)}`);
    const providerCallId = data['sid'] ? String(data['sid']) : null;
    db.prepare(`INSERT INTO os_voice_calls (id, workspace_id, briefing_id, provider, provider_call_id, status, to_last4, started_at, updated_at) VALUES (?, ?, ?, 'twilio', ?, 'initiated', ?, ?, ?)`)
      .run(callId, input.workspaceId, input.briefing.id, providerCallId, (env['WORA_OWNER_PHONE'] ?? '').slice(-4), nowIso(), nowIso());
    db.prepare(`UPDATE os_briefings SET delivery_status = 'initiated', delivered_at = NULL, status = 'ready', attempts = attempts + 1, updated_at = ? WHERE id = ?`)
      .run(nowIso(), input.briefing.id);
    audit(db, { workspaceId: input.workspaceId, actor: 'voice', action: 'voice.call.initiated', subject: input.briefing.id, detail: { providerCallId } });
    return { status: 'initiated', providerCallId, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.prepare(`INSERT INTO os_voice_calls (id, workspace_id, briefing_id, provider, status, to_last4, error, started_at, updated_at) VALUES (?, ?, ?, 'twilio', 'failed', ?, ?, ?, ?)`)
      .run(callId, input.workspaceId, input.briefing.id, (env['WORA_OWNER_PHONE'] ?? '').slice(-4), message.slice(0, 500), nowIso(), nowIso());
    db.prepare(`UPDATE os_briefings SET delivery_status = 'failed', delivery_error = ?, status = 'failed', attempts = attempts + 1, updated_at = ? WHERE id = ?`)
      .run(message.slice(0, 500), nowIso(), input.briefing.id);
    audit(db, { workspaceId: input.workspaceId, actor: 'voice', action: 'voice.call.failed', subject: input.briefing.id, detail: { error: message.slice(0, 300) } });
    return { status: 'failed', providerCallId: null, error: message };
  }
}

/* ─── Message delivery over the owner's chat channel ─── */
const DIGEST_ITEMS = 4;

/** The digest as one plain-text message: readable on a phone, no markup. */
export function briefingMessage(briefing: BriefingRecord): string {
  const sections = briefing.sections;
  const list = (items: string[], max = DIGEST_ITEMS) => items.slice(0, max).map((item) => `- ${item}`).join('\n');
  const absent = (first: string | undefined, pattern: RegExp) => !first || pattern.test(first);
  const parts = [`WORA daily briefing — ${briefing.scheduledFor.slice(0, 16).replace('T', ' ')} UTC`];
  if (sections.accomplishments.length) parts.push(list(sections.accomplishments));
  if (sections.priorities.length) parts.push(`Next:\n${list(sections.priorities, 3)}`);
  if (sections.research.length && !absent(sections.research[0], /^No research dossier/u)) parts.push(`Research:\n${list(sections.research, 2)}`);
  if (sections.missions.length && !absent(sections.missions[0], /^No mission activity/u)) parts.push(`Missions:\n${list(sections.missions, 3)}`);
  if (sections.failures.length && !absent(sections.failures[0], /^No recorded failure/u)) parts.push(`Needs a look:\n${list(sections.failures, 2)}`);
  if (sections.ownerActions.length) parts.push(`Your move:\n${list(sections.ownerActions, 3)}`);
  return parts.join('\n\n').slice(0, 3_800);
}

export interface BriefingMessageResult { status: 'delivered' | 'failed' | 'blocked'; error: string | null; messageId: string | null }

/**
 * Send the briefing as a message and record what actually happened. A briefing
 * row is only ever 'delivered' because the channel accepted the message; a
 * missing token leaves it visibly blocked.
 */
export async function placeBriefingMessage(input: {
  workspaceId: string; briefing: BriefingRecord; env?: NodeJS.ProcessEnv;
  notify?: (text: string) => Promise<NotifyResult>;
}): Promise<BriefingMessageResult> {
  const db = getOsDb();
  const stamp = nowIso();
  const notify = input.notify ?? ((text: string) => sendOwnerMessage(text, { env: input.env, caller: 'briefing' }));
  const result = await notify(briefingMessage(input.briefing));
  if (result.delivered) {
    db.prepare(`UPDATE os_briefings SET status = 'delivered', delivery_status = 'delivered', delivered_at = ?, delivery_error = NULL, attempts = attempts + 1, updated_at = ? WHERE id = ?`)
      .run(stamp, stamp, input.briefing.id);
    audit(db, { workspaceId: input.workspaceId, actor: 'briefing-scheduler', action: 'briefing.delivered', subject: input.briefing.id, detail: { channel: result.provider, messageId: result.messageId } });
    return { status: 'delivered', error: null, messageId: result.messageId };
  }
  const blocked = result.skipped;
  db.prepare(`UPDATE os_briefings SET status = ?, delivery_status = ?, delivery_error = ?, attempts = attempts + 1, updated_at = ? WHERE id = ?`)
    .run(blocked ? 'delivery_blocked' : 'failed', blocked ? 'blocked' : 'failed', (result.error ?? 'unknown delivery error').slice(0, 300), stamp, input.briefing.id);
  audit(db, { workspaceId: input.workspaceId, actor: 'briefing-scheduler', action: blocked ? 'briefing.delivery_blocked' : 'briefing.delivery_failed', subject: input.briefing.id, detail: { channel: result.provider, error: result.error } });
  return { status: blocked ? 'blocked' : 'failed', error: result.error, messageId: null };
}

/** Worker-safe boilerplate: create today's due briefing once and attempt delivery only when configured. */
export async function briefingTick(input: {
  workspaceId: string; actor?: string; now?: Date; env?: NodeJS.ProcessEnv;
  notify?: (text: string) => Promise<NotifyResult>;
}): Promise<{ acted: boolean; briefing: BriefingRecord | null; reason: string }> {
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;
  const slot = dueBriefingSlot(now);
  if (!slot) return { acted: false, briefing: null, reason: `next briefing ${nextBriefingAt(now).local}` };
  const db = getOsDb();
  const existing = db.prepare('SELECT * FROM os_briefings WHERE workspace_id = ? AND scheduled_for = ?').get(input.workspaceId, slot) as Record<string, unknown> | undefined;
  // A spoken briefing is preferred when telephony is configured; a message is the
  // path that needs no public webhook, so it is what an unattended instance gets.
  const channel: 'voice' | 'message' | null = voiceStatus(env).configured ? 'voice' : notificationStatus(env).configured ? 'message' : null;
  if (existing) {
    const status = String(existing['status']);
    const attempts = Number(existing['attempts'] ?? 0);
    // Delivered is final. A blocked or failed briefing is retried only once a
    // channel exists and it has not already used up its attempts, so a bad token
    // cannot turn into a message every fifteen seconds.
    if (status === 'delivered' || attempts >= 3 || ((status === 'delivery_blocked' || status === 'failed') && !channel)) {
      return { acted: false, briefing: viewBriefing(existing), reason: `briefing already ${status}` };
    }
  }
  const briefing = existing ? viewBriefing(existing) : generateBriefing({ workspaceId: input.workspaceId, actor: input.actor ?? 'briefing-scheduler', scheduledFor: slot, now });
  if (channel === 'voice') {
    const result = await placeBriefingCall({ workspaceId: input.workspaceId, briefing, env });
    return { acted: true, briefing: getBriefing(input.workspaceId, briefing.id), reason: result.status === 'initiated' ? 'call initiated; delivery awaits the provider status callback' : result.status === 'delivered' ? 'briefing delivered' : `delivery ${result.status}: ${result.error ?? ''}` };
  }
  if (channel === 'message') {
    const result = await placeBriefingMessage({ workspaceId: input.workspaceId, briefing, env, notify: input.notify });
    return { acted: true, briefing: getBriefing(input.workspaceId, briefing.id), reason: result.status === 'delivered' ? 'briefing delivered as a message' : `delivery ${result.status}: ${result.error ?? ''}` };
  }
  // No channel at all: record why, and leave the attempt count alone so the
  // digest can still go out today once the owner configures one.
  db.prepare(`UPDATE os_briefings SET status = 'delivery_blocked', delivery_status = 'blocked', delivery_error = ?, updated_at = ? WHERE id = ?`)
    .run(`No delivery channel configured. Set TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID for a message digest, or ${voiceStatus(env).missing.join(', ')} for a spoken one.`, nowIso(), briefing.id);
  return { acted: true, briefing: getBriefing(input.workspaceId, briefing.id)!, reason: 'briefing generated; delivery blocked: no channel configured' };
}

/** Apply the provider's real call status callback. Only the provider can promote a briefing to delivered. */
export function recordVoiceCallStatus(input: { workspaceId: string; providerCallId: string; callStatus: string; now?: Date }): { ok: boolean; briefingId: string | null; deliveryStatus: DeliveryStatus | null; reason: string } {
  const db = getOsDb();
  const call = db.prepare('SELECT id, briefing_id FROM os_voice_calls WHERE workspace_id = ? AND provider_call_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(input.workspaceId, input.providerCallId) as { id: string; briefing_id: string | null } | undefined;
  if (!call) return { ok: false, briefingId: null, deliveryStatus: null, reason: 'No matching provider call record.' };
  const stamp = (input.now ?? new Date()).toISOString();
  db.prepare('UPDATE os_voice_calls SET status = ?, updated_at = ? WHERE id = ?').run(input.callStatus, stamp, call.id);
  if (!call.briefing_id) return { ok: true, briefingId: null, deliveryStatus: null, reason: 'Call record has no briefing.' };
  const failed = ['failed', 'busy', 'no-answer', 'canceled'].includes(input.callStatus);
  if (input.callStatus !== 'completed' && !failed) return { ok: true, briefingId: call.briefing_id, deliveryStatus: null, reason: 'Provider status recorded; delivery not final.' };
  const deliveryStatus: DeliveryStatus = failed ? 'failed' : 'delivered';
  db.prepare('UPDATE os_briefings SET delivery_status = ?, status = ?, delivered_at = ?, delivery_error = ?, updated_at = ? WHERE id = ?')
    .run(deliveryStatus, failed ? 'failed' : 'delivered', failed ? null : stamp, failed ? `Provider reported ${input.callStatus}` : null, stamp, call.briefing_id);
  audit(db, { workspaceId: input.workspaceId, actor: 'voice-provider', action: failed ? 'voice.call.failed' : 'voice.call.completed', subject: call.briefing_id, detail: { providerCallId: input.providerCallId, callStatus: input.callStatus } });
  return { ok: true, briefingId: call.briefing_id, deliveryStatus, reason: `Provider status ${input.callStatus}.` };
}

export function recordVoiceResponse(input: { workspaceId: string; briefingId: string; speech: string; token: string }): { ok: boolean; reason: string } {
  const verified = verifyVoiceToken(input.token);
  if (!verified.ok || verified.briefingId !== input.briefingId) return { ok: false, reason: verified.reason };
  const db = getOsDb();
  const call = db.prepare('SELECT id FROM os_voice_calls WHERE workspace_id = ? AND briefing_id = ? ORDER BY started_at DESC LIMIT 1').get(input.workspaceId, input.briefingId) as { id: string } | undefined;
  if (!call) return { ok: false, reason: 'No voice call record exists for this briefing.' };
  db.prepare('UPDATE os_voice_calls SET speech_result = ?, status = ?, updated_at = ? WHERE id = ?')
    .run(input.speech.slice(0, 5_000), 'responded', nowIso(), call.id);
  audit(db, { workspaceId: input.workspaceId, actor: 'owner-voice', action: 'voice.response.received', subject: input.briefingId, detail: { callId: call.id, speech: input.speech.slice(0, 500) } });
  return { ok: true, reason: 'Owner speech response recorded.' };
}
