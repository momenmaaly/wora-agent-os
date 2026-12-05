/**
 * Recomputes the Phase 3 denominators and adaptation aggregation from the
 * preserved continual-adaptation artifact. It never rewrites that artifact.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE = process.env['WORA_PHASE3_EVIDENCE']
  ?? path.resolve(process.cwd(), '..', 'docs', 'evidence', 'continual-adaptation-proof-2026-12-01.json');
const OUT = process.env['WORA_PHASE3_RECONCILIATION_OUT']
  ?? path.resolve(process.cwd(), '..', 'docs', 'evidence', 'phase3-continual-reconciliation-2026-12-01.json');
const raw = readFileSync(SOURCE, 'utf8');
const artifact = JSON.parse(raw) as {
  commit: string;
  firstCycle: {
    metrics: { candidate: { postShiftSolved: number; postShiftTotal: number; adaptationGain: number } };
    evidence: { perSeed: Array<{ seed: number; stages: Array<{ stage: number; kind: string; preSolved: number; postSolved: number; total: number; adaptationGain: number }> }>; baselines: Record<string, { postShiftSolved: number; postShiftTotal: number; adaptationGain: number }> };
  };
};
const stages = artifact.firstCycle.evidence.perSeed.flatMap((seed) => seed.stages.map((stage) => ({ ...stage, seed: seed.seed })));
const sum = (pick: (stage: typeof stages[number]) => number) => stages.reduce((total, stage) => total + pick(stage), 0);
const byStage = [0, 1, 2, 3, 4].map((index) => {
  const rows = stages.filter((stage) => stage.stage === index);
  return {
    stage: index, kind: rows[0]?.kind ?? 'missing', seeds: rows.length,
    preSolved: rows.reduce((total, row) => total + row.preSolved, 0),
    postSolved: rows.reduce((total, row) => total + row.postSolved, 0),
    total: rows.reduce((total, row) => total + row.total, 0),
    adaptationGain: rows.reduce((total, row) => total + row.adaptationGain, 0),
  };
});
const shifted = stages.filter((stage) => stage.stage > 0);
const stable = stages.filter((stage) => stage.stage === 0);
const candidate = artifact.firstCycle.metrics.candidate;
const baselines = artifact.firstCycle.evidence.baselines;
const checks = {
  artifactShiftedDenominator: candidate.postShiftTotal === shifted.reduce((total, stage) => total + stage.total, 0),
  artifactShiftedSolved: candidate.postShiftSolved === shifted.reduce((total, stage) => total + stage.postSolved, 0),
  artifactShiftedGain: candidate.adaptationGain === shifted.reduce((total, stage) => total + stage.adaptationGain, 0),
  baselineDenominator: Object.values(baselines).every((baseline) => baseline.postShiftTotal === candidate.postShiftTotal),
};
const report = {
  schemaVersion: '1.0',
  kind: 'phase3-evidence-reconciliation',
  generatedAt: new Date().toISOString(),
  source: { path: SOURCE, sha256: createHash('sha256').update(raw).digest('hex'), commit: artifact.commit },
  preserved: true,
  conclusion: 'The 175 and 150 figures use different denominator windows. The +2 and -1 adaptation figures use different aggregation windows. Both are correct for their stated metrics; the Phase 3 report did not label the windows clearly enough.',
  calculations: {
    allStages: {
      seeds: artifact.firstCycle.evidence.perSeed.length,
      stagesPerSeed: 5,
      stageRows: stages.length,
      totalHiddenTasks: sum((stage) => stage.total),
      postSolved: sum((stage) => stage.postSolved),
      adaptationGainSum: sum((stage) => stage.adaptationGain),
      includesStableStage: true,
    },
    shiftedStages: {
      stageKinds: ['sudden', 'gradual', 'reversal', 'new-family'],
      stageRows: shifted.length,
      totalHiddenTasks: shifted.reduce((total, stage) => total + stage.total, 0),
      postSolved: shifted.reduce((total, stage) => total + stage.postSolved, 0),
      adaptationGainSum: shifted.reduce((total, stage) => total + stage.adaptationGain, 0),
      includesStableStage: false,
    },
    stableStage: {
      stageRows: stable.length,
      totalHiddenTasks: stable.reduce((total, stage) => total + stage.total, 0),
      postSolved: stable.reduce((total, stage) => total + stage.postSolved, 0),
      adaptationGainSum: stable.reduce((total, stage) => total + stage.adaptationGain, 0),
    },
    perStage: byStage,
  },
  checks,
  allChecksPassed: Object.values(checks).every(Boolean),
  limitations: [
    'This is a reconciliation of the preserved artifact, not a new experiment.',
    'The original evidence file is unchanged; its SHA-256 is recorded above.',
    'The 175 total includes the stable stage; the architecture comparison intentionally excludes it.',
    'The +2 sum includes the stable stage gain; the aggregate -1 is the shifted-stage-only gain.',
  ],
};
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ out: OUT, allChecksPassed: report.allChecksPassed, calculations: report.calculations, checks }, null, 2));
if (!report.allChecksPassed) process.exitCode = 1;
