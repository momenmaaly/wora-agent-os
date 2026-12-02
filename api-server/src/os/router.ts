/**
 * WORA OS — REST surface (/api/os).
 *
 * Workspace resolution mirrors the rest of the API: in production a signed
 * session scopes every record to `wora-{userId}` (503 without AUTH_SECRET);
 * in development/preview traffic lands in a shared sandbox workspace unless a
 * bearer session is supplied. Direct tool execution is restricted to low and
 * medium risk tools — high-risk tools run only inside the orchestrator under
 * agent permissions. All mutating routes are rate limited per workspace.
 */
import express, { Router, type Request, type Response, type NextFunction } from 'express';
import { z, ZodError } from 'zod';
import { verifySessionToken, safeEqual } from '../lib/session.js';
import { isSessionActive } from '../lib/session-store.js';
import { isProductionEnv, sanitizeEnv } from '../lib/config.js';
import { getOsDb, parseJson } from './db.js';
import { getAiUsageSummary } from './usage.js';
import { getExecutionBudget, setExecutionBudget, executionBudgetSnapshot } from './execution-budget.js';
import { promoteToStaging, rollbackStaging, listStagingPromotions } from './staging.js';
import { runAlphaBenchmarkSuite, ALPHA_BENCHMARK_SUITE_VERSION } from './alpha-benchmarks.js';
import { listPlaybooks, deletePlaybook } from './playbooks.js';
import { effectiveToolRisk, listTools, runTool, getTool } from './tools.js';
import { ALGORITHM_CATALOG_VERSION, listAlgorithms, selectAlgorithm, PROBLEM_KINDS, algorithmSelectionInputSchema } from './algorithms.js';
import { listVerifications, getVerification } from './verification.js';
import { listTaskLeases, listTaskCheckpoints, getExecutionLimits, setExecutionLimits } from './task-queue.js';
import { understandProblem, getProblemProfile } from './problem.js';
import { modelProblem } from './problem-model.js';
import { buildClarificationPlan } from './clarification.js';
import { extractUrls, planResearch } from './research.js';
import { FORMULATION_KINDS, formulateScientificProblem } from './scientific-formulation.js';
import { composeMissionPlan, getComposition } from './capability-composition.js';
import { getMissionOutcome } from './outcome-verification.js';
import { runAlphaSmoke } from '../scripts/alpha-smoke.js';
import { runAlphaDemo } from '../scripts/alpha-demo.js';
import { createResearchDossier, getResearchDossier, listResearchDossiers } from './research-engine.js';
import { buildResearchQualityReport } from './research-quality.js';
import { drainSelfImprovementJobs, registerSelfImprovementCandidate, selfImprovementSnapshot, selfImprovementTick } from './self-improvement.js';
import { architectureLabSnapshot, runArchitectureEvaluation } from './architecture-lab.js';
import { openEndedSnapshot, runOpenEndedEvaluation } from './open-ended-lab.js';
import { generalizationSnapshot, runGeneralizationEvaluation } from './generalization-lab.js';
import { continualSnapshot, runContinualEvaluation } from './continual-lab.js';
import { crossDomainSnapshot, runCrossDomainEvaluation } from './cross-domain-lab.js';
import { getExperiment, listExperiments, runDossierExperiment } from './experiment.js';
import { knowledgeSnapshot, listKnowledge, recordKnowledge } from './knowledge.js';
import { listObjectiveDecisions } from './objective-selection.js';
import { generateObjectives, listAutonomousObjectives, objectiveSnapshot, selectNextObjective } from './objective-engine.js';
import { GLOBAL_RESEARCH_TOPICS, globalRoadmap, refreshGlobalRoadmap } from './global-roadmap.js';
import { discoverSources, refineQueries, searchProviderStatuses } from './search-provider.js';
import { abandonDiscovery, autonomySnapshot, autonomyTick, getAutonomyState, listDiscoveries, runDiscoveryCycle, setAutonomyEnabled } from './autonomy.js';
import { listEngineeringCycles, runEngineeringCycle } from './engineering.js';
import { inspectRepository as inspectEngineeringRepository, planEngineering } from './engineering-agent.js';
import { evaluateMission, evaluateSystem, listMissionEvaluations, listSystemEvaluations } from './evaluation-engine.js';
import { inspectSelf } from './self-inspection.js';
import { operationsSnapshot, pauseOperations, resumeOperations, stopOperations, tickOperations } from './operations.js';
import { operationalReadiness } from './operational-readiness.js';
import { resourceObservability, schedulerTickStatus } from './scheduler-ticks.js';
import { modelProbeHistory, modelRegistrySnapshot, probeModelProviders, selectModelForTask, testLocalModelInference } from './model-registry.js';
import { listModelBenchmarks, runModelBenchmark } from './model-benchmark.js';
import { briefingTick, generateBriefing, getBriefing, latestBriefing, listBriefings, nextBriefingAt, placeBriefingCall, recordVoiceCallStatus, recordVoiceResponse, voiceStatus, verifyVoiceToken, briefingTwiml } from './briefing.js';
import { decideCapability, discoverCapabilityCandidates, evaluateCapabilityCandidate, getCapabilityCandidate, listCapabilityCandidates } from './capability-discovery.js';
import { analyzeProblemReasoning, buildDeterministicReasoning, filterReasoningForActor } from './reasoning-engine.js';
import { addReasoningEvidence, getReasoningModel, listReasoningVersions } from './reasoning-store.js';
import { reasoningProviderStatus } from './reasoning-provider.js';
import { listPlanVersions, replanMission } from './planning.js';
import { previewTeam, getTeamPlan, listSelectionDecisions, performanceReport, requirementsForPlan } from './selection.js';
import { listLessons, getLesson, collectCandidateLessons, evaluateLesson, promoteLesson, rejectLesson, revokeLesson, recordLessonOutcome, listLessonEvents, recordLessonApplication, listLessonApplications, evolveLessonCandidate, rollbackLessonCandidate } from './lessons.js';
import { redactSecrets } from './secrets.js';
import { createResearchProgram, getResearchProgram, listResearchPrograms, updateResearchProgram, addResearchWorkstream, updateResearchWorkstream, linkMissionToWorkstream } from './research-program.js';
import { ASI_EXPERIMENT_KINDS, getAsiExperimentRun, listAsiExperimentRuns, runAsiExperiment, runAllAsiExperiments, type AsiExperimentKind } from './asi-experiments.js';
import { bootstrapAndRunAsiProgram, generateAsiReport, getAsiProgram, latestAsiReport, asiHypotheses, asiExperimentPortfolio, asiCostPlan, asiRoadmap, refreshAsiRoadmap } from './asi-program.js';
import { generateResearchBacklog, listResearchBacklog, listResearchManifests, listResearchRuns, listResearchCycles, listEngineeringProposals, promoteBacklogItem, researchLoopSnapshot, researchLoopTick, runResearchManifest, languageDiscoverySnapshot, researchKernelCatalog, ResearchLeaseConflict } from './research-loop.js';
import { runBenchmarkSuite, listBenchmarkRuns } from './benchmarks.js';
import { listMethodEvidence, getMethodEvidence, revokeMethodEvidence, supersedeMethodEvidence } from './method-evidence.js';
import { runDecisionQualityBenchmark } from './decision-quality.js';
import { listScientificDomains, scientificCatalogSummary, selectScientificMethod } from './science.js';
import { compareSolutionStrategies, assessReplan, listDecisionRecords, saveDecisionRecord } from './decision.js';
import { selectAdaptiveMethod } from './adaptive-intelligence.js';
import { classifyAction } from './actions.js';
import { repairRepository, inspectRepository } from './code-repair.js';
import { recoveryReport, recoverWorkspace, listBlockedTasks, retryBlockedTask } from './recovery.js';
import { workerSnapshot } from './worker.js';
import {
  addBacklogItem, getMasterMission, listBacklog, missionRuntimeSnapshot, missionRuntimeTick,
  registerMasterMission, retryBacklogItem, seedDefaultMasterMission, setMasterStatus,
  type BacklogKind, type MasterStatus,
} from './mission-runtime.js';
import { migrationStatus } from './migrations.js';
import { SPECIALIZATIONS } from './specializations.js';
import {
  createAgent, listAgents, getAgent, updateAgent, deleteAgent, ensureSeedAgents,
} from './registry.js';
import {
  createMission, createPlannedMission, executeMission, getMissionDetail, listMissions, getOsState, markInterruptedMissions, pauseMission, resumeMission, cancelMission, buildPlan,
} from './orchestrator.js';
import { getPlannerStatus } from './planner.js';
import { addMemory, listMemories, searchMemories, deleteMemory, listMemoryVersions, listMemoryRetrievals, MemoryPolicyError, MEMORY_SCOPES, type MemoryScope } from './memory.js';
import { getWorkspaceRole, roleRank, listWorkspaceRoles, setWorkspaceRole, removeWorkspaceRole, type WorkspaceRole } from './roles.js';
import { getBoard, putBoard, clearBoard } from './boards.js';
import { createTwin, getTwin, listTwins, deleteTwin, recordObservation, runScenario, type TwinDriver, type TwinKpi } from './twins.js';
import { listAgentVersions } from './registry.js';
import { buildOrganization, listOrganizations } from './orgs.js';
import { solveAssignment, solveEmployeeSchedule, solveLp } from './ortools.js';
import { sampleEmployeeInput } from './orchestrator.js';
import {
  getApproval, getAutonomyPolicy, setAutonomyPolicy, listApprovals, decideApproval, getActionBudget, setActionBudget,
  requestDevicePairing, redeemDevicePairing, revokeDevice, listDevices, deviceHeartbeat, findDeviceById,
  createApproval, consumeApproval, payloadDigest, actionScope, isApprovalExpired,
} from './governance.js';
import { claimLocalJob, completeLocalJob, heartbeatLocalJob, listLocalJobs } from './local-workers.js';
import { environmentRegistry } from './environment-registry.js';
import { logger } from '../lib/logger.js';
import { metricsPrometheus, metricsSnapshot, newCorrelationId } from '../lib/observability.js';
import { createExtensionsRouter } from '../extensions/router.js';
import { applyAdaptiveReplan, alternativeForTask } from './adaptive-replan.js';
import { ensureWorkspaceExtensions } from '../extensions/index.js';
import { executeForAgent } from '../extensions/capabilities.js';
import { permissionSensitivity } from '../extensions/manifest.js';
import {
  createComputerSession, execComputer, expireRuntimeSessions, getRuntimeArtifact, getRuntimeSession, listRuntimeArtifacts,
  listRuntimeEvents, recoverRuntimeSessions, runtimeStatus, stopComputerSession,
} from '../runtime/cloud.js';
import {
  browserAvailability, browserClick, browserInspect, browserOpen, browserScroll, browserSelect, browserScreenshot,
  browserType, browserWait, closeBrowserSession, createBrowserSession, expireBrowserSessions, getBrowserSession, recoverBrowserSessions,
} from '../runtime/browser.js';
import { runtimeArtifactsForWorkspace, runtimeSessionsForWorkspace } from '../runtime/tools.js';
import { financialIntent } from '../runtime/financial.js';
import { canAccessRuntimeSession, RuntimeAccessError } from '../runtime/auth.js';

const AUTH_SECRET = sanitizeEnv(process.env['AUTH_SECRET']);
const ADMIN_API_KEY = sanitizeEnv(process.env['ADMIN_API_KEY']);
const PREVIEW_WORKSPACE = 'wora-preview';

function resolveWorkspace(req: Request, res: Response, production: boolean): string | null {
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (ADMIN_API_KEY && bearer && safeEqual(bearer, ADMIN_API_KEY)) {
    res.locals['actor'] = 'admin';
    return (req.header('x-workspace') ?? 'wora-admin').slice(0, 120);
  }
  if (AUTH_SECRET) {
    const verified = bearer ? verifySessionToken(bearer, AUTH_SECRET, production) : null;
    if (verified) {
      if (verified.sessionId) {
        try {
          if (!isSessionActive(verified.sessionId, verified.userId)) {
            res.status(401).json({ code: 'SESSION_REVOKED' });
            return null;
          }
        } catch {
          res.status(503).json({ code: 'SESSION_STORE_UNAVAILABLE' });
          return null;
        }
      }
      res.locals['actor'] = verified.userId;
      return `wora-${verified.userId}`.slice(0, 120);
    }
    if (production) { res.status(401).json({ error: 'A signed session is required' }); return null; }
  } else if (production) {
    res.status(503).json({ error: 'AUTH_SECRET is required in production' });
    return null;
  }
  res.locals['actor'] = 'preview';
  return PREVIEW_WORKSPACE;
}

/* ─── Tiny per-workspace rate limiter for mutating routes ── */
const buckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(workspaceId: string, limit = 60, scope = 'global'): boolean {
  const now = Date.now();
  const key = `${workspaceId}:${scope.replace(/\/[a-z]{2,4}_[a-z0-9]+/gi, '/:id')}`;
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) { buckets.set(key, { count: 1, resetAt: now + 60_000 }); return true; }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/** Express 5 param values can be string | string[] — normalize. */
const param = (req: Request, name: string): string => {
  const value = (req.params as Record<string, unknown>)[name];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return String(value[0] ?? '');
  return '';
};

const asyncWrap = (handler: (req: Request, res: Response) => Promise<void> | void) =>
  (req: Request, res: Response, next: NextFunction) => { Promise.resolve(handler(req, res)).catch(next); };

export function createOsRouter(options: { production?: boolean } = {}): Router {
  const production = options.production ?? isProductionEnv(process.env);
  const router = Router();
  router.use(express.json({ limit: '512kb' }));
  router.use(express.urlencoded({ extended: false, limit: '256kb' }));
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const supplied = req.header('x-correlation-id');
    const correlationId = supplied && /^[A-Za-z0-9._:-]{8,120}$/u.test(supplied) ? supplied : newCorrelationId();
    res.locals['correlationId'] = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);
    next();
  });

  // Workspace scope for every route
  /* The local worker holds no web session. Pairing redeem is gated by the
     one-time code; heartbeat and the job channel are gated by the one-time
     device token issued at redeem. Everything else stays session-gated in
     production. */
  const isDeviceCredentialRoute = (req: express.Request) => {
    const p = req.path.replace(/\/+$/, '');
    return (
      (req.method === 'POST' && /^\/devices\/[^/]+\/redeem$/.test(p)) ||
      (req.method === 'POST' && /^\/devices\/[^/]+\/heartbeat$/.test(p)) ||
      (req.method === 'POST' && /^\/devices\/[^/]+\/jobs\/claim$/.test(p)) ||
      (req.method === 'POST' && /^\/devices\/[^/]+\/jobs\/[^/]+\/(?:heartbeat|complete)$/.test(p))
    );
  };
  const isVoiceWebhookRoute = (req: express.Request) => {
    const p = req.path.replace(/\/+$/, '');
    return (req.method === 'GET' && /^\/voice\/twiml\/[^/]+$/.test(p)) ||
      (req.method === 'POST' && (p === '/voice/respond' || p === '/voice/status'));
  };
  router.use((req, res, next) => {
    if (isVoiceWebhookRoute(req)) {
      const token = typeof req.query['token'] === 'string' ? req.query['token'] : typeof (req.body as Record<string, unknown> | undefined)?.['token'] === 'string' ? String((req.body as Record<string, unknown>)['token']) : '';
      const verified = verifyVoiceToken(token);
      if (!verified.ok || !verified.briefingId) { res.status(401).json({ error: verified.reason }); return; }
      const row = getOsDb().prepare('SELECT workspace_id FROM os_briefings WHERE id = ?').get(verified.briefingId) as { workspace_id?: string } | undefined;
      if (!row?.workspace_id) { res.status(404).json({ error: 'Briefing not found for voice token' }); return; }
      res.locals['workspaceId'] = row.workspace_id;
      res.locals['actor'] = 'voice-webhook';
      res.locals['role'] = 'member';
      next();
      return;
    }
    if (isDeviceCredentialRoute(req)) {
      // Workspace authority comes from the device record itself, never from the caller.
      const deviceId = req.path.split('/')[2] ?? '';
      const device = findDeviceById(deviceId);
      if (!device) { res.status(404).json({ error: 'Device not found' }); return; }
      res.locals['workspaceId'] = (getOsDb().prepare('SELECT workspace_id FROM os_devices WHERE id = ?').get(deviceId) as { workspace_id: string }).workspace_id;
      res.locals['actor'] = 'device-agent';
      next();
      return;
    }
    const ws = resolveWorkspace(req, res, production);
    if (!ws) return;
    res.locals['workspaceId'] = ws;
    ensureWorkspaceExtensions(ws);
    next();
  });

  // RBAC v1: every authenticated workspace member resolves to a role.
  // viewer = read-only; member = standard mutations; admin/owner = settings-class mutations.
  router.use((req, res, next) => {
    if (isDeviceCredentialRoute(req) || isVoiceWebhookRoute(req)) { next(); return; }
    const ws = res.locals['workspaceId'] as string;
    const role = getWorkspaceRole(ws, (res.locals['actor'] as string) ?? 'user');
    res.locals['role'] = role;
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') { next(); return; }
    if (roleRank(role) < roleRank('member')) { res.status(403).json({ error: 'دور المشاهد للقراءة فقط — Viewer role is read-only' }); return; }
    const path2 = req.path.replace(/\/+$/, '');
    const ADMIN_MUTATIONS: Array<{ method: string; pattern: RegExp }> = [
      { method: 'POST', pattern: /^\/settings\/autonomy$/ },
      { method: 'POST', pattern: /^\/settings\/action-budget$/ },
      { method: 'POST', pattern: /^\/settings\/execution-budget$/ },
      { method: 'POST', pattern: /^\/settings\/execution-limits$/ },
      { method: 'POST', pattern: /^\/lessons\/[^/]+\/promote$/ },
      { method: 'POST', pattern: /^\/lessons\/[^/]+\/evolve$/ },
      { method: 'POST', pattern: /^\/lessons\/[^/]+\/rollback$/ },
      { method: 'POST', pattern: /^\/lessons\/[^/]+\/revoke$/ },
      { method: 'POST', pattern: /^\/lessons\/[^/]+\/outcomes$/ },
      { method: 'POST', pattern: /^\/method-evidence\/[^/]+\/revoke$/ },
      { method: 'POST', pattern: /^\/method-evidence\/[^/]+\/supersede$/ },
      { method: 'POST', pattern: /^\/code-repair$/ },
      { method: 'POST', pattern: /^\/recovery$/ },
      { method: 'POST', pattern: /^\/recovery\/tasks\/[^/]+\/retry$/ },
      { method: 'POST', pattern: /^\/mission-runtime\/register$/ },
      { method: 'POST', pattern: /^\/mission-runtime\/seed$/ },
      { method: 'POST', pattern: /^\/mission-runtime\/tick$/ },
      { method: 'POST', pattern: /^\/mission-runtime\/backlog$/ },
      { method: 'POST', pattern: /^\/mission-runtime\/backlog\/[^/]+\/retry$/ },
      { method: 'POST', pattern: /^\/mission-runtime\/[^/]+\/status$/ },
      { method: 'POST', pattern: /^\/code-repair\/inspect$/ },
      { method: 'POST', pattern: /^\/devices\/pair$/ },
      { method: 'POST', pattern: /^\/devices\/[^/]+\/revoke$/ },
      { method: 'DELETE', pattern: /^\/agents\/[^/]+$/ },
      { method: 'DELETE', pattern: /^\/playbooks\/[^/]+$/ },
      { method: 'DELETE', pattern: /^\/board$/ },
      { method: 'DELETE', pattern: /^\/twins\/[^/]+$/ },
    ];
    if (ADMIN_MUTATIONS.some((rule) => rule.method === method && rule.pattern.test(path2)) && roleRank(role) < roleRank('admin')) {
      res.status(403).json({ error: 'يتطلب دور المشرف — Admin role required' }); return;
    }
    next();
  });

  const workspace = (res: Response) => res.locals['workspaceId'] as string;
  const actor = (res: Response) => (res.locals['actor'] as string) ?? 'user';
  const correlation = (res: Response) => (res.locals['correlationId'] as string) ?? undefined;
  const roleOf = (res: Response) => (res.locals['role'] as WorkspaceRole) ?? 'viewer';
  const canControlSession = (res: Response, session: { workspaceId: string; createdBy: string; missionId?: string | null }): boolean => canAccessRuntimeSession(workspace(res), session, actor(res));

  // Interrupted-mission recovery runs once per process boot (idempotent).
  // A writer-lease conflict is fatal: another process owns this database.
  try {
    markInterruptedMissions();
    void recoverBrowserSessions().catch((err: unknown) => logger.warn({ err }, 'browser session recovery failed'));
    void recoverRuntimeSessions().catch((err: unknown) => logger.warn({ err }, 'runtime session recovery failed'));
  } catch (err) {
    if (err instanceof Error && err.message.includes('SQLite writer lease')) throw err;
    logger.warn({ err }, 'interrupted-mission recovery failed');
  }

  /* ─── Durable master-mission runtime ──────────────── */
  const missionBacklogSchema = z.object({
    title: z.string().trim().min(3).max(240),
    objective: z.string().trim().min(10).max(4000),
    kind: z.enum(['research', 'engineering', 'verification', 'operations', 'recovery']).optional(),
    track: z.string().trim().min(1).max(40).nullable().optional(),
    priority: z.number().int().min(0).max(10000).optional(),
    objectiveId: z.string().trim().max(120).nullable().optional(),
    milestoneId: z.string().trim().max(120).nullable().optional(),
    dependsOn: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    maxAttempts: z.number().int().min(1).max(5).optional(),
    requiresModel: z.boolean().optional(),
    status: z.enum(['pending', 'ready', 'blocked']).optional(),
    blockerReason: z.string().trim().max(500).optional(),
  }).strict();
  const masterObjectiveSchema = z.object({
    title: z.string().trim().min(3).max(240),
    description: z.string().trim().max(2000).optional(),
    priority: z.number().int().min(0).max(10000).optional(),
    milestones: z.array(z.object({ title: z.string().trim().min(3).max(240), acceptance: z.array(z.string().trim().max(400)).max(20).optional() }).strict()).max(30).optional(),
    backlog: z.array(z.object({
      title: z.string().trim().min(3).max(240), objective: z.string().trim().min(10).max(4000),
      kind: z.enum(['research', 'engineering', 'verification', 'operations', 'recovery']).optional(),
      track: z.string().trim().min(1).max(40).nullable().optional(), priority: z.number().int().min(0).max(10000).optional(),
      status: z.enum(['pending', 'ready', 'blocked']).optional(), dependsOn: z.array(z.number().int().min(0).max(100)).max(50).optional(),
      maxAttempts: z.number().int().min(1).max(5).optional(), requiresModel: z.boolean().optional(),
      milestoneIndex: z.number().int().min(0).max(30).optional(), blockerReason: z.string().trim().max(500).optional(),
    }).strict()).max(100).optional(),
  }).strict();
  const masterMissionSchema = z.object({
    key: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{2,80}$/u),
    title: z.string().trim().min(3).max(160), objective: z.string().trim().min(10).max(8000),
    version: z.number().int().min(1).max(10000).optional(),
    status: z.enum(['active', 'paused', 'completed', 'blocked', 'cancelled']).optional(),
    phase: z.string().trim().max(240).optional(), budgetUsdMonth: z.number().min(0).max(1_000_000).optional(),
    objectives: z.array(masterObjectiveSchema).max(30).optional(),
  }).strict();

  router.get('/mission-runtime', asyncWrap((req, res) => {
    const masterId = typeof req.query['masterId'] === 'string' ? req.query['masterId'] : undefined;
    res.json(missionRuntimeSnapshot(workspace(res), masterId));
  }));

  router.post('/mission-runtime/register', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = masterMissionSchema.parse(req.body ?? {});
    const master = registerMasterMission(workspace(res), body as Parameters<typeof registerMasterMission>[1], actor(res));
    res.status(201).json(missionRuntimeSnapshot(workspace(res), master.id));
  }));

  router.post('/mission-runtime/seed', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const master = seedDefaultMasterMission(workspace(res), actor(res));
    res.status(201).json(missionRuntimeSnapshot(workspace(res), master.id));
  }));

  router.post('/mission-runtime/tick', asyncWrap(async (req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ masterId: z.string().trim().min(1).max(120).optional(), execute: z.boolean().optional() }).strict().parse(req.body ?? {});
    const result = await missionRuntimeTick({ workspaceId: workspace(res), masterId: body.masterId, actor: actor(res), execute: body.execute });
    res.json(result);
  }));

  router.get('/mission-runtime/:id', asyncWrap((req, res) => {
    const master = getMasterMission(workspace(res), param(req, 'id'));
    if (!master) { res.status(404).json({ error: 'Master mission not found' }); return; }
    res.json(missionRuntimeSnapshot(workspace(res), master.id));
  }));

  router.get('/mission-runtime/:id/backlog', asyncWrap((req, res) => {
    const master = getMasterMission(workspace(res), param(req, 'id'));
    if (!master) { res.status(404).json({ error: 'Master mission not found' }); return; }
    res.json({ backlog: listBacklog(workspace(res), master.id) });
  }));

  router.post('/mission-runtime/backlog', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = missionBacklogSchema.extend({ masterId: z.string().trim().min(1).max(120) }).parse(req.body ?? {});
    const item = addBacklogItem(workspace(res), body.masterId, { ...body, kind: body.kind as BacklogKind | undefined }, actor(res));
    res.status(201).json(item);
  }));

  router.post('/mission-runtime/backlog/:id/retry', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const item = retryBacklogItem(workspace(res), param(req, 'id'), actor(res));
    if (!item) { res.status(404).json({ error: 'Backlog item not found' }); return; }
    res.json(item);
  }));

  router.post('/mission-runtime/:id/status', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ status: z.enum(['active', 'paused', 'completed', 'blocked', 'cancelled']), reason: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    const master = setMasterStatus(workspace(res), param(req, 'id'), body.status as MasterStatus, actor(res), body.reason ?? '');
    if (!master) { res.status(404).json({ error: 'Master mission not found' }); return; }
    res.json(master);
  }));

  /* ─── Code repair, recovery and observability ──────── */
  const codeRepairSchema = z.object({
    repoPath: z.string().min(1).max(500), defect: z.string().min(1).max(4_000),
    patch: z.string().min(1).max(256_000), testPath: z.string().min(1).max(500),
    regressionPath: z.string().min(1).max(500).optional(),
  }).strict();
  router.post('/code-repair', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = codeRepairSchema.parse(req.body ?? {});
    const result = await repairRepository({ workspaceId: workspace(res), actor: actor(res), ...body });
    res.status(result.ok ? 200 : 422).json(result);
  }));
  router.post('/code-repair/inspect', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ repoPath: z.string().min(1).max(500) }).strict().parse(req.body ?? {});
    res.json(inspectRepository(workspace(res), body.repoPath));
  }));
  router.get('/recovery', asyncWrap((_req, res) => {
    res.json(recoveryReport(workspace(res)));
  }));
  router.get('/runtime/status', asyncWrap(async (_req, res) => {
    const workspaceId = workspace(res);
    await Promise.all([expireRuntimeSessions(workspaceId), expireBrowserSessions(workspaceId)]).catch(() => undefined);
    res.json({ ...workerSnapshot(workspaceId), cloud: await runtimeStatus(workspaceId), browser: await browserAvailability() });
  }));
  router.post('/recovery', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(recoverWorkspace(workspace(res)));
  }));
  router.get('/recovery/tasks', asyncWrap((_req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    res.json({ tasks: listBlockedTasks(workspace(res)) });
  }));
  router.post('/recovery/tasks/:taskId/retry', asyncWrap((req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ confirmSideEffects: z.boolean().optional() }).strict().parse(req.body ?? {});
    const taskId = req.params['taskId'];
    res.json(retryBlockedTask(workspace(res), Array.isArray(taskId) ? (taskId[0] ?? '') : (taskId ?? ''), actor(res), body));
  }));
  router.get('/migrations', asyncWrap((_req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    res.json(migrationStatus(getOsDb()));
  }));
  router.get('/metrics', asyncWrap((_req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    res.json(metricsSnapshot());
  }));
  router.get('/metrics/prometheus', asyncWrap((_req, res) => {
    if (roleRank(roleOf(res)) < roleRank('admin')) { res.status(403).json({ error: 'Admin role required' }); return; }
    res.type('text/plain; version=0.0.4').send(metricsPrometheus());
  }));

  router.get('/state', asyncWrap((_req, res) => {
    res.json(getOsState(workspace(res)));
  }));

  router.get('/sample/employee-schedule', asyncWrap((_req, res) => {
    const { employees, shifts } = sampleEmployeeInput();
    res.json({ sample: true, employees, shifts, note: 'Bundled SAMPLE roster (20 employees × 5 shifts) labeled "sample". Replace with real operational data for production scheduling.' });
  }));

  router.get('/specializations', asyncWrap((_req, res) => {
    res.json(SPECIALIZATIONS.map(({ id, label, description, skills, tools, permissions, modelTier }) => ({ id, label, description, skills, tools, permissions, modelTier })));
  }));

  /* ─── Dynamic capability analysis and team preview ─── */
  const capabilityAnalysisSchema = z.object({
    objective: z.string().trim().min(3).max(4000),
    track: z.string().trim().min(1).max(40).optional(),
  }).strict();

  router.post('/capabilities/analyze', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = capabilityAnalysisSchema.parse(req.body ?? {});
    const unified = modelProblem({ workspaceId: workspace(res), objective: body.objective, track: body.track, actor: actor(res) });
    const reasoning = buildDeterministicReasoning({
      workspaceId: workspace(res), objective: body.objective, track: body.track,
      baseProblem: unified, actor: actor(res),
    });
    const problem = unified.baseProfile;
    const adaptive = selectAdaptiveMethod({ workspaceId: workspace(res), objective: body.objective, profile: problem });
    const plan = buildPlan(body.objective, body.track, workspace(res), 'preview', adaptive);
    const requirements = requirementsForPlan(plan, workspace(res));
    const team = previewTeam(workspace(res), plan, problem);
    const research = planResearch({ objective: body.objective, reasoning, problem: unified, urls: extractUrls(body.objective) });
    const clarifications = buildClarificationPlan({ problem, reasoning, plan, research });
    res.json({ problem, plan, requirements, team, clarifications, research, adaptive });
  }));

  router.get('/capabilities/performance', asyncWrap((req, res) => {
    const agentId = typeof req.query['agentId'] === 'string' ? req.query['agentId'] : undefined;
    res.json(performanceReport(workspace(res), agentId));
  }));

  router.get('/missions/:id/team', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    res.json({ team: getTeamPlan(workspace(res), detail.id), decisions: listSelectionDecisions(workspace(res), detail.id) });
  }));

  router.get('/tools', asyncWrap((_req, res) => {
    res.json(listTools(workspace(res)));
  }));

  router.get('/algorithms', asyncWrap((_req, res) => {
    res.json({ catalogVersion: ALGORITHM_CATALOG_VERSION, algorithms: listAlgorithms() });
  }));

  router.post('/algorithms/select', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(selectAlgorithm(algorithmSelectionInputSchema.parse(req.body ?? {})));
  }));

  router.get('/science/domains', asyncWrap((_req, res) => {
    res.json({ ...scientificCatalogSummary(), domains: listScientificDomains() });
  }));

  router.post('/science/select', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = algorithmSelectionInputSchema.parse(req.body ?? {});
    res.json(selectScientificMethod(body));
  }));

  router.post('/science/formulate', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      kind: z.enum(FORMULATION_KINDS),
      model: z.unknown().optional(),
      objective: z.string().trim().max(4_000).optional(),
    }).strict().parse(req.body ?? {});
    res.json(formulateScientificProblem(body));
  }));

  router.post('/network/max-flow', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('graph.max_flow', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/network/min-cost-flow', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('graph.min_cost_flow', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/network/bipartite-matching', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('graph.bipartite_matching', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/routing/tsp', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('routing.tsp', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/routing/vrp', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('routing.vrp', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/decision/pareto', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('decision.pareto', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/stats/bayes', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = req.body ?? {};
    const input = body && typeof body === 'object' && !Array.isArray(body) && 'model' in body ? body : { model: body };
    const result = await runTool('stats.bayes_update', input, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/simulate/queue', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('sim.queue', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/simulate/scenarios', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const result = await runTool('sim.scenario_compare', req.body ?? {}, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/decisions/compare', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(3).max(4000),
      track: z.string().trim().min(1).max(40).optional(),
    }).strict().parse(req.body ?? {});
    const problem = understandProblem({ objective: body.objective, track: body.track });
    const adaptive = selectAdaptiveMethod({ workspaceId: workspace(res), objective: body.objective, profile: problem });
    const plan = buildPlan(body.objective, body.track, workspace(res), 'preview', adaptive);
    res.json({ problem, plan, decision: compareSolutionStrategies(plan, workspace(res), problem), adaptive });
  }));

  router.post('/decisions/replan-check', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      failureCategory: z.string().trim().max(80).optional(),
      methodFailed: z.boolean().optional(),
      toolUnavailable: z.boolean().optional(),
      specialistUnavailable: z.boolean().optional(),
      costExceeded: z.boolean().optional(),
      assumptionInvalidated: z.boolean().optional(),
      newEvidence: z.boolean().optional(),
      alternativesAvailable: z.boolean().optional(),
      previousReplans: z.number().int().min(0).max(20).optional(),
    }).strict().parse(req.body ?? {});
    res.json(assessReplan(body));
  }));

  router.get('/missions/:id/decisions', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    res.json({ decisions: listDecisionRecords(workspace(res), detail.id) });
  }));

  router.post('/actions/classify', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      action: z.string().trim().min(1).max(500),
      risk: z.enum(['low', 'medium', 'high']),
      reversible: z.boolean().optional(), externalCommitment: z.boolean().optional(), spendsMoney: z.boolean().optional(),
      amountUsd: z.number().finite().min(0).max(100_000_000).optional(), sensitiveData: z.boolean().optional(),
      scope: z.string().trim().min(1).max(200).optional(), expiresAt: z.string().datetime({ offset: true }).optional(),
    }).strict().parse(req.body ?? {});
    res.json(classifyAction(body));
  }));

  router.post('/tools/:id/execute', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const tool = getTool(param(req, 'id'), workspace(res));
    if (!tool) { res.status(404).json({ error: 'Unknown tool' }); return; }
    if (tool.source === 'plugin') { res.status(403).json({ error: 'Plugin tools execute only through an agent capability profile', code: 'CAPABILITY_REQUIRED' }); return; }
    const body = z.object({
      input: z.unknown().optional(),
      agentId: z.string().trim().min(1).max(80),
    }).strict().parse(req.body ?? {});
    if (effectiveToolRisk(tool, body.input ?? {}).spendsMoney) {
      res.status(403).json({ error: 'Financial actions require an approved orchestrator task', code: 'HIGH_RISK_APPROVAL_REQUIRED' });
      return;
    }
    const agent = getAgent(workspace(res), body.agentId);
    if (!agent) { res.status(404).json({ error: 'Unknown agent', code: 'AGENT_NOT_FOUND' }); return; }
    if (agent.status !== 'active') { res.status(403).json({ error: 'Agent is not active', code: 'AGENT_INACTIVE' }); return; }
    const result = await executeForAgent({
      workspaceId: workspace(res),
      agentId: body.agentId,
      toolId: tool.id,
      toolInput: body.input ?? {},
      actor: actor(res),
    });
    if (!result.ok) {
      const invalidInput = (result.error ?? '').startsWith('Invalid input');
      res.status(invalidInput ? 422 : 403).json(result);
      return;
    }
    res.json(result);
  }));

  /* ─── Agents ─── */
  router.get('/agents', asyncWrap((req, res) => {
    const filter = {
      query: typeof req.query['query'] === 'string' ? req.query['query'].slice(0, 120) : undefined,
      specialization: typeof req.query['specialization'] === 'string' ? req.query['specialization'].slice(0, 60) : undefined,
      status: typeof req.query['status'] === 'string' ? req.query['status'].slice(0, 20) : undefined,
    };
    res.json(listAgents(workspace(res), filter));
  }));


function highRiskAgentCapabilities(permissions: readonly string[], tools: readonly string[], workspaceId: string): string[] {
  const sensitivePermissions = permissions.filter((permission) => {
    const sensitivity = permissionSensitivity(permission);
    return sensitivity === 'high' || sensitivity === 'unknown';
  });
  const highRiskTools = tools.filter((tool) => getTool(tool, workspaceId)?.risk === 'high');
  return [...sensitivePermissions.map((permission) => `permission:${permission}`), ...highRiskTools.map((tool) => `tool:${tool}`)];
}

  const createAgentSchema = z.object({
    name: z.string().trim().min(1).max(80),
    role: z.string().trim().min(1).max(500),
    specialization: z.string().trim().min(1).max(60),
    skills: z.array(z.string().trim().min(1).max(60)).max(40).optional(),
    tools: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    permissions: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    instructions: z.string().trim().max(4000).optional(),
    model: z.object({ provider: z.string().max(60).optional(), model: z.string().max(120).optional() }).strict().optional(),
  }).strict();

  router.post('/agents', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = createAgentSchema.parse(req.body ?? {});
    const spec = SPECIALIZATIONS.find((entry) => entry.id === body.specialization);
    const requestedPermissions = body.permissions ?? spec?.permissions ?? [];
    const requestedTools = body.tools ?? spec?.tools ?? [];
    const sensitive = highRiskAgentCapabilities(requestedPermissions, requestedTools, workspace(res));
    if (sensitive.length && roleRank(roleOf(res)) < roleRank('admin')) {
      res.status(403).json({ error: 'High-risk agent capabilities require an admin', code: 'HIGH_RISK_CAPABILITY_REQUIRES_ADMIN', capabilities: sensitive });
      return;
    }
    const agent = createAgent({ ...body, workspaceId: workspace(res), actor: actor(res), source: 'user' });
    res.status(201).json(agent);
  }));

  router.get('/agents/:id', asyncWrap((req, res) => {
    const agent = getAgent(workspace(res), param(req, 'id'));
    if (!agent) { res.status(404).json({ error: 'Agent not found' }); return; }
    res.json(agent);
  }));

  router.get('/agents/:id/versions', asyncWrap((req, res) => {
    const agent = getAgent(workspace(res), param(req, 'id'));
    if (!agent) { res.status(404).json({ error: 'Agent not found' }); return; }
    res.json(listAgentVersions(workspace(res), agent.id));
  }));

  const updateAgentSchema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    role: z.string().trim().min(1).max(500).optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(40).optional(),
    tools: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    permissions: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    instructions: z.string().trim().max(4000).optional(),
    status: z.enum(['active', 'paused', 'archived']).optional(),
    model: z.object({ provider: z.string().max(60).optional(), model: z.string().max(120).optional() }).strict().optional(),
  }).strict();

  router.patch('/agents/:id', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = updateAgentSchema.parse(req.body ?? {});
    const sensitive = highRiskAgentCapabilities(body.permissions ?? [], body.tools ?? [], workspace(res));
    if (sensitive.length && roleRank(roleOf(res)) < roleRank('admin')) {
      res.status(403).json({ error: 'High-risk agent capabilities require an admin', code: 'HIGH_RISK_CAPABILITY_REQUIRES_ADMIN', capabilities: sensitive });
      return;
    }
    const agent = updateAgent(workspace(res), param(req, 'id'), body, actor(res));
    if (!agent) { res.status(404).json({ error: 'Agent not found' }); return; }
    res.json(agent);
  }));

  router.delete('/agents/:id', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const ok = deleteAgent(workspace(res), param(req, 'id'), actor(res));
    res.status(ok ? 204 : 404).end();
  }));

  /* ─── Missions / execution ─── */
  router.get('/missions', asyncWrap((_req, res) => {
    res.json(listMissions(workspace(res)));
  }));

  const createMissionSchema = z.object({
    objective: z.string().trim().min(3).max(4000),
    track: z.string().trim().min(1).max(40).optional(),
    memoryScopes: z.array(z.enum(MEMORY_SCOPES)).max(8).optional(),
    memoryScopeIds: z.record(z.string(), z.array(z.string().trim().min(1).max(120)).max(50)).optional(),
    clarifications: z.array(z.object({
      questionId: z.string().trim().min(1).max(120),
      answer: z.string().trim().min(1).max(2000),
    }).strict()).max(12).optional(),
    plannerMode: z.enum(['auto', 'deterministic']).optional(),
    execute: z.boolean().default(true),
  }).strict();

  router.get('/planner', asyncWrap((_req, res) => {
    res.json(getPlannerStatus());
  }));

  router.post('/missions', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = createMissionSchema.parse(req.body ?? {});
    const planned = await createPlannedMission({
      workspaceId: workspace(res), objective: body.objective, actor: actor(res), track: body.track,
      correlationId: correlation(res), memoryScopes: body.memoryScopes,
      memoryScopeIds: body.memoryScopeIds as Partial<Record<MemoryScope, string[]>> | undefined,
      clarifications: body.clarifications, plannerMode: body.plannerMode,
    });
    const missionId = planned.missionId;
    // Execute asynchronously by default; execute:false leaves the mission for a
    // durable worker or an explicit POST /missions/:id/execute.
    if (body.execute) void executeMission(missionId, actor(res)).catch((err) => logger.error({ err, missionId }, 'mission execution failed'));
    res.status(202).json({ ...getMissionDetail(workspace(res), missionId, actor(res)), plannerTrace: planned.planner });
  }));

  router.get('/missions/:id', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    res.json(detail);
  }));

  router.get('/missions/:id/verifications', asyncWrap((req, res) => {
    res.json(listVerifications(workspace(res), { missionId: param(req, 'id'), limit: 100 }));
  }));

  router.get('/verifications/:id', asyncWrap((req, res) => {
    const record = getVerification(workspace(res), param(req, 'id'));
    if (!record) { res.status(404).json({ error: 'Verification not found' }); return; }
    res.json(record);
  }));

  router.post('/missions/:id/execute', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    const body = z.object({ concurrency: z.number().int().min(1).max(8).optional() }).strict().parse(req.body ?? {});
    await executeMission(detail.id, actor(res), { concurrency: body.concurrency });
    res.json(getMissionDetail(workspace(res), detail.id, actor(res)));
  }));

  router.post('/system/alpha-smoke', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ missionId: z.string().trim().min(1).max(120).optional() }).strict().parse(req.body ?? {});
    try {
      res.json(await runAlphaSmoke(workspace(res), body.missionId ?? '', actor(res)));
    } catch (err) {
      res.status(422).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }));

  router.post('/system/alpha-demo', asyncWrap(async (req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    if (!rateLimit(workspace(res), 2, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    try {
      res.json(await runAlphaDemo(workspace(res), actor(res)));
    } catch (err) {
      res.status(422).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }));

  router.post('/missions/:id/tasks/:taskId/replan', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().parse(req.body ?? {});
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    const task = detail.tasks.find((candidate) => candidate.id === param(req, 'taskId'));
    if (!task) { res.status(404).json({ error: 'Task not found' }); return; }
    const candidate = alternativeForTask({ tool: task.tool, toolInput: task.toolInput });
    if (!candidate) { res.status(409).json({ error: 'No implemented equivalent alternative exists', code: 'NO_IMPLEMENTED_ALTERNATIVE' }); return; }
    const transition = applyAdaptiveReplan({ workspaceId: workspace(res), missionId: detail.id, taskId: task.id, reason: body.reason, actor: actor(res) });
    res.status(transition.applied ? 200 : 409).json({ transition, mission: getMissionDetail(workspace(res), detail.id, actor(res)) });
  }));

  router.post('/missions/:id/pause', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const changed = pauseMission(workspace(res), param(req, 'id'), actor(res));
    if (!changed) { res.status(404).json({ error: 'Mission not found or not pausable' }); return; }
    res.json(getMissionDetail(workspace(res), param(req, 'id'), actor(res)));
  }));

  router.post('/missions/:id/resume', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const changed = resumeMission(workspace(res), param(req, 'id'), actor(res));
    if (!changed) { res.status(404).json({ error: 'Mission not found or not resumable' }); return; }
    await executeMission(param(req, 'id'), actor(res));
    res.json(getMissionDetail(workspace(res), param(req, 'id'), actor(res)));
  }));

  router.post('/missions/:id/cancel', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const changed = cancelMission(workspace(res), param(req, 'id'), actor(res));
    if (!changed) { res.status(404).json({ error: 'Mission not found or not cancellable' }); return; }
    res.json(getMissionDetail(workspace(res), param(req, 'id'), actor(res)));
  }));

  router.get('/missions/:id/leases', asyncWrap((req, res) => {
    res.json(listTaskLeases(workspace(res), param(req, 'id')));
  }));

  router.get('/tasks/:id/checkpoints', asyncWrap((req, res) => {
    res.json(listTaskCheckpoints(workspace(res), param(req, 'id')));
  }));

  /* ─── AI usage ledger (operator-facing) ─── */
  router.get('/usage', asyncWrap((req, res) => {
    const days = Math.min(Math.max(Number(req.query['days']) || 30, 1), 90);
    if (production) {
      // Deployment-level spend is operator data: requires the admin key.
      if (!ADMIN_API_KEY) { res.status(403).json({ error: 'Set ADMIN_API_KEY to expose the usage ledger in production' }); return; }
      const key = req.header('x-admin-key') ?? '';
      if (!key || !safeEqual(key, ADMIN_API_KEY)) { res.status(401).json({ error: 'x-admin-key required' }); return; }
    }
    res.json(getAiUsageSummary(days, workspace(res)));
  }));

  /* ─── Self-built playbooks ─── */
  router.get('/playbooks', asyncWrap((_req, res) => {
    res.json(listPlaybooks(workspace(res)));
  }));

  router.delete('/playbooks/:id', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const ok = deletePlaybook(workspace(res), param(req, 'id'), actor(res));
    res.status(ok ? 204 : 404).end();
  }));

  /* ─── Governance: approvals, autonomy policy, devices ─── */
  router.get('/benchmarks/domains', asyncWrap((_req, res) => {
    res.json(listScientificDomains());
  }));

  router.post('/benchmarks/run', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(await runBenchmarkSuite(workspace(res)));
  }));

  router.post('/benchmarks/alpha/run', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(await runAlphaBenchmarkSuite(workspace(res)));
  }));

  router.get('/benchmarks/alpha/runs', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ suiteVersion: ALPHA_BENCHMARK_SUITE_VERSION, runs: listBenchmarkRuns(workspace(res), rawLimit).filter((run) => run.suiteVersion === ALPHA_BENCHMARK_SUITE_VERSION) });
  }));

  router.get('/benchmarks/runs', asyncWrap((req, res) => {
    res.json(listBenchmarkRuns(workspace(res), 20));
  }));

  router.post('/benchmarks/decision-quality', asyncWrap(async (_req, res) => {
    if (!rateLimit(workspace(res), 5, _req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(await runDecisionQualityBenchmark({ workspaceId: workspace(res), actor: actor(res) }));
  }));

  router.get('/method-evidence', asyncWrap((req, res) => {
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : 'active';
    const allowed = new Set(['active', 'superseded', 'revoked', 'all']);
    if (!allowed.has(status)) { res.status(400).json({ error: 'Invalid evidence status' }); return; }
    const toolId = typeof req.query['toolId'] === 'string' ? req.query['toolId'].slice(0, 120) : undefined;
    const limit = typeof req.query['limit'] === 'string' ? Number.parseInt(req.query['limit'], 10) : 100;
    res.json(listMethodEvidence(workspace(res), {
      toolId, status: status as 'active' | 'superseded' | 'revoked' | 'all',
      limit: Number.isFinite(limit) ? limit : 100,
    }));
  }));

  router.get('/method-evidence/:id', asyncWrap((req, res) => {
    const evidence = getMethodEvidence(workspace(res), param(req, 'id'));
    if (!evidence) { res.status(404).json({ error: 'Method evidence not found' }); return; }
    res.json(evidence);
  }));

  router.post('/method-evidence/:id/revoke', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().parse(req.body ?? {});
    if (!getMethodEvidence(workspace(res), param(req, 'id'))) { res.status(404).json({ error: 'Method evidence not found' }); return; }
    res.json(revokeMethodEvidence(workspace(res), param(req, 'id'), actor(res), body.reason));
  }));

  router.post('/method-evidence/:id/supersede', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ supersededBy: z.string().trim().min(1).max(120), reason: z.string().trim().min(3).max(500) }).strict().parse(req.body ?? {});
    const evidence = getMethodEvidence(workspace(res), param(req, 'id'));
    if (!evidence) { res.status(404).json({ error: 'Method evidence not found' }); return; }
    const replacement = getMethodEvidence(workspace(res), body.supersededBy);
    if (!replacement || replacement.status !== 'active') { res.status(400).json({ error: 'Replacement method evidence must be active' }); return; }
    if (replacement.toolId !== evidence.toolId) { res.status(400).json({ error: 'Replacement method evidence must use the same tool' }); return; }
    res.json(supersedeMethodEvidence(workspace(res), param(req, 'id'), body.supersededBy, actor(res), body.reason));
  }));

  router.get('/lessons', asyncWrap((req, res) => {
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : 'all';
    const allowed = new Set(['candidate', 'tested', 'promoted', 'rejected', 'revoked', 'all']);
    if (!allowed.has(status)) { res.status(400).json({ error: 'Invalid lesson status' }); return; }
    res.json(listLessons(workspace(res), { status: status as 'candidate' | 'tested' | 'promoted' | 'rejected' | 'revoked' | 'all', limit: 100 }));
  }));

  router.get('/lessons/:id', asyncWrap((req, res) => {
    const lesson = getLesson(workspace(res), param(req, 'id'));
    if (!lesson) { res.status(404).json({ error: 'Lesson not found' }); return; }
    res.json(lesson);
  }));

  router.post('/lessons/collect', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ missionId: z.string().trim().min(1).max(100) }).strict().parse(req.body ?? {});
    res.json(collectCandidateLessons(workspace(res), body.missionId, actor(res)));
  }));

  router.get('/lessons/:id/history', asyncWrap((req, res) => {
    const lesson = getLesson(workspace(res), param(req, 'id'));
    if (!lesson) { res.status(404).json({ error: 'Lesson not found' }); return; }
    res.json(listLessonEvents(workspace(res), lesson.id));
  }));

  router.post('/lessons/:id/evaluate', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(evaluateLesson(workspace(res), param(req, 'id'), actor(res)));
  }));

  router.post('/lessons/:id/promote', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(promoteLesson(workspace(res), param(req, 'id'), actor(res)));
  }));

  router.post('/lessons/:id/reject', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().max(500).optional().default('') }).strict().parse(req.body ?? {});
    res.json(rejectLesson(workspace(res), param(req, 'id'), actor(res), body.reason));
  }));

  router.post('/lessons/:id/evolve', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(await evolveLessonCandidate(workspace(res), param(req, 'id'), actor(res)));
  }));

  router.post('/lessons/:id/rollback', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().parse(req.body ?? {});
    res.json(rollbackLessonCandidate(workspace(res), param(req, 'id'), actor(res), body.reason));
  }));

  router.post('/lessons/:id/revoke', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().parse(req.body ?? {});
    res.json(revokeLesson(workspace(res), param(req, 'id'), actor(res), body.reason));
  }));

  router.get('/lessons/:id/applications', asyncWrap((req, res) => {
    const lesson = getLesson(workspace(res), param(req, 'id'));
    if (!lesson) { res.status(404).json({ error: 'Lesson not found' }); return; }
    res.json(listLessonApplications(workspace(res), lesson.id));
  }));

  router.post('/lessons/:id/applications', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      missionId: z.string().trim().min(1).max(100),
      taskId: z.string().trim().min(1).max(100).optional(),
      source: z.string().trim().min(1).max(80).optional(),
    }).strict().parse(req.body ?? {});
    res.status(201).json(recordLessonApplication(workspace(res), param(req, 'id'), body, actor(res)));
  }));

  router.post('/lessons/:id/outcomes', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      applicationId: z.string().trim().min(1).max(100),
      evidence: z.unknown().optional(),
    }).strict().parse(req.body ?? {});
    res.json(recordLessonOutcome(workspace(res), param(req, 'id'), body, actor(res)));
  }));

  router.post('/problems/understand', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(1).max(4000),
      track: z.string().trim().min(1).max(40).optional(),
    }).strict().parse(req.body ?? {});
    res.json(understandProblem(body));
  }));

  router.get('/missions/:id/problem', asyncWrap((req, res) => {
    const profile = getProblemProfile(workspace(res), param(req, 'id'));
    if (!profile) { res.status(404).json({ error: 'Problem profile not found' }); return; }
    res.json(profile);
  }));

  router.get('/missions/:id/problem-model', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    if (!detail.problemModel) { res.status(404).json({ error: 'Unified problem model not found' }); return; }
    res.json(detail.problemModel);
  }));

  router.get('/missions/:id/composition', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    const composition = getComposition(workspace(res), detail.id);
    if (!composition) { res.status(404).json({ error: 'Capability composition not found' }); return; }
    res.json(composition);
  }));

  router.get('/missions/:id/outcome', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    const outcome = getMissionOutcome(workspace(res), detail.id);
    if (!outcome) { res.status(404).json({ error: 'Outcome verification not found' }); return; }
    res.json(outcome);
  }));

  router.get('/reasoning/status', asyncWrap((_req, res) => {
    const status = reasoningProviderStatus();
    res.json({
      configured: status.configured, provider: status.name, model: status.model,
      mode: status.configured ? 'model-assisted-available' : 'deterministic',
      notice: status.notice,
      limits: ['Provider proposals are unverified.', 'Deterministic checks, permissions and approvals remain authoritative.', 'No provider key is returned by this endpoint.'],
    });
  }));

  router.post('/problems/reason', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const evidenceSchema = z.object({
      statement: z.string().trim().min(1).max(2000),
      kind: z.enum(['user-fact', 'assumption']).optional(),
      source: z.string().trim().max(200).optional(),
      sourceId: z.string().trim().max(200).optional(),
      confidence: z.number().min(0).max(1).optional(),
    }).strict();
    const body = z.object({
      objective: z.string().trim().min(3).max(4000),
      track: z.string().trim().min(1).max(40).optional(),
      useModel: z.boolean().optional(),
      memoryScopes: z.array(z.enum(MEMORY_SCOPES)).max(8).optional(),
      memoryScopeIds: z.record(z.string(), z.array(z.string().trim().min(1).max(120)).max(50)).optional(),
      evidence: z.array(evidenceSchema).max(20).optional(),
    }).strict().parse(req.body ?? {});
    const evidence = (body.evidence ?? []).map((item) => ({
      ...item, kind: item.kind ?? 'user-fact', source: item.source ?? 'user:reasoning-evidence',
      trust: item.kind === 'assumption' ? 'assumption' as const : 'unverified' as const,
    }));
    const model = body.useModel
      ? await analyzeProblemReasoning({
        workspaceId: workspace(res), objective: body.objective, track: body.track, evidence, useModel: true,
        actor: actor(res), scopes: body.memoryScopes,
        scopeIds: body.memoryScopeIds as Partial<Record<MemoryScope, string[]>> | undefined,
      })
      : buildDeterministicReasoning({
        workspaceId: workspace(res), objective: body.objective, track: body.track, evidence,
        actor: actor(res), scopes: body.memoryScopes,
        scopeIds: body.memoryScopeIds as Partial<Record<MemoryScope, string[]>> | undefined,
      });
    res.json(model);
  }));

  router.get('/missions/:id/reasoning', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    const model = getReasoningModel(workspace(res), detail.id);
    if (!model) { res.status(404).json({ error: 'Reasoning model not found' }); return; }
    res.json(filterReasoningForActor(model, workspace(res), actor(res)));
  }));

  router.get('/missions/:id/reasoning/versions', asyncWrap((req, res) => {
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    res.json(listReasoningVersions(workspace(res), detail.id, 10)
      .map((version) => ({ ...version, model: filterReasoningForActor(version.model, workspace(res), actor(res)) })));
  }));

  router.post('/missions/:id/reasoning/evidence', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const detail = getMissionDetail(workspace(res), param(req, 'id'), actor(res));
    if (!detail) { res.status(404).json({ error: 'Mission not found' }); return; }
    const body = z.object({
      evidence: z.array(z.object({
        statement: z.string().trim().min(1).max(2000),
        kind: z.enum(['user-fact', 'assumption']).optional(),
        source: z.string().trim().max(200).optional(),
        sourceId: z.string().trim().max(200).optional(),
        confidence: z.number().min(0).max(1).optional(),
        contradicts: z.array(z.string().trim().max(100)).max(20).optional(),
      }).strict()).min(1).max(20),
    }).strict().parse(req.body ?? {});
    const evidence = body.evidence.map((item) => ({
      ...item, kind: item.kind ?? 'user-fact', source: item.source ?? 'user:reasoning-evidence',
      trust: item.kind === 'assumption' ? 'assumption' as const : 'unverified' as const,
    }));
    const result = addReasoningEvidence({ workspaceId: workspace(res), missionId: detail.id, evidence, actor: actor(res) });
    if (!result) { res.status(404).json({ error: 'Reasoning model not found' }); return; }
    res.status(201).json({ ...result, model: filterReasoningForActor(result.model, workspace(res), actor(res)) });
  }));

  router.post('/problems/analyze', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(3).max(4000), track: z.string().trim().min(1).max(40).optional(),
      memoryScopes: z.array(z.enum(MEMORY_SCOPES)).max(8).optional(),
      memoryScopeIds: z.record(z.string(), z.array(z.string().trim().min(1).max(120)).max(50)).optional(),
    }).strict().parse(req.body ?? {});
    res.json(modelProblem({
      workspaceId: workspace(res), objective: body.objective, track: body.track, actor: actor(res),
      scopes: body.memoryScopes, scopeIds: body.memoryScopeIds as Partial<Record<MemoryScope, string[]>> | undefined,
    }));
  }));

  router.post('/problems/clarify', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(3).max(4000), track: z.string().trim().min(1).max(40).optional(),
      answers: z.record(z.string().trim().min(1).max(120), z.string().trim().min(1).max(2000)).optional(),
    }).strict().parse(req.body ?? {});
    const unified = modelProblem({ workspaceId: workspace(res), objective: body.objective, track: body.track, actor: actor(res) });
    const reasoning = buildDeterministicReasoning({
      workspaceId: workspace(res), objective: body.objective, track: body.track,
      baseProblem: unified, actor: actor(res),
    });
    const plan = buildPlan(body.objective, body.track, workspace(res));
    const research = planResearch({ objective: body.objective, reasoning, problem: unified, urls: extractUrls(body.objective) });
    res.json(buildClarificationPlan({ problem: unified.baseProfile, reasoning, plan, research, answers: body.answers }));
  }));

  router.post('/problems/research', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(3).max(4000), track: z.string().trim().min(1).max(40).optional(),
      urls: z.array(z.string().url().max(2000)).max(5).optional(),
    }).strict().parse(req.body ?? {});
    const unified = modelProblem({ workspaceId: workspace(res), objective: body.objective, track: body.track, actor: actor(res) });
    const reasoning = buildDeterministicReasoning({
      workspaceId: workspace(res), objective: body.objective, track: body.track,
      baseProblem: unified, actor: actor(res),
    });
    res.json(planResearch({
      objective: body.objective, reasoning, problem: unified,
      urls: body.urls ?? extractUrls(body.objective),
    }));
  }));

  router.post('/problems/compose', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(3).max(4000), track: z.string().trim().max(40).optional(),
      memoryScopes: z.array(z.enum(MEMORY_SCOPES)).max(8).optional(),
      memoryScopeIds: z.record(z.string(), z.array(z.string().trim().min(1).max(120)).max(50)).optional(),
    }).strict().parse(req.body ?? {});
    const composed = composeMissionPlan({
      workspaceId: workspace(res), objective: body.objective, track: body.track ?? 'composite',
      actor: actor(res), scopes: body.memoryScopes,
      scopeIds: body.memoryScopeIds as Partial<Record<MemoryScope, string[]>> | undefined,
    });
    res.json({ model: composed.model, graph: composed.graph, strategy: composed.strategy, tasks: composed.tasks });
  }));

  router.get('/missions/:id/plans', asyncWrap((req, res) => {
    res.json(listPlanVersions(workspace(res), param(req, 'id')));
  }));

  router.post('/missions/:id/replan', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).strict().parse(req.body ?? {});
    const version = replanMission(workspace(res), param(req, 'id'), body.reason, actor(res));
    saveDecisionRecord({
      workspaceId: workspace(res), missionId: version.missionId, kind: 'replan',
      comparison: { version: version.version, strategy: version.strategy, plan: version.plan, comparison: version.comparison },
      reason: body.reason, actor: actor(res),
    });
    res.json(version);
  }));

  router.get('/settings/action-budget', asyncWrap((_req, res) => {
    res.json(getActionBudget(workspace(res)));
  }));

  router.get('/settings/execution-budget', asyncWrap((_req, res) => {
    res.json({ budget: getExecutionBudget(workspace(res)), status: executionBudgetSnapshot(workspace(res)) });
  }));

  router.post('/settings/execution-budget', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      enabled: z.boolean().optional(),
      maxMissionsPerDay: z.number().int().min(1).max(1_000).optional(),
      maxTaskRunsPerMission: z.number().int().min(1).max(10_000).optional(),
      maxAiTokensPerDay: z.number().int().min(1_000).max(1_000_000_000).optional(),
      maxResearchRuntimeMinutesPerDay: z.number().int().min(1).max(1_440).optional(),
      maxCostUsdPerDay: z.number().finite().min(0).max(1_000_000).optional(),
      maxConsecutiveFailures: z.number().int().min(1).max(1_000).optional(),
    }).strict().parse(req.body ?? {});
    res.json(setExecutionBudget(workspace(res), body, actor(res)));
  }));

  router.get('/execution-budget', asyncWrap((_req, res) => {
    res.json(executionBudgetSnapshot(workspace(res)));
  }));

  router.get('/settings/execution-limits', asyncWrap((_req, res) => {
    res.json(getExecutionLimits(workspace(res)));
  }));

  router.post('/settings/execution-limits', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      maxConcurrentTasks: z.number().int().min(1).max(8).optional(),
      leaseTtlMs: z.number().int().min(1_000).max(600_000).optional(),
      maxAttempts: z.number().int().min(1).max(5).optional(),
    }).strict().parse(req.body ?? {});
    res.json(setExecutionLimits(workspace(res), body, actor(res)));
  }));

  router.post('/settings/action-budget', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      maxAmountUsd: z.number().finite().min(0).max(100_000_000).optional(),
      maxApprovalsPerMission: z.number().int().min(1).max(100).optional(),
      approvalTtlMinutes: z.number().int().min(1).max(10_080).optional(),
    }).strict().parse(req.body ?? {});
    res.json(setActionBudget(workspace(res), body, actor(res)));
  }));

  router.get('/approvals', asyncWrap((req, res) => {
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : 'pending';
    const allowed = new Set(['pending', 'approved', 'denied', 'expired', 'all']);
    res.json(listApprovals(workspace(res), { status: (allowed.has(status) ? status : 'pending') as 'pending' | 'approved' | 'denied' | 'expired' | 'all', limit: 50 }));
  }));

  router.post('/approvals/:id/decide', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      decision: z.enum(['approved', 'denied']),
      note: z.string().trim().max(500).optional().default(''),
    }).strict().parse(req.body ?? {});
    try {
      const approval = getApproval(workspace(res), param(req, 'id'));
      if (!approval) { res.status(404).json({ error: 'Approval not found' }); return; }
      if (approval.risk === 'high' && roleRank(roleOf(res)) < roleRank('admin')) {
        res.status(403).json({ error: 'High-risk approvals require an admin', code: 'HIGH_RISK_APPROVAL_REQUIRES_ADMIN' });
        return;
      }
      const decided = decideApproval(workspace(res), param(req, 'id'), body.decision, body.note, actor(res));
      // Approving the gated action automatically resumes the waiting mission.
      if (decided.status === 'approved' && decided.missionId) {
        void executeMission(decided.missionId, actor(res)).catch((err) => logger.error({ err, missionId: decided.missionId }, 'mission resume after approval failed'));
      }
      res.status(200).json(decided);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل القرار' });
    }
  }));

  router.get('/settings/autonomy', asyncWrap((_req, res) => {
    res.json({ policy: getAutonomyPolicy(workspace(res)) });
  }));

  router.post('/settings/autonomy', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ policy: z.enum(['balanced', 'autopilot']) }).strict().parse(req.body ?? {});
    res.json({ policy: setAutonomyPolicy(workspace(res), body.policy, actor(res)) });
  }));

  const deviceToken = (req: express.Request, bodyToken?: unknown): string => {
    const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    const token = typeof bodyToken === 'string' && bodyToken.trim() ? bodyToken.trim() : bearer.trim();
    if (!token) { const err = new Error('Device credential is required') as Error & { code?: string }; err.code = 'credential'; throw err; }
    return token;
  };

  router.get('/devices', asyncWrap((_req, res) => {
    res.json(listDevices(workspace(res)));
  }));

  router.get('/devices/:id/jobs', asyncWrap((req, res) => {
    res.json(listLocalJobs(workspace(res), { deviceId: param(req, 'id') }));
  }));

  router.post('/devices/:id/heartbeat', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      token: z.string().trim().min(20).max(200).optional(),
      capabilities: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
      resources: z.record(z.string(), z.unknown()).optional(),
      protocolVersion: z.number().int().min(1).max(10).optional(),
    }).strict().parse(req.body ?? {});
    try {
      res.json(deviceHeartbeat(param(req, 'id'), { token: deviceToken(req, body.token), capabilities: body.capabilities, resources: body.resources, protocolVersion: body.protocolVersion }));
    } catch (err) {
      const code = ((err as { code?: string }).code) ?? 'error';
      const status = code === 'revoked' ? 409 : code === 'not_paired' ? 409 : code === 'credential' ? 401 : 404;
      res.status(status).json({ error: err instanceof Error ? err.message : 'تعذر تسجيل نبض الجهاز' });
    }
  }));

  router.post('/devices/pair', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      name: z.string().trim().min(1).max(80),
      platform: z.string().trim().min(1).max(40),
      capabilities: z.array(z.enum(['shell', 'fs.read', 'fs.write', 'fs.list', 'browser', 'desktop'])).max(10).optional(),
    }).strict().parse(req.body ?? {});
    const { device, pairingCode } = requestDevicePairing(workspace(res), body, actor(res));
    // pairingCode is returned ONLY here, once; it is stored hashed and single-use.
    res.status(201).json({ ...device, pairingCode, note: 'احفظ الرمز الآن — لن يظهر مرة أخرى. أدخله في وكيل الجهاز المحلي لإتمام الاقتران.' });
  }));

  router.post('/devices/:id/redeem', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      code: z.string().trim().min(4).max(32),
      fingerprint: z.string().trim().min(4).max(128),
    }).strict().parse(req.body ?? {});
    try {
      const paired = redeemDevicePairing(workspace(res), { deviceId: param(req, 'id'), code: body.code, fingerprint: body.fingerprint }, actor(res), true);
      res.json({ ...paired, note: 'deviceToken is shown once. Store it in the local worker; it is hashed on the server.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إتمام الاقتران' });
    }
  }));

  router.post('/devices/:id/revoke', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    try {
      res.json(revokeDevice(workspace(res), param(req, 'id'), actor(res)));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'الجهاز غير موجود' });
    }
  }));

  router.post('/devices/:id/jobs/claim', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 300, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      token: z.string().trim().min(20).max(200).optional(),
      capabilities: z.array(z.string().trim().min(1).max(40)).max(20),
      resources: z.record(z.string(), z.unknown()).optional(),
      protocolVersion: z.number().int().min(1).max(10).optional(),
      leaseMs: z.number().int().min(5_000).max(600_000).optional(),
    }).strict().parse(req.body ?? {});
    try {
      const job = claimLocalJob({ deviceId: param(req, 'id'), token: deviceToken(req, body.token), capabilities: body.capabilities, resources: body.resources, protocolVersion: body.protocolVersion, leaseMs: body.leaseMs });
      res.json({ job });
    } catch (err) {
      const code = ((err as { code?: string }).code) ?? 'error';
      res.status(code === 'credential' ? 401 : code === 'revoked' || code === 'not_paired' ? 409 : 404).json({ error: err instanceof Error ? err.message : 'تعذر جلب المهمة' });
    }
  }));

  router.post('/devices/:id/jobs/:jobId/heartbeat', asyncWrap((req, res) => {
    const body = z.object({ token: z.string().trim().min(20).max(200).optional(), leaseMs: z.number().int().min(5_000).max(600_000).optional() }).strict().parse(req.body ?? {});
    try { res.json(heartbeatLocalJob({ deviceId: param(req, 'id'), token: deviceToken(req, body.token), jobId: param(req, 'jobId'), leaseMs: body.leaseMs })); }
    catch (err) { res.status(404).json({ error: err instanceof Error ? err.message : 'المهمة غير موجودة' }); }
  }));

  router.post('/devices/:id/jobs/:jobId/complete', asyncWrap((req, res) => {
    const body = z.object({
      token: z.string().trim().min(20).max(200).optional(),
      status: z.enum(['completed', 'failed']),
      output: z.unknown().optional(),
      error: z.string().max(4_000).optional(),
      logs: z.array(z.unknown()).max(500).optional(),
      artifacts: z.array(z.object({ name: z.string().trim().min(1).max(200), kind: z.string().max(40).optional(), content: z.string().max(1_000_000) })).max(20).optional(),
    }).strict().parse(req.body ?? {});
    try {
      const job = completeLocalJob({ deviceId: param(req, 'id'), token: deviceToken(req, body.token), jobId: param(req, 'jobId'), status: body.status, output: body.output, error: body.error, logs: body.logs, artifacts: body.artifacts });
      res.json(job);
    } catch (err) {
      const code = ((err as { code?: string }).code) ?? 'error';
      res.status(code === 'credential' ? 401 : 422).json({ error: err instanceof Error ? err.message : 'تعذر إكمال المهمة' });
    }
  }));

  /* ─── Environment/capability registry and routed execution ─── */
  router.get('/environments', asyncWrap(async (_req, res) => {
    res.json(await environmentRegistry(workspace(res)));
  }));

  router.post('/environments/exec', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      tool: z.enum(['cloud.exec', 'cloud.write_file', 'cloud.read_file', 'cloud.list_files']).default('cloud.exec'),
      input: z.record(z.string(), z.unknown()).default({}),
    }).strict().parse(req.body ?? {});
    const result = await runTool(body.tool, body.input, {
      workspaceId: workspace(res), actor: actor(res), requestedBy: actor(res),
      permissions: new Set(['runtime:execute', 'runtime:write', 'runtime:read']),
      toolAllowlist: new Set([body.tool]),
    });
    res.status(result.ok ? 200 : 422).json(result);
  }));

  /* ─── Optimization & simulation (real solvers) ─── */
  router.post('/optimize/employee-schedule', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      employees: z.array(z.object({
        id: z.string().min(1).max(60), name: z.string().min(1).max(120),
        hourlyCost: z.number().finite().min(0).max(100_000),
        availability: z.array(z.string().min(1).max(60)).max(50),
        maxAssignments: z.number().int().min(1).max(20).optional(),
      })).min(1).max(500),
      shifts: z.array(z.object({ id: z.string().min(1).max(60), name: z.string().min(1).max(120), demand: z.number().int().min(0).max(5000) })).min(1).max(100),
    }).strict().parse(req.body ?? {});
    const result = await solveEmployeeSchedule(body);
    res.status(result.feasible ? 200 : 422).json(result);
  }));

  router.post('/optimize/lp', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      sense: z.enum(['minimize', 'maximize']),
      objective: z.array(z.object({ var: z.string().min(1).max(60), coeff: z.number().finite() })).min(1),
      constraints: z.array(z.object({
        name: z.string().max(60).optional(),
        terms: z.array(z.object({ var: z.string().min(1).max(60), coeff: z.number().finite() })).min(1),
        op: z.enum(['<=', '>=', '=']),
        rhs: z.number().finite(),
      })).min(1),
      integerVars: z.array(z.string().min(1).max(60)).optional(),
      binaryVars: z.array(z.string().min(1).max(60)).optional(),
      bounds: z.record(z.string(), z.object({ lower: z.number().finite().optional(), upper: z.number().finite().optional() })).optional(),
      model: z.object({
        sense: z.enum(['minimize', 'maximize']),
        objective: z.array(z.object({ var: z.string().min(1).max(60), coeff: z.number().finite() })).min(1),
        constraints: z.array(z.object({
          name: z.string().max(60).optional(),
          terms: z.array(z.object({ var: z.string().min(1).max(60), coeff: z.number().finite() })).min(1),
          op: z.enum(['<=', '>=', '=']),
          rhs: z.number().finite(),
        })).min(1),
        integerVars: z.array(z.string().min(1).max(60)).optional(),
        binaryVars: z.array(z.string().min(1).max(60)).optional(),
        bounds: z.record(z.string(), z.object({ lower: z.number().finite().optional(), upper: z.number().finite().optional() })).optional(),
      }).strict().optional(),
    }).strict().refine((value) => Boolean(value.model || (value.sense && value.objective && value.constraints)), { message: 'Provide a model or sense, objective and constraints' }).parse(req.body ?? {});
    res.json(await solveLp(body.model ?? {
      sense: body.sense!, objective: body.objective!, constraints: body.constraints!,
      ...(body.integerVars ? { integerVars: body.integerVars } : {}),
      ...(body.binaryVars ? { binaryVars: body.binaryVars } : {}),
      ...(body.bounds ? { bounds: body.bounds } : {}),
    }));
  }));

  router.post('/optimize/assignment', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      costMatrix: z.array(z.array(z.number().finite()).min(1)).min(1).max(200),
      rowLabels: z.array(z.string().max(120)).optional(),
      colLabels: z.array(z.string().max(120)).optional(),
    }).strict().parse(req.body ?? {});
    res.json(solveAssignment(body.costMatrix, body.rowLabels, body.colLabels));
  }));

  router.post('/optimize/shortest-path', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      model: z.unknown().optional(),
      nodes: z.array(z.string().min(1).max(120)).max(2_000).optional(),
      edges: z.array(z.object({ from: z.string().min(1).max(120), to: z.string().min(1).max(120), weight: z.number().finite(), id: z.string().max(160).optional() }).strict()).min(1).max(5_000).optional(),
      start: z.string().min(1).max(120).optional(),
      goal: z.string().min(1).max(120).optional(),
      directed: z.boolean().optional(),
      heuristic: z.record(z.string(), z.number().finite().min(0)).optional(),
      algorithm: z.enum(['auto', 'dijkstra', 'a_star']).optional(),
    }).strict().parse(req.body ?? {});
    const result = await runTool('graph.shortest_path', body, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result.ok ? result.output : { error: result.error });
  }));

  router.post('/simulate/monte-carlo', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      trials: z.number().int().min(100).max(100_000).default(10_000),
      seed: z.number().int().default(42),
      items: z.array(z.object({ name: z.string().min(1).max(120), optimistic: z.number().finite(), likely: z.number().finite(), pessimistic: z.number().finite() })).min(1).max(100),
    }).strict().parse(req.body ?? {});
    const result = await runTool('sim.monte_carlo', body, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result);
  }));

  router.post('/decision/matrix', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      criteria: z.array(z.object({ id: z.string().min(1).max(60), label: z.string().min(1).max(120), weight: z.number().finite().positive() })).min(1).max(30),
      alternatives: z.array(z.object({ name: z.string().min(1).max(120), scores: z.record(z.string(), z.number().finite().min(0).max(10)) })).min(2).max(50),
    }).strict().parse(req.body ?? {});
    const result = await runTool('decision.weighted_matrix', body, { workspaceId: workspace(res), actor: actor(res), permissions: new Set<string>() });
    res.status(result.ok ? 200 : 422).json(result);
  }));

  /* ─── Memory ─── */
  router.get('/memory', asyncWrap((req, res) => {
    const scope = typeof req.query['scope'] === 'string' ? req.query['scope'] as MemoryScope : undefined;
    const scopeId = typeof req.query['scopeId'] === 'string' ? req.query['scopeId'].slice(0, 120) : undefined;
    const q = typeof req.query['q'] === 'string' ? req.query['q'].slice(0, 500) : undefined;
    const limit = Number(req.query['limit'] ?? 50);
    const filter = {
      scope: scope && MEMORY_SCOPES.includes(scope) ? scope : undefined,
      scopeId, limit, actor: actor(res),
    };
    if (q) { res.json(searchMemories(workspace(res), q, filter)); return; }
    res.json(listMemories(workspace(res), filter));
  }));

  router.get('/memory/retrievals', asyncWrap((req, res) => {
    const role = getWorkspaceRole(workspace(res), actor(res));
    const requestedActor = typeof req.query['actor'] === 'string' ? req.query['actor'].slice(0, 200) : actor(res);
    if (roleRank(role) < roleRank('admin') && requestedActor !== actor(res)) {
      res.status(403).json({ error: 'Only an admin may inspect another actor\'s retrieval snapshots' });
      return;
    }
    const missionId = typeof req.query['missionId'] === 'string' ? req.query['missionId'].slice(0, 100) : undefined;
    res.json(listMemoryRetrievals(workspace(res), {
      missionId, actor: requestedActor, limit: Number(req.query['limit'] ?? 50),
    }));
  }));

  router.get('/memory/:id/versions', asyncWrap((req, res) => {
    const versions = listMemoryVersions(workspace(res), param(req, 'id'), actor(res));
    if (versions === null) { res.status(404).json({ error: 'Memory record not found or not visible' }); return; }
    res.json(versions);
  }));

  router.post('/memory', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      scope: z.enum(MEMORY_SCOPES),
      scopeId: z.string().trim().max(120).optional(),
      content: z.string().trim().min(1).max(20_000),
      tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
      visibility: z.enum(['workspace', 'owner']).optional(),
      ttlDays: z.number().int().min(1).max(3650).nullish(),
    }).strict().parse(req.body ?? {});
    try {
      res.status(201).json(addMemory({ workspaceId: workspace(res), scope: body.scope, scopeId: body.scopeId, content: body.content, tags: body.tags, provenance: 'user', actor: actor(res), visibility: body.visibility, ttlDays: body.ttlDays ?? null }));
    } catch (error) {
      if (error instanceof MemoryPolicyError) { res.status(422).json({ error: error.message, code: error.code }); return; }
      throw error;
    }
  }));

  router.delete('/memory/:id', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.status(deleteMemory(workspace(res), param(req, 'id'), actor(res)) ? 204 : 404).end();
  }));

  /* ─── Organizations ─── */
  router.get('/organizations', asyncWrap((_req, res) => {
    res.json(listOrganizations(workspace(res)));
  }));

  router.post('/organizations', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(10).max(4000),
      name: z.string().trim().min(1).max(120).optional(),
    }).strict().parse(req.body ?? {});
    res.status(201).json(await buildOrganization({ workspaceId: workspace(res), objective: body.objective, name: body.name, actor: actor(res) }));
  }));

  /* ─── Cloud computer & browser runtime ─── */
  const sessionView = (session: ReturnType<typeof getRuntimeSession>) => session ? ({
    id: session.id, kind: session.kind, provider: session.provider, status: session.status,
    missionId: session.missionId, taskId: session.taskId, limits: session.limits, error: session.error,
    metadata: { currentUrl: session.metadata['currentUrl'] ?? null, currentTitle: session.metadata['currentTitle'] ?? null, lastAction: session.metadata['lastAction'] ?? null, isolated: session.metadata['isolated'] ?? null, network: session.metadata['network'] ?? null, provider: session.metadata['provider'] ?? null, sandbox: session.metadata['sandbox'] ?? null },
    createdAt: session.createdAt, startedAt: session.startedAt, endedAt: session.endedAt, expiresAt: new Date(session.expiresAt).toISOString(),
  }) : null;

  router.post('/runtime/browser-approvals', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      action: z.enum(['click', 'type', 'select']), sessionId: z.string().trim().min(1).max(80),
      selector: z.string().max(500).optional(), text: z.string().max(10_000).optional(), value: z.string().max(500).optional(),
    }).strict().parse(req.body ?? {});
    const session = getBrowserSession(workspace(res), body.sessionId);
    if (!session) { res.status(404).json({ error: 'Browser session not found' }); return; }
    if (!canControlSession(res, session)) { res.status(403).json({ error: 'You cannot approve actions for a browser session created by another user' }); return; }
    const toolId = `browser.${body.action}`;
    const input = body.action === 'click'
      ? { sessionId: body.sessionId, selector: body.selector, text: body.text }
      : body.action === 'type'
        ? { sessionId: body.sessionId, selector: body.selector, text: body.text, submit: false }
        : { sessionId: body.sessionId, selector: body.selector, value: body.value };
    const intent = financialIntent(body.action, input);
    if (!intent.required) { res.status(400).json({ error: 'This browser action is not classified as financial', code: 'NOT_FINANCIAL' }); return; }
    const approval = createApproval({
      workspaceId: workspace(res), toolId, actionSummary: `Financial browser action: ${intent.reason}`,
      risk: 'high', actionClass: 'C', scope: actionScope(undefined, undefined, toolId), toolInput: input,
      requestedBy: actor(res), amountUsd: intent.amountUsd,
      toolDescription: 'Browser action that can move money or capture payment credentials.',
    });
    res.status(201).json(approval);
  }));

  router.get('/runtime/sessions', asyncWrap(async (req, res) => {
    const missionId = typeof req.query['missionId'] === 'string' ? req.query['missionId'] : undefined;
    const kind = req.query['kind'] === 'computer' || req.query['kind'] === 'browser' ? req.query['kind'] : undefined;
    const sessions = runtimeSessionsForWorkspace(workspace(res), missionId, actor(res));
    res.json(kind ? { sessions: sessions[kind] } : sessions);
  }));

  router.post('/runtime/sessions', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      kind: z.enum(['computer', 'browser']).optional(), ttlMinutes: z.number().int().min(1).max(1440).optional(), allowNetwork: z.boolean().optional(),
    }).strict().parse(req.body ?? {});
    if (body.allowNetwork === true && roleOf(res) !== 'admin' && roleOf(res) !== 'owner') { res.status(403).json({ error: 'Only an admin can enable cloud session network access' }); return; }
    const session = body.kind === 'browser'
      ? await createBrowserSession({ workspaceId: workspace(res), actor: actor(res), missionId: undefined, taskId: undefined, ttlMinutes: body.ttlMinutes })
      : await createComputerSession({ workspaceId: workspace(res), actor: actor(res), ttlMinutes: body.ttlMinutes, allowNetwork: body.allowNetwork });
    res.status(201).json(sessionView(session));
  }));

  router.get('/runtime/sessions/:id', asyncWrap((req, res) => {
    const id = param(req, 'id');
    const session = getRuntimeSession(workspace(res), id);
    if (!session) { res.status(404).json({ error: 'Runtime session not found' }); return; }
    if (!canControlSession(res, session)) { res.status(403).json({ error: 'You cannot inspect a session created by another user', code: 'RUNTIME_SESSION_FORBIDDEN' }); return; }
    res.json({ session: sessionView(session), events: listRuntimeEvents(workspace(res), id), artifacts: runtimeArtifactsForWorkspace(workspace(res), undefined, actor(res)).filter((artifact) => artifact.sessionId === id) });
  }));

  router.post('/runtime/sessions/:id/stop', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const id = param(req, 'id');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : 'api request';
    const current = getRuntimeSession(workspace(res), id);
    if (!current) { res.status(404).json({ error: 'Runtime session not found' }); return; }
    if (!canControlSession(res, current)) { res.status(403).json({ error: 'You cannot stop a session created by another user' }); return; }
    const browser = getBrowserSession(workspace(res), id);
    const session = browser
      ? await closeBrowserSession({ workspaceId: workspace(res), sessionId: id, actor: actor(res), reason })
      : await stopComputerSession({ workspaceId: workspace(res), sessionId: id, actor: actor(res), reason });
    res.json(sessionView(session));
  }));

  router.post('/runtime/sessions/:id/exec', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const id = param(req, 'id');
    const body = z.object({ command: z.string().min(1).max(4000), cwd: z.string().max(500).optional(), timeoutMs: z.number().int().min(1000).max(120000).optional() }).strict().parse(req.body ?? {});
    const session = getRuntimeSession(workspace(res), id);
    if (!session || session.kind !== 'computer') { res.status(404).json({ error: 'Cloud session not found' }); return; }
    if (!canControlSession(res, session)) { res.status(403).json({ error: 'You cannot execute in a session created by another user' }); return; }
    res.json(await execComputer({ workspaceId: workspace(res), actor: actor(res), sessionId: id, ...body }));
  }));

  router.post('/runtime/sessions/:id/browser', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const id = param(req, 'id');
    const body = z.object({
      action: z.enum(['open', 'inspect', 'screenshot', 'click', 'type', 'select', 'scroll', 'wait']),
      url: z.string().url().max(2000).optional(), selector: z.string().max(500).optional(), text: z.string().max(10_000).optional(),
      value: z.string().max(500).optional(), delta: z.number().int().min(-10_000).max(10_000).optional(),
      timeoutMs: z.number().int().min(100).max(30000).optional(), fullPage: z.boolean().optional(), approvalId: z.string().trim().min(1).max(80).optional(),
    }).strict().parse(req.body ?? {});
    const session = getBrowserSession(workspace(res), id);
    if (!session) { res.status(404).json({ error: 'Browser session not found' }); return; }
    if (!canControlSession(res, session)) { res.status(403).json({ error: 'You cannot drive a browser session created by another user' }); return; }
    if (body.action === 'open' && !body.url) { res.status(400).json({ error: 'url is required for open' }); return; }
    if (body.action === 'click' && !body.selector && !body.text) { res.status(400).json({ error: 'selector or text is required for click' }); return; }
    if (body.action === 'type' && (!body.selector || body.text === undefined)) { res.status(400).json({ error: 'selector and text are required for type' }); return; }
    if (body.action === 'select' && (!body.selector || !body.value)) { res.status(400).json({ error: 'selector and value are required for select' }); return; }
    const browserInput = body.action === 'click'
      ? { sessionId: id, selector: body.selector, text: body.text }
      : body.action === 'type'
        ? { sessionId: id, selector: body.selector!, text: body.text ?? '', submit: false }
        : body.action === 'select'
          ? { sessionId: id, selector: body.selector!, value: body.value! }
          : {};
    const financialAction = body.action === 'click' || body.action === 'type' || body.action === 'select' ? body.action : null;
    const intent = financialAction ? financialIntent(financialAction, browserInput) : { required: false, reason: '' };
    let financialApproved = false;
    if (intent.required) {
      if (!body.approvalId) {
        res.status(403).json({ error: 'Financial browser actions require an explicit WORA approval', code: 'FINANCIAL_APPROVAL_REQUIRED', reason: intent.reason });
        return;
      }
      const toolId = `browser.${body.action}`;
      const scope = actionScope(undefined, undefined, toolId);
      const approval = getApproval(workspace(res), body.approvalId);
      const valid = Boolean(approval && approval.status === 'approved' && !approval.consumedAt && approval.actionClass === 'C' &&
        approval.toolId === toolId && approval.scope === scope && approval.payloadDigest === payloadDigest(browserInput) && !isApprovalExpired(approval.expiresAt));
      if (!valid) {
        res.status(403).json({ error: 'The financial approval is invalid, expired, consumed or bound to a different payload', code: 'FINANCIAL_APPROVAL_REQUIRED', reason: intent.reason });
        return;
      }
      try {
        consumeApproval(workspace(res), approval!.id, { payload: browserInput, scope, actionClass: 'C', actor: actor(res), missionId: null, taskId: null });
      } catch {
        res.status(403).json({ error: 'The financial approval could not be consumed', code: 'FINANCIAL_APPROVAL_REQUIRED', reason: intent.reason });
        return;
      }
      financialApproved = true;
    }
    let result: Record<string, unknown>;
    switch (body.action) {
      case 'open': result = await browserOpen(workspace(res), id, body.url!, actor(res)); break;
      case 'inspect': result = await browserInspect(workspace(res), id, actor(res)); break;
      case 'screenshot': result = await browserScreenshot(workspace(res), id, { fullPage: body.fullPage }, actor(res)); break;
      case 'click': result = await browserClick(workspace(res), id, { selector: body.selector, text: body.text }, actor(res), financialApproved); break;
      case 'type': result = await browserType(workspace(res), id, { selector: body.selector!, text: body.text ?? '', submit: false }, actor(res), financialApproved); break;
      case 'select': result = await browserSelect(workspace(res), id, { selector: body.selector!, value: body.value! }, actor(res), financialApproved); break;
      case 'scroll': result = await browserScroll(workspace(res), id, body.delta, actor(res)); break;
      case 'wait': result = await browserWait(workspace(res), id, body.timeoutMs, actor(res)); break;
    }
    res.json(result!);
  }));

  router.get('/runtime/artifacts', asyncWrap((req, res) => {
    const missionId = typeof req.query['missionId'] === 'string' ? req.query['missionId'] : undefined;
    const sessionId = typeof req.query['sessionId'] === 'string' ? req.query['sessionId'] : undefined;
    res.json(listRuntimeArtifacts(workspace(res), { missionId, sessionId, actor: actor(res) }).map((artifact) => ({ ...artifact, contentUrl: `/api/os/runtime/artifacts/${artifact.id}` })));
  }));

  router.get('/runtime/artifacts/:id', asyncWrap((req, res) => {
    const found = getRuntimeArtifact(workspace(res), param(req, 'id'), actor(res));
    if (!found) { res.status(404).json({ error: 'Runtime artifact not found' }); return; }
    res.setHeader('Content-Type', String(found.row['mime_type'] ?? 'application/octet-stream'));
    res.setHeader('Content-Disposition', `inline; filename="${String(found.row['name']).replace(/[\r\n"\\]/g, '').slice(0, 200)}"`);
    res.sendFile(found.absolutePath);
  }));

  /* ─── Audit & artifacts ─── */
  router.get('/audit', asyncWrap((req, res) => {
    const limit = Math.min(Math.max(Number(req.query['limit'] ?? 50) || 50, 1), 200);
    const rows = getOsDb().prepare('SELECT id, actor, action, subject, detail, created_at FROM os_audit WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspace(res), limit) as Array<Record<string, string>>;
    res.json(redactSecrets(rows.map((r) => ({ id: r['id'], actor: r['actor'], action: r['action'], subject: r['subject'], detail: parseJson(r['detail'] as string, {}), createdAt: r['created_at'] }))).value);
  }));

  router.get('/artifacts/:id', asyncWrap((req, res) => {
    const row = getOsDb().prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND id = ?').get(workspace(res), param(req, 'id')) as Record<string, string> | undefined;
    if (!row) { res.status(404).json({ error: 'Artifact not found' }); return; }
    res.json(redactSecrets({ id: row['id'], missionId: row['mission_id'], name: row['name'], kind: row['kind'], content: row['content'], createdAt: row['created_at'] }).value);
  }));

  router.get('/handoffs', asyncWrap((req, res) => {
    const missionId = typeof req.query['missionId'] === 'string' ? req.query['missionId'] : null;
    if (!missionId) { res.status(400).json({ error: 'missionId query parameter is required' }); return; }
    const scoped = getOsDb().prepare('SELECT h.* FROM os_handoffs h JOIN os_missions m ON m.id = h.mission_id WHERE m.workspace_id = ? AND h.mission_id = ? ORDER BY h.created_at ASC').all(workspace(res), missionId) as Array<Record<string, string>>;
    res.json(scoped.map((h) => ({ id: h['id'], taskId: h['task_id'], from: h['from_specialization'], to: h['to_specialization'], contract: parseJson(h['contract'] as string, {}), createdAt: h['created_at'] })));
  }));

  /* ─── Project OS board (durable, workspace-scoped) ─── */
  router.get('/board', asyncWrap((_req, res) => {
    res.json(getBoard(workspace(res)) ?? { state: null, updatedAt: null });
  }));

  router.put('/board', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ state: z.record(z.string(), z.unknown()) }).strict().parse(req.body ?? {});
    try {
      res.json(putBoard(workspace(res), body.state, actor(res)));
    } catch (err) {
      res.status(413).json({ error: err instanceof Error ? err.message : 'Board rejected' });
    }
  }));

  router.delete('/board', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    clearBoard(workspace(res), actor(res));
    res.status(204).end();
  }));

  /* ─── Digital twins ─── */
  const driverSchema = z.object({
    name: z.string().trim().min(1).max(120),
    optimistic: z.number().finite(),
    likely: z.number().finite(),
    pessimistic: z.number().finite(),
  }).strict();
  const kpiSchema = z.object({
    id: z.string().trim().min(1).max(60),
    label: z.string().trim().min(1).max(120),
    unit: z.string().trim().max(30).optional().default(''),
    target: z.number().finite().optional(),
  }).strict();

  router.get('/twins', asyncWrap((_req, res) => {
    res.json(listTwins(workspace(res)));
  }));

  router.post('/twins', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      name: z.string().trim().min(1).max(120),
      entityType: z.string().trim().min(1).max(60).optional().default('custom'),
      drivers: z.array(driverSchema).min(1).max(50),
      kpis: z.array(kpiSchema).max(30).optional(),
      notes: z.string().trim().max(2000).optional(),
    }).strict().parse(req.body ?? {});
    try {
      res.status(201).json(createTwin({ ...body, kpis: body.kpis as TwinKpi[] | undefined, drivers: body.drivers as TwinDriver[], workspaceId: workspace(res), actor: actor(res) }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء التوأم الرقمي' });
    }
  }));

  router.get('/twins/:id', asyncWrap((req, res) => {
    const twin = getTwin(workspace(res), param(req, 'id'));
    if (!twin) { res.status(404).json({ error: 'Twin not found' }); return; }
    res.json(twin);
  }));

  router.delete('/twins/:id', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.status(deleteTwin(workspace(res), param(req, 'id'), actor(res)) ? 204 : 404).end();
  }));

  router.post('/twins/:id/observations', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 60, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ payload: z.record(z.string(), z.unknown()) }).strict().parse(req.body ?? {});
    const entry = recordObservation(workspace(res), param(req, 'id'), body.payload, actor(res));
    if (!entry) { res.status(404).json({ error: 'Twin not found' }); return; }
    res.status(201).json(entry);
  }));

  router.post('/twins/:id/scenario', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      name: z.string().trim().min(1).max(120),
      adjustments: z.array(z.object({
        driver: z.string().trim().min(1).max(120),
        op: z.enum(['mul', 'add']),
        value: z.number().finite(),
      })).min(1).max(50),
      trials: z.number().int().min(100).max(50_000).optional(),
      seed: z.number().int().optional(),
    }).strict().parse(req.body ?? {});
    try {
      res.json(await runScenario(workspace(res), param(req, 'id'), { ...body, actor: actor(res) }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تشغيل السيناريو';
      res.status(message === 'Twin not found' ? 404 : 422).json({ error: message });
    }
  }));

  /* ─── Workspace roles (RBAC) ─── */
  router.get('/roles', asyncWrap((_req, res) => {
    res.json({ me: { userId: actor(res), role: roleOf(res) }, members: listWorkspaceRoles(workspace(res)) });
  }));

  router.post('/roles', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ userId: z.string().trim().min(1).max(120), role: z.enum(['owner', 'admin', 'member', 'viewer']) }).strict().parse(req.body ?? {});
    try {
      res.json(setWorkspaceRole(workspace(res), body.userId, body.role, actor(res)));
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'تعذر تحديث الدور' });
    }
  }));

  router.delete('/roles/:userId', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    try {
      res.status(removeWorkspaceRole(workspace(res), param(req, 'userId'), actor(res)) ? 204 : 404).end();
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'تعذر إزالة الدور' });
    }
  }));

  /* ─── WORA Personal: durable research programs ─── */
  const researchProgramCreateSchema = z.object({
    title: z.string().trim().min(1).max(4000),
    objective: z.string().trim().min(1).max(4000),
    successCriteria: z.array(z.string().trim().min(1).max(4000)).max(30).optional(),
  }).strict();

  router.get('/research-programs', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
      res.status(400).json({ error: 'limit must be an integer between 1 and 100' }); return;
    }
    res.json({ programs: listResearchPrograms(workspace(res), rawLimit) });
  }));

  router.post('/research-programs', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = researchProgramCreateSchema.parse(req.body ?? {});
    res.status(201).json(createResearchProgram({ ...body, workspaceId: workspace(res), actor: actor(res) }));
  }));

  router.get('/research-programs/:id', asyncWrap((req, res) => {
    const program = getResearchProgram(workspace(res), param(req, 'id'));
    if (!program) { res.status(404).json({ error: 'Research program not found' }); return; }
    res.json(program);
  }));

  router.patch('/research-programs/:id', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      expectedVersion: z.number().int().positive(),
      title: z.string().trim().min(1).max(4000).optional(),
      objective: z.string().trim().min(1).max(4000).optional(),
      successCriteria: z.array(z.string().trim().min(1).max(4000)).max(30).optional(),
      status: z.enum(['draft', 'active', 'paused', 'completed', 'cancelled']).optional(),
    }).strict().refine((value) => Object.keys(value).some((key) => key !== 'expectedVersion'), { message: 'At least one field to update is required' }).parse(req.body ?? {});
    try {
      const { expectedVersion, ...patch } = body;
      res.json(updateResearchProgram({ workspaceId: workspace(res), programId: param(req, 'id'), expectedVersion, patch, actor: actor(res) }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Research program update failed';
      res.status(message === 'Research program not found' ? 404 : message.includes('version conflict') ? 409 : 400).json({ error: message });
    }
  }));

  router.post('/research-programs/:id/workstreams', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      expectedVersion: z.number().int().positive(),
      workstream: z.object({
        title: z.string().trim().min(1).max(4000),
        objective: z.string().trim().min(1).max(4000),
        specialization: z.string().trim().min(1).max(120),
        dependsOn: z.array(z.string().min(1).max(120)).max(50).optional(),
        deliverables: z.array(z.string().trim().min(1).max(4000)).max(30).optional(),
        milestones: z.array(z.object({
          title: z.string().trim().min(1).max(1000),
          acceptanceCriteria: z.array(z.string().trim().min(1).max(4000)).min(1).max(20),
        }).strict()).max(20).optional(),
        acceptanceCriteria: z.array(z.string().trim().min(1).max(4000)).max(30).optional(),
        priority: z.number().min(0).max(1).optional(),
        expectedInformationGain: z.number().min(0).max(1).optional(),
        costTier: z.enum(['free-local', 'existing-cloud', 'paid-compute']).optional(),
        evidenceRequired: z.array(z.string().trim().min(1).max(4000)).max(30).optional(),
      }).strict(),
    }).strict().parse(req.body ?? {});
    try {
      res.status(201).json(addResearchWorkstream({ workspaceId: workspace(res), programId: param(req, 'id'), ...body, actor: actor(res) }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Research workstream creation failed';
      res.status(message === 'Research program not found' ? 404 : message.includes('version conflict') ? 409 : 400).json({ error: message });
    }
  }));

  router.patch('/research-programs/:id/workstreams/:workstreamId', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      expectedVersion: z.number().int().positive(),
      status: z.enum(['planned', 'active', 'blocked', 'completed']),
    }).strict().parse(req.body ?? {});
    try {
      res.json(updateResearchWorkstream({ workspaceId: workspace(res), programId: param(req, 'id'), workstreamId: param(req, 'workstreamId'), ...body, actor: actor(res) }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Research workstream update failed';
      res.status(message.includes('not found') ? 404 : message.includes('version conflict') ? 409 : 400).json({ error: message });
    }
  }));

  router.post('/research-programs/:id/workstreams/:workstreamId/missions', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 30, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      expectedVersion: z.number().int().positive(),
      missionId: z.string().trim().min(1).max(120),
    }).strict().parse(req.body ?? {});
    try {
      res.json(linkMissionToWorkstream({ workspaceId: workspace(res), programId: param(req, 'id'), workstreamId: param(req, 'workstreamId'), ...body, actor: actor(res) }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Mission link failed';
      res.status(message.includes('not found') ? 404 : message.includes('version conflict') ? 409 : 400).json({ error: message });
    }
  }));

  /* ─── WORA Personal: durable multi-source research dossiers ─── */
  const researchDossierSchema = z.object({
    objective: z.string().trim().min(3).max(4000),
    urls: z.array(z.string().url().max(2000)).min(1).max(5).optional(),
    autoDiscover: z.boolean().optional(),
    analyzeWithModel: z.boolean().optional(),
  }).strict();

  router.get('/research/dossiers', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
      res.status(400).json({ error: 'limit must be an integer between 1 and 100' }); return;
    }
    res.json({ dossiers: listResearchDossiers(workspace(res), rawLimit) });
  }));

  router.post('/research/dossiers', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 4, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = researchDossierSchema.parse(req.body ?? {});
    try {
      res.status(201).json(await createResearchDossier({
        ...body,
        autoDiscover: body.autoDiscover ?? !body.urls?.length,
        workspaceId: workspace(res), actor: actor(res),
      }));
    } catch (err) {
      res.status(422).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }));

  router.get('/research/search', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 20, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const objective = typeof req.query['objective'] === 'string' ? req.query['objective'].trim() : '';
    if (objective.length < 3 || objective.length > 4000) { res.status(400).json({ error: 'objective must be between 3 and 4000 characters' }); return; }
    const raw = typeof req.query['maxSources'] === 'string' ? Number(req.query['maxSources']) : 5;
    const maxSources = Number.isInteger(raw) ? Math.min(Math.max(raw, 1), 8) : 5;
    try {
      res.json(await discoverSources({ objective, maxSources }));
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }));

  router.get('/research/providers', (_req, res) => {
    res.json({ providers: searchProviderStatuses(), queryRefinement: refineQueries('example open research objective') });
  });

  router.get('/research/quality', asyncWrap((_req, res) => {
    res.json(buildResearchQualityReport(workspace(res)));
  }));

  router.get('/self-improvement', asyncWrap((_req, res) => {
    res.json(selfImprovementSnapshot(workspace(res)));
  }));

  router.post('/self-improvement/candidates', asyncWrap((req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    const body = z.object({
      key: z.string().trim().min(3).max(80),
      question: z.string().trim().min(10).max(1_000),
      hypothesis: z.string().trim().min(10).max(1_000),
      evaluator: z.enum(['query-expansion', 'claim-selection', 'fetch-cache', 'open-ended-architecture', 'generalization-architecture', 'continual-architecture', 'cross-domain-architecture']),
      sources: z.array(z.object({ title: z.string().trim().min(1).max(300), url: z.string().url().startsWith('https://'), claim: z.string().trim().min(1).max(1_000) })).min(1).max(8),
      priority: z.number().int().min(0).max(200).optional(),
      focus: z.enum(['combined', 'macro-transfer', 'generalization', 'continual-adaptation', 'cross-domain', 'zero-shot', 'compositional']).optional(),
      availableAt: z.string().datetime().optional(),
    }).strict().parse(req.body ?? {});
    res.status(201).json(registerSelfImprovementCandidate(workspace(res), body, actor(res)));
  }));

  router.post('/self-improvement/tick', asyncWrap(async (req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    // the tick answers "what did you schedule", not "what did you discover": evaluation is a
    // durable job now, so this returns immediately however expensive the research behind it is
    res.json(await selfImprovementTick({ workspaceId: workspace(res), actor: actor(res) }));
  }));

  /**
   * Run queued research now, in the caller's request.
   *
   * The worker process advances the queue on its own; this route exists so an operator (or a
   * test) can drive one bounded batch without starting a second process, and so the queue is
   * observable from outside the worker.
   */
  router.post('/self-improvement/research/run', asyncWrap(async (req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    const body = (req.body ?? {}) as { maxJobs?: number; budgetMs?: number };
    const maxJobs = Number.isFinite(body.maxJobs) ? Math.min(Math.max(Number(body.maxJobs), 1), 5) : 1;
    const budgetMs = Number.isFinite(body.budgetMs) ? Math.min(Math.max(Number(body.budgetMs), 1_000), 15 * 60_000) : 120_000;
    const drained = await drainSelfImprovementJobs({ workspaceId: workspace(res), actor: actor(res), maxJobs, budgetMs });
    res.json({ ...drained, snapshot: selfImprovementSnapshot(workspace(res)) });
  }));

  router.get('/architecture-lab', asyncWrap((_req, res) => {
    res.json(architectureLabSnapshot(workspace(res)));
  }));

  router.post('/architecture-lab/run', asyncWrap((req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    res.status(201).json(runArchitectureEvaluation({ workspaceId: workspace(res), actor: actor(res) }));
  }));

  router.get('/open-ended-lab', asyncWrap((_req, res) => {
    res.json(openEndedSnapshot(workspace(res)));
  }));

  router.post('/open-ended-lab/run', asyncWrap((req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    const body = z.object({ focus: z.enum(['combined', 'macro-transfer']).optional() }).strict().parse(req.body ?? {});
    res.status(201).json(runOpenEndedEvaluation({ workspaceId: workspace(res), actor: actor(res), focus: body.focus }));
  }));

  router.get('/generalization-lab', asyncWrap((_req, res) => {
    res.json(generalizationSnapshot(workspace(res)));
  }));

  router.post('/generalization-lab/run', asyncWrap((req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    const body = z.object({ focus: z.enum(['generalization', 'continual-adaptation', 'cross-domain']).optional() }).strict().parse(req.body ?? {});
    res.status(201).json(runGeneralizationEvaluation({ workspaceId: workspace(res), actor: actor(res), focus: body.focus }));
  }));

  router.get('/continual-lab', asyncWrap((_req, res) => {
    res.json(continualSnapshot(workspace(res)));
  }));

  router.get('/cross-domain-lab', asyncWrap((_req, res) => {
    res.json(crossDomainSnapshot(workspace(res)));
  }));
  router.post('/cross-domain-lab/run', asyncWrap((req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    const body = z.object({ focus: z.enum(['cross-domain', 'zero-shot', 'compositional']).optional() }).strict().parse(req.body ?? {});
    res.status(201).json(runCrossDomainEvaluation({ workspaceId: workspace(res), actor: actor(res), focus: body.focus }));
  }));

  router.post('/continual-lab/run', asyncWrap((req, res) => {
    if (roleOf(res) !== 'owner' && roleOf(res) !== 'admin') { res.status(403).json({ error: 'Owner or admin role required' }); return; }
    z.object({}).strict().parse(req.body ?? {});
    res.status(201).json(runContinualEvaluation({ workspaceId: workspace(res), actor: actor(res) }));
  }));

  /* ─── WORA Personal: autonomous discovery and owner control ─── */
  const autonomyOwnerOnly = (res: Response) => {
    if (roleOf(res) === 'owner' || roleOf(res) === 'admin') return true;
    res.status(403).json({ error: 'Owner or admin role required' });
    return false;
  };

  router.get('/autonomy', asyncWrap((_req, res) => {
    res.json(autonomySnapshot(workspace(res)));
  }));

  router.post('/autonomy/enable', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      maxDaily: z.number().int().min(1).max(20).optional(),
      cooldownMs: z.number().int().min(60_000).max(24 * 60 * 60_000).optional(),
      maxActive: z.number().int().min(1).max(5).optional(),
    }).strict().parse(req.body ?? {});
    res.json(setAutonomyEnabled(workspace(res), true, actor(res), 'owner enabled autonomous discovery and research', body));
  }));

  router.post('/autonomy/pause', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    res.json(setAutonomyEnabled(workspace(res), false, actor(res), body.reason ?? 'paused by owner'));
  }));

  router.get('/autonomy/discoveries', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be an integer between 1 and 100' }); return; }
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
    if (status && !['proposed', 'mission_created', 'failed', 'abandoned'].includes(status)) { res.status(400).json({ error: 'invalid discovery status' }); return; }
    res.json({ discoveries: listDiscoveries(workspace(res), rawLimit, status as never) });
  }));

  router.post('/autonomy/discover', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ topics: z.array(z.string().trim().min(3).max(500)).min(1).max(5).optional() }).strict().parse(req.body ?? {});
    try {
      res.status(201).json(await runDiscoveryCycle({ workspaceId: workspace(res), actor: actor(res), topics: body.topics }));
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }));

  router.post('/autonomy/tick', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ force: z.boolean().optional() }).strict().parse(req.body ?? {});
    const result = await autonomyTick({ workspaceId: workspace(res), actor: actor(res), force: body.force });
    res.json(result);
  }));

  router.post('/autonomy/discoveries/:id/abandon', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(500).optional() }).strict().parse(req.body ?? {});
    try {
      const record = abandonDiscovery(workspace(res), param(req, 'id'), actor(res), body.reason);
      if (!record) { res.status(404).json({ error: 'Discovery not found' }); return; }
      res.json(record);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }));

  /* ─── WORA Personal: ASI discovery and engineering program ─── */
  router.get('/asi/program', asyncWrap((_req, res) => {
    const program = getAsiProgram(workspace(res));
    if (!program) { res.status(404).json({ error: 'ASI program not bootstrapped' }); return; }
    res.json(program);
  }));

  router.post('/asi/program/bootstrap', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 2, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ runExperiments: z.boolean().optional() }).strict().parse(req.body ?? {});
    try {
      const result = await bootstrapAndRunAsiProgram({ workspaceId: workspace(res), actor: actor(res), runExperiments: body.runExperiments });
      res.status(201).json(result);
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }));

  router.get('/asi/hypotheses', asyncWrap((_req, res) => {
    res.json({ version: '1.0.0', hypotheses: asiHypotheses() });
  }));

  router.get('/asi/portfolio', asyncWrap((_req, res) => {
    res.json({ experiments: asiExperimentPortfolio() });
  }));

  router.get('/asi/experiments', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    const kind = typeof req.query['kind'] === 'string' ? req.query['kind'] : undefined;
    if (kind && !ASI_EXPERIMENT_KINDS.includes(kind as AsiExperimentKind)) { res.status(400).json({ error: 'invalid ASI experiment kind' }); return; }
    res.json({ runs: listAsiExperimentRuns(workspace(res), rawLimit, kind as AsiExperimentKind | undefined) });
  }));

  router.get('/asi/experiments/:id', asyncWrap((req, res) => {
    const run = getAsiExperimentRun(workspace(res), param(req, 'id'));
    if (!run) { res.status(404).json({ error: 'ASI experiment run not found' }); return; }
    res.json(run);
  }));

  router.post('/asi/experiments/:kind/run', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 2, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const kind = param(req, 'kind') as AsiExperimentKind;
    if (!ASI_EXPERIMENT_KINDS.includes(kind)) { res.status(400).json({ error: 'invalid ASI experiment kind' }); return; }
    const run = await runAsiExperiment({ workspaceId: workspace(res), kind, actor: actor(res) });
    res.status(run.status === 'failed' ? 422 : 201).json(run);
  }));

  router.post('/asi/experiments/run-all', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 1, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.status(201).json({ runs: await runAllAsiExperiments({ workspaceId: workspace(res), actor: actor(res) }) });
  }));

  router.get('/asi/roadmap', asyncWrap((_req, res) => {
    res.json(asiRoadmap(workspace(res)));
  }));

  router.post('/asi/roadmap/refresh', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.status(201).json(refreshAsiRoadmap(workspace(res), actor(res)));
  }));

  router.get('/asi/cost-plan', asyncWrap((_req, res) => {
    res.json(asiCostPlan());
  }));

  router.get('/asi/report', asyncWrap((_req, res) => {
    const report = latestAsiReport(workspace(res));
    if (!report) { res.status(404).json({ error: 'No ASI report has been generated' }); return; }
    res.json(report);
  }));

  router.post('/asi/report', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ period: z.enum(['daily', 'weekly']).optional() }).strict().parse(req.body ?? {});
    res.status(201).json(generateAsiReport({ workspaceId: workspace(res), period: body.period, actor: actor(res) }));
  }));

  /* ─── WORA Personal: autonomous research discovery loop ─── */
  router.get('/research-loop/kernels', asyncWrap((_req, res) => {
    res.json({ schemaVersion: '1.0', kernels: researchKernelCatalog() });
  }));

  router.get('/research-loop', asyncWrap((_req, res) => {
    res.json(researchLoopSnapshot(workspace(res)));
  }));

  router.get('/research-loop/backlog', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 100;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) { res.status(400).json({ error: 'limit must be between 1 and 200' }); return; }
    res.json({ items: listResearchBacklog(workspace(res), rawLimit) });
  }));

  router.post('/research-loop/backlog', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ max: z.number().int().min(1).max(32).optional() }).strict().parse(req.body ?? {});
    const result = generateResearchBacklog({ workspaceId: workspace(res), actor: actor(res), max: body.max });
    res.status(201).json(result);
  }));

  router.post('/research-loop/backlog/:id/promote', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    try {
      res.status(201).json(promoteBacklogItem({ workspaceId: workspace(res), backlogId: param(req, 'id'), actor: actor(res) }));
    } catch (err) {
      res.status(err instanceof ResearchLeaseConflict ? 409 : 422).json({ error: err instanceof Error ? err.message : String(err), code: err instanceof ResearchLeaseConflict ? err.code : undefined });
    }
  }));

  router.get('/research-loop/manifests', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ manifests: listResearchManifests(workspace(res), rawLimit) });
  }));

  router.post('/research-loop/manifests/:id/run', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    try {
      const run = await runResearchManifest({ workspaceId: workspace(res), manifestId: param(req, 'id'), actor: actor(res) });
      res.status(run.status === 'failed' ? 422 : 201).json(run);
    } catch (err) {
      res.status(err instanceof ResearchLeaseConflict ? 409 : 422).json({ error: err instanceof Error ? err.message : String(err), code: err instanceof ResearchLeaseConflict ? err.code : undefined });
    }
  }));

  router.post('/research-loop/tick', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ force: z.boolean().optional() }).strict().parse(req.body ?? {});
    const result = await researchLoopTick({ workspaceId: workspace(res), actor: actor(res), force: body.force });
    res.status(result.acted ? 201 : 200).json(result);
  }));

  router.get('/research-loop/runs', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ runs: listResearchRuns(workspace(res), rawLimit) });
  }));

  router.get('/research-loop/cycles', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ cycles: listResearchCycles(workspace(res), rawLimit) });
  }));

  router.get('/research-loop/proposals', asyncWrap((_req, res) => {
    res.json({ proposals: listEngineeringProposals(workspace(res)) });
  }));

  router.get('/language', asyncWrap((_req, res) => {
    res.json(languageDiscoverySnapshot());
  }));

  router.get('/language/benchmark', asyncWrap((_req, res) => {
    res.json(languageDiscoverySnapshot().latestBenchmark);
  }));

  /* ─── WORA Personal: autonomous operations control plane ─── */
  router.get('/operations', asyncWrap((_req, res) => {
    res.json(operationsSnapshot(workspace(res)));
  }));

  router.get('/operations/continuous', asyncWrap((_req, res) => {
    res.json(operationsSnapshot(workspace(res)).continuous);
  }));
  router.get('/operations/scheduler', asyncWrap((_req, res) => {
    res.json(schedulerTickStatus(workspace(res)));
  }));
  router.get('/operations/resources', asyncWrap((_req, res) => {
    res.json(resourceObservability(workspace(res)));
  }));

  router.get('/operations/readiness', asyncWrap(async (_req, res) => {
    res.json(await operationalReadiness(workspace(res)));
  }));

  router.post('/operations/pause', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    res.json({ control: 'paused', state: pauseOperations(workspace(res), actor(res), body.reason) });
  }));

  router.post('/operations/resume', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    res.json({ control: 'running', state: resumeOperations(workspace(res), actor(res), body.reason) });
  }));

  router.post('/operations/stop', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().max(500).optional() }).strict().parse(req.body ?? {});
    res.json({ control: 'stopped', ...stopOperations(workspace(res), actor(res), body.reason) });
  }));

  router.post('/operations/tick', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ force: z.boolean().optional() }).strict().parse(req.body ?? {});
    res.json(await tickOperations(workspace(res), actor(res), body.force));
  }));

  /* ─── Model registry: read-only discovery, no paid completion ─── */
  router.get('/models/registry', asyncWrap((_req, res) => {
    res.json(modelRegistrySnapshot());
  }));

  router.get('/models/history', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) { res.status(400).json({ error: 'limit must be between 1 and 200' }); return; }
    res.json({ probes: modelProbeHistory(workspace(res), rawLimit) });
  }));

  router.post('/models/probe', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(await probeModelProviders({ workspaceId: workspace(res), actor: actor(res) }));
  }));

  router.post('/models/select', asyncWrap((req, res) => {
    const body = z.object({
      task: z.string().trim().min(3).max(4_000),
      required: z.array(z.enum(['general', 'reasoning', 'coding', 'research', 'math', 'vision', 'embedding', 'speech_to_text', 'text_to_speech'])).max(8).optional(),
    }).strict().parse(req.body ?? {});
    res.json(selectModelForTask({ task: body.task, required: body.required }));
  }));

  /* ─── Owner briefings and voice delivery ─── */
  router.get('/voice/status', asyncWrap((_req, res) => {
    res.json({ ...voiceStatus(), timezone: 'Africa/Cairo', scheduleHour: 22, next: nextBriefingAt() });
  }));

  router.get('/briefings', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ briefings: listBriefings(workspace(res), rawLimit), latest: latestBriefing(workspace(res)) });
  }));

  router.get('/briefings/latest', asyncWrap((_req, res) => {
    res.json({ briefing: latestBriefing(workspace(res)), voice: voiceStatus() });
  }));

  router.post('/briefings/run', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ deliver: z.boolean().optional() }).strict().parse(req.body ?? {});
    const briefing = generateBriefing({ workspaceId: workspace(res), actor: actor(res) });
    const delivery = body.deliver ? await placeBriefingCall({ workspaceId: workspace(res), briefing }) : null;
    res.status(201).json({ briefing: getBriefing(workspace(res), briefing.id), delivery });
  }));

  router.get('/voice/twiml/:id', asyncWrap((req, res) => {
    const briefing = getBriefing(workspace(res), param(req, 'id'));
    if (!briefing) { res.status(404).type('text/plain').send('Briefing not found'); return; }
    res.type('text/xml').send(briefingTwiml(briefing, process.env['WORA_PUBLIC_BASE_URL'] ?? 'https://invalid.local'));
  }));

  router.post('/voice/respond', asyncWrap((req, res) => {
    const body = z.object({ SpeechResult: z.string().max(5_000).optional(), token: z.string().min(10).max(2_000).optional() }).passthrough().parse(req.body ?? {});
    const token = body.token ?? (typeof req.query['token'] === 'string' ? req.query['token'] : '');
    const verified = verifyVoiceToken(token);
    const result = verified.ok && verified.briefingId
      ? recordVoiceResponse({ workspaceId: workspace(res), briefingId: verified.briefingId, speech: body.SpeechResult ?? '', token })
      : { ok: false, reason: verified.reason };
    const accepted = result.ok;
    res.type('text/xml').send(`<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Zeina" language="ar-EG">${accepted ? 'تم تسجيل تعليماتك.' : 'تعذر تسجيل الرد.'}</Say></Response>`);
  }));

  router.post('/voice/status', asyncWrap(async (req, res) => {
    const body = z.object({ CallSid: z.string().max(200).optional(), CallStatus: z.string().max(40).optional(), token: z.string().min(10).max(2_000).optional() }).passthrough().parse(req.body ?? {});
    const token = body.token ?? (typeof req.query['token'] === 'string' ? req.query['token'] : '');
    const verified = verifyVoiceToken(token);
    if (!verified.ok) { res.status(401).json({ error: verified.reason }); return; }
    if (body.CallSid) recordVoiceCallStatus({ workspaceId: workspace(res), providerCallId: body.CallSid, callStatus: body.CallStatus ?? 'unknown' });
    res.status(204).end();
  }));

  /* ─── Dynamic capability discovery and owner decisions ─── */
  router.get('/capabilities/candidates', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) { res.status(400).json({ error: 'limit must be between 1 and 200' }); return; }
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
    if (status && !['discovered', 'evaluated', 'monitor', 'adopted', 'rejected'].includes(status)) { res.status(400).json({ error: 'invalid candidate status' }); return; }
    res.json({ candidates: listCapabilityCandidates(workspace(res), rawLimit, status as never) });
  }));

  router.post('/capabilities/discover', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ topics: z.array(z.string().trim().min(3).max(500)).min(1).max(3).optional() }).strict().parse(req.body ?? {});
    res.status(201).json(await discoverCapabilityCandidates({ workspaceId: workspace(res), actor: actor(res), topics: body.topics }));
  }));

  router.post('/capabilities/candidates/:id/evaluate', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const candidate = await evaluateCapabilityCandidate({ workspaceId: workspace(res), id: param(req, 'id'), actor: actor(res) });
    if (!candidate) { res.status(404).json({ error: 'Candidate not found' }); return; }
    res.json(candidate);
  }));

  router.post('/capabilities/candidates/:id/decision', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ decision: z.enum(['adopt', 'reject', 'monitor']), reason: z.string().trim().min(3).max(1_000) }).strict().parse(req.body ?? {});
    try {
      const candidate = decideCapability({ workspaceId: workspace(res), id: param(req, 'id'), actor: actor(res), decision: body.decision, reason: body.reason });
      if (!candidate) { res.status(404).json({ error: 'Candidate not found' }); return; }
      res.json(candidate);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }));

  /* ─── WORA Personal: controlled engineering / self-improvement ─── */
  router.post('/engineering/inspect', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ repoPath: z.string().trim().min(1).max(500) }).strict().parse(req.body ?? {});
    try { res.json(await inspectEngineeringRepository({ workspaceId: workspace(res), repoPath: body.repoPath })); }
    catch (error) { res.status(422).json({ error: error instanceof Error ? error.message : String(error) }); }
  }));

  router.post('/engineering/plan', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 4, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      objective: z.string().trim().min(3).max(2_000),
      repoPath: z.string().trim().min(1).max(500),
      researchEvidence: z.array(z.string().max(1_000)).max(10).optional(),
    }).strict().parse(req.body ?? {});
    try { res.json(await planEngineering({ ...body, workspaceId: workspace(res) })); }
    catch (error) { res.status(422).json({ error: error instanceof Error ? error.message : String(error) }); }
  }));

  const engineeringSchema = z.object({
    objective: z.string().trim().min(3).max(2000),
    hypothesis: z.string().trim().min(3).max(2000),
    repoPath: z.string().trim().min(1).max(500),
    patch: z.string().min(1).max(256_000),
    testPath: z.string().trim().min(1).max(500),
    regressionPath: z.string().trim().min(1).max(500).optional(),
    runBaselineBenchmark: z.boolean().optional(),
    benchmark: z.object({
      script: z.string().trim().min(1).max(500),
      metric: z.string().trim().min(1).max(100),
      direction: z.enum(['increase', 'decrease']).optional(),
      minDelta: z.number().finite().min(-1_000_000).max(1_000_000).optional(),
      args: z.array(z.string().max(500)).max(20).optional(),
    }).strict().optional(),
    openPr: z.object({
      repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/u),
      baseBranch: z.string().trim().min(1).max(120),
      title: z.string().trim().min(3).max(200),
      body: z.string().max(20_000),
    }).strict().optional(),
  }).strict();

  router.get('/models/benchmarks', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ benchmarks: listModelBenchmarks(workspace(res), rawLimit) });
  }));

  router.post('/models/benchmark', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      provider: z.enum(['ollama', 'local-openai']),
      model: z.string().trim().min(1).max(200),
    }).strict().parse(req.body ?? {});
    res.status(201).json(await runModelBenchmark({ workspaceId: workspace(res), actor: actor(res), ...body }));
  }));

  router.post('/models/inference-test', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      provider: z.enum(['ollama', 'local-openai']),
      model: z.string().trim().min(1).max(200),
      prompt: z.string().trim().min(1).max(4000),
    }).strict().parse(req.body ?? {});
    res.json(await testLocalModelInference({ ...body }));
  }));

  router.get('/improvement/cycles', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ cycles: listEngineeringCycles(workspace(res), rawLimit) });
  }));

  router.post('/self/inspect', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 3, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ repoPath: z.string().trim().min(1).max(500) }).strict().parse(req.body ?? {});
    try { res.status(201).json(await inspectSelf({ workspaceId: workspace(res), repoPath: body.repoPath, actor: actor(res) })); }
    catch (error) { res.status(422).json({ error: error instanceof Error ? error.message : String(error) }); }
  }));

  /* ─── WORA Personal: evidence-based mission and system evaluation ─── */
  router.get('/evaluations/missions', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    const missionId = typeof req.query['missionId'] === 'string' ? req.query['missionId'] : undefined;
    res.json({ evaluations: listMissionEvaluations(workspace(res), missionId, rawLimit) });
  }));

  router.post('/evaluations/missions/:id', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    try { res.status(201).json(evaluateMission({ workspaceId: workspace(res), missionId: param(req, 'id'), actor: actor(res) })); }
    catch (error) { res.status(error instanceof Error && /not found/iu.test(error.message) ? 404 : 422).json({ error: error instanceof Error ? error.message : String(error) }); }
  }));

  router.get('/evaluations/system', asyncWrap((_req, res) => {
    res.json({ latest: listSystemEvaluations(workspace(res), 1)[0] ?? null, history: listSystemEvaluations(workspace(res), 20) });
  }));

  router.post('/evaluations/system', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 4, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.status(201).json(evaluateSystem(workspace(res), actor(res)));
  }));

  /* ─── WORA Personal: research experiments, knowledge and Global roadmap ─── */
  router.get('/research/experiments', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 50;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    const dossierId = typeof req.query['dossierId'] === 'string' ? req.query['dossierId'] : undefined;
    res.json({ experiments: listExperiments(workspace(res), rawLimit, dossierId) });
  }));

  router.get('/research/experiments/:id', asyncWrap((req, res) => {
    const experiment = getExperiment(workspace(res), param(req, 'id'));
    if (!experiment) { res.status(404).json({ error: 'Research experiment not found' }); return; }
    res.json(experiment);
  }));

  router.post('/research/dossiers/:id/experiment', asyncWrap(async (req, res) => {
    if (!rateLimit(workspace(res), 4, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ force: z.boolean().optional() }).strict().parse(req.body ?? {});
    try {
      const experiment = await runDossierExperiment({ workspaceId: workspace(res), dossierId: param(req, 'id'), actor: actor(res), force: body.force });
      res.status(201).json(experiment);
    } catch (error) {
      res.status(422).json({ error: error instanceof Error ? error.message : String(error) });
    }
  }));

  router.get('/knowledge', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 100;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 500) { res.status(400).json({ error: 'limit must be between 1 and 500' }); return; }
    const kind = typeof req.query['kind'] === 'string' ? req.query['kind'] : undefined;
    const query = typeof req.query['q'] === 'string' ? req.query['q'] : undefined;
    res.json({ knowledge: listKnowledge(workspace(res), { kind: kind as never, query, limit: rawLimit }), snapshot: knowledgeSnapshot(workspace(res)) });
  }));

  router.post('/knowledge', asyncWrap((req, res) => {
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({
      kind: z.enum(['observation', 'document', 'verified_fact', 'hypothesis', 'experiment_result', 'engineering_decision', 'failed_approach', 'proven_improvement']),
      title: z.string().trim().min(1).max(500), content: z.string().trim().min(1).max(20_000),
      provenance: z.string().max(1_000).optional(), sourceUrl: z.string().url().max(2_000).optional(),
      sourceDigest: z.string().max(128).optional(), confidence: z.number().min(0).max(1).optional(),
      relatedType: z.string().max(100).optional(), relatedId: z.string().max(100).optional(),
      evidence: z.record(z.string(), z.unknown()).optional(),
    }).strict().parse(req.body ?? {});
    res.status(201).json(recordKnowledge({ ...body, workspaceId: workspace(res), actor: actor(res) }));
  }));

  router.get('/objectives/autonomous', asyncWrap((_req, res) => {
    res.json(objectiveSnapshot(workspace(res)));
  }));

  router.post('/objectives/generate', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 4, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.status(201).json({ objectives: generateObjectives(workspace(res), actor(res)), snapshot: objectiveSnapshot(workspace(res)) });
  }));

  router.post('/objectives/select', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 10, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    res.json(selectNextObjective(workspace(res), actor(res)));
  }));

  router.get('/objectives/decisions', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ decisions: listObjectiveDecisions(workspace(res), rawLimit) });
  }));

  router.get('/global/roadmap', asyncWrap((_req, res) => {
    res.json(globalRoadmap(workspace(res)));
  }));

  router.post('/global/roadmap/refresh', asyncWrap((_req, res) => {
    res.json(refreshGlobalRoadmap(workspace(res), actor(res)));
  }));

  router.post('/global/research', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 2, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ topics: z.array(z.string().trim().min(3).max(500)).min(1).max(5).optional() }).strict().parse(req.body ?? {});
    const cycle = await runDiscoveryCycle({ workspaceId: workspace(res), actor: actor(res), topics: body.topics ?? [...GLOBAL_RESEARCH_TOPICS] });
    res.status(201).json({ cycle, roadmap: refreshGlobalRoadmap(workspace(res), actor(res)) });
  }));

  router.post('/improvement/cycles', asyncWrap(async (req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 2, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = engineeringSchema.parse(req.body ?? {});
    const cycle = await runEngineeringCycle({ ...body, workspaceId: workspace(res), actor: actor(res) });
    res.status(cycle.status === 'failed' ? 422 : 201).json(cycle);
  }));

  router.get('/staging/promotions', asyncWrap((req, res) => {
    const rawLimit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 20;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) { res.status(400).json({ error: 'limit must be between 1 and 100' }); return; }
    res.json({ promotions: listStagingPromotions(workspace(res), rawLimit) });
  }));

  router.post('/staging/promotions', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ cycleId: z.string().trim().min(1).max(120) }).strict().parse(req.body ?? {});
    const promotion = promoteToStaging({ workspaceId: workspace(res), cycleId: body.cycleId, actor: actor(res) });
    res.status(promotion.status === 'promoted_staging' ? 201 : 409).json(promotion);
  }));

  router.post('/staging/promotions/:id/rollback', asyncWrap((req, res) => {
    if (!autonomyOwnerOnly(res)) return;
    if (!rateLimit(workspace(res), 5, req.path)) { res.status(429).json({ error: 'Rate limit exceeded' }); return; }
    const body = z.object({ reason: z.string().trim().min(3).max(1_000) }).strict().parse(req.body ?? {});
    res.json(rollbackStaging(workspace(res), param(req, 'id'), actor(res), body.reason));
  }));

  router.get('/research/dossiers/:id', asyncWrap((req, res) => {
    const dossier = getResearchDossier(workspace(res), param(req, 'id'));
    if (!dossier) { res.status(404).json({ error: 'Research dossier not found' }); return; }
    res.json(dossier);
  }));

  /* ─── Extensions: skills, plugins, marketplaces, MCP, capabilities ─── */
  router.use('/extensions', createExtensionsRouter());

  /* ─── Error handling: zod → 400 JSON, never a stack trace ─── */
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Validation failed',
        issues: err.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code, message: issue.message })),
      });
      return;
    }
    if (err instanceof SyntaxError) { res.status(400).json({ error: 'Malformed JSON body' }); return; }
    if (err instanceof RuntimeAccessError) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
    logger.error({ err }, 'os router error');
    res.status(500).json({ error: 'Internal OS router error' });
  });

  return router;
}
