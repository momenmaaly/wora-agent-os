/**
 * WORA research experiment registry.
 *
 * A kernel is an inert declaration plus a bounded execution function. The
 * registry is the only place that decides whether a manifest kind is valid and
 * which implementation runs it. Registering a kernel does not execute it and
 * does not grant permissions or paid resources.
 */
import type { KernelOutput, ResearchManifest, ResearchMetric } from './research-loop.js';

export interface ResearchKernelContext {
  workspaceId: string;
  manifest: ResearchManifest;
  actor: string;
}

export interface ResearchKernelDefinition {
  kind: string;
  label: string;
  description: string;
  version: string;
  costTier: 'free-local' | 'existing-cloud' | 'paid-compute';
  devCases: string[];
  holdoutCases: string[];
  metrics: string[];
  seed: number;
  baseline: string;
  treatment: string;
  ablation: string;
  holdout: string;
  hypothesis: string;
  validate: (manifest: ResearchManifest) => string[];
  run: (context: ResearchKernelContext) => Promise<KernelOutput>;
}

export interface ResearchKernelCatalogEntry {
  kind: string;
  label: string;
  description: string;
  version: string;
  costTier: ResearchKernelDefinition['costTier'];
  devCases: string[];
  holdoutCases: string[];
  metrics: string[];
  seed: number;
}

const KERNEL_KIND = /^[a-z][a-z0-9_]{2,60}$/u;
const registry = new Map<string, ResearchKernelDefinition>();

function assertDefinition(definition: ResearchKernelDefinition): void {
  if (!KERNEL_KIND.test(definition.kind)) throw new Error(`Invalid research kernel kind: ${definition.kind}`);
  if (!definition.label.trim() || !definition.description.trim()) throw new Error(`Research kernel ${definition.kind} needs a label and description`);
  if (!definition.version.trim()) throw new Error(`Research kernel ${definition.kind} needs a version`);
  if (definition.devCases.length === 0 || definition.holdoutCases.length === 0) throw new Error(`Research kernel ${definition.kind} needs development and holdout cases`);
  if (new Set([...definition.devCases, ...definition.holdoutCases]).size !== definition.devCases.length + definition.holdoutCases.length) {
    throw new Error(`Research kernel ${definition.kind} has overlapping development and holdout cases`);
  }
  if (definition.metrics.length < 2) throw new Error(`Research kernel ${definition.kind} needs at least two metrics`);
  if (!Number.isInteger(definition.seed) || definition.seed < 0) throw new Error(`Research kernel ${definition.kind} needs a non-negative integer seed`);
  if (typeof definition.validate !== 'function' || typeof definition.run !== 'function') throw new Error(`Research kernel ${definition.kind} needs validate and run functions`);
}

export function registerResearchKernel(definition: ResearchKernelDefinition): void {
  assertDefinition(definition);
  if (registry.has(definition.kind)) throw new Error(`Research kernel already registered: ${definition.kind}`);
  registry.set(definition.kind, Object.freeze({ ...definition }));
}

export function getResearchKernel(kind: string): ResearchKernelDefinition | null {
  return registry.get(kind) ?? null;
}

export function hasResearchKernel(kind: string): boolean {
  return registry.has(kind);
}

export function listResearchKernels(): ResearchKernelCatalogEntry[] {
  return [...registry.values()]
    .sort((a, b) => a.kind.localeCompare(b.kind))
    .map((definition) => ({
      kind: definition.kind,
      label: definition.label,
      description: definition.description,
      version: definition.version,
      costTier: definition.costTier,
      devCases: [...definition.devCases],
      holdoutCases: [...definition.holdoutCases],
      metrics: [...definition.metrics],
      seed: definition.seed,
    }));
}

export function resetResearchKernelsForTests(): void {
  registry.clear();
}

export function metric(name: string, baseline: number | null, treatment: number | null, passed: boolean): ResearchMetric {
  const delta = baseline === null || treatment === null ? null : Math.round((treatment - baseline) * 1000) / 1000;
  return { name, baseline, treatment, delta, passed };
}
