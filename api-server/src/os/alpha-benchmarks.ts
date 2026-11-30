/**
 * WORA Personal — versioned alpha benchmark set for research, planning, coding and debugging.
 * Every fixture is deterministic and uses real code paths; no provider or network is required.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { getOsDb, newId, nowIso } from './db.js';
import { buildPlan } from './orchestrator.js';
import { comparePlans } from './planning.js';
import { understandProblem } from './problem.js';
import { analyzeResearch } from './research-analysis.js';
import { classifyFailure } from './evaluation-engine.js';
import type { BenchmarkResult, BenchmarkRun } from './benchmarks.js';

export const ALPHA_BENCHMARK_SUITE_VERSION = 'alpha-1.0.0';

const result = (input: Omit<BenchmarkResult, 'id'>): BenchmarkResult => ({ id: newId('alpha'), ...input });

export async function runAlphaBenchmarkSuite(workspaceId: string): Promise<BenchmarkRun> {
  const started = performance.now();
  const results: BenchmarkResult[] = [];

  const researchStart = performance.now();
  const analysis = await analyzeResearch({
    workspaceId, useModel: false, objective: 'How reliable are autonomous agents?', questions: [],
    sources: [{ citation: 'S1', title: 'Reliability study', url: 'https://example.org/a', sourceType: 'scholarly', authors: ['Ada'], publishedAt: '2026-01-01', credibility: 'high', excerpt: 'Agents failed in 12 percent of trials.' }],
    claims: [{ citation: 'S1', statement: 'Agents failed in 12 percent of trials.', confidence: 0.7 }], contradictions: [], unansweredQuestions: [],
  });
  results.push(result({
    name: 'research citation boundary and deterministic fallback', toolId: 'research.analyzeResearch', problemClass: 'research',
    correctness: analysis.source === 'deterministic' && analysis.findings.length === 1 && analysis.findings[0]?.citations.join(',') === 'S1' && analysis.validationErrors.length === 0,
    quality: null, timeMs: Math.round((performance.now() - researchStart) * 1000) / 1000, toolCalls: 1,
    reference: 'deterministic fallback keeps only supplied citations', alternatives: ['model-backed analysis (requires provider; not used in this fixture)'],
    limitations: ['This checks citation safety and fallback labeling, not model reasoning quality.'],
    evidence: { source: analysis.source, findings: analysis.findings.length, citations: analysis.findings[0]?.citations },
  }));

  const planningStart = performance.now();
  const profile = understandProblem({ objective: 'Analyze the objective and extract requirements' });
  const planInput = buildPlan('Analyze the objective and extract requirements', undefined, workspaceId);
  const comparison = comparePlans(planInput, workspaceId, profile);
  const preferred = comparison.preferred;
  results.push(result({
    name: 'planning graph and alternative comparison', toolId: 'planning.comparePlans', problemClass: 'planning',
    correctness: preferred.tasks.length === planInput.length && preferred.criticalPath.length > 0 && preferred.metrics.taskCount === planInput.length,
    quality: preferred.metrics.totalCost, timeMs: Math.round((performance.now() - planningStart) * 1000) / 1000, toolCalls: 1,
    reference: 'deterministic plan graph and critical path', alternatives: comparison.plans.map((plan) => plan.strategy),
    limitations: ['Cost is a risk-weighted planning estimate, not wall-clock time or money.'],
    evidence: { strategy: preferred.strategy, tasks: preferred.metrics.taskCount, criticalPath: preferred.criticalPath },
  }));

  const codingStart = performance.now();
  const temp = mkdtempSync(path.join(os.tmpdir(), 'wora-alpha-patch-'));
  let codingOk = false;
  let codingEvidence: Record<string, unknown> = {};
  try {
    writeFileSync(path.join(temp, 'value.txt'), 'old\n');
    const patchFile = path.join(temp, 'change.patch');
    writeFileSync(patchFile, '--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-old\n+new\n');
    execFileSync('patch', ['-p1', '--batch', '--forward', '-i', patchFile], { cwd: temp, stdio: 'pipe' });
    codingOk = readFileSync(path.join(temp, 'value.txt'), 'utf8') === 'new\n';
    codingEvidence = { applied: codingOk, command: 'patch -p1 --batch --forward' };
  } catch (error) {
    codingEvidence = { applied: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  results.push(result({
    name: 'bounded patch application fixture', toolId: 'engineering.patch', problemClass: 'coding',
    correctness: codingOk, quality: null, timeMs: Math.round((performance.now() - codingStart) * 1000) / 1000, toolCalls: 1,
    reference: 'patch exits 0 and the changed file contains the expected value', alternatives: ['git apply --check (not used)'],
    limitations: ['This checks patch application only; it does not prove the change is semantically correct or tested.'],
    evidence: codingEvidence,
  }));

  const debugStart = performance.now();
  const infrastructure = classifyFailure('browser navigation timeout');
  const model = classifyFailure('provider returned invalid JSON');
  results.push(result({
    name: 'failure classification fixture', toolId: 'evaluation.classifyFailure', problemClass: 'debugging',
    correctness: infrastructure.classification === 'infrastructure' && model.classification === 'model',
    quality: null, timeMs: Math.round((performance.now() - debugStart) * 1000) / 1000, toolCalls: 2,
    reference: 'network symptom -> infrastructure; provider/schema symptom -> model', alternatives: ['unclassified retry (rejected)'],
    limitations: ['Classification is keyword-based and must be confirmed against persisted run evidence.'],
    evidence: { infrastructure, model },
  }));

  const totalMs = Math.round((performance.now() - started) * 1000) / 1000;
  const passed = results.filter((entry) => entry.correctness).length;
  const run: BenchmarkRun = {
    id: newId('bench'), workspaceId, suiteVersion: ALPHA_BENCHMARK_SUITE_VERSION, results,
    summary: { total: results.length, passed, failed: results.length - passed, totalMs, deterministicFixtures: results.length },
    createdAt: nowIso(),
  };
  getOsDb().prepare('INSERT INTO os_benchmark_runs (id, workspace_id, suite_version, results, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(run.id, workspaceId, run.suiteVersion, JSON.stringify(run.results), JSON.stringify(run.summary), run.createdAt);
  return run;
}
