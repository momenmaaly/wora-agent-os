/** Central budget for untrusted model analysis. Kept pure so it can be tested without a provider. */
export const ANALYSIS_BUDGET_DEFAULT = 3_000;
export const ANALYSIS_BUDGET_MIN = 800;
export const ANALYSIS_BUDGET_MAX = 4_000;

export function analysisBudget(env: NodeJS.ProcessEnv = process.env, sourceCount = 0): { maxTokens: number; maxFindings: number; maxGaps: number; maxNextExperiments: number } {
  const configured = Number(env['WORA_RESEARCH_ANALYSIS_MAX_TOKENS'] ?? ANALYSIS_BUDGET_DEFAULT);
  const base = Math.min(Math.max(Number.isFinite(configured) ? configured : ANALYSIS_BUDGET_DEFAULT, ANALYSIS_BUDGET_MIN), ANALYSIS_BUDGET_MAX);
  const adaptive = Math.min(1_000, Math.max(0, sourceCount) * 250);
  const maxTokens = Math.min(base + adaptive, ANALYSIS_BUDGET_MAX);
  return { maxTokens, maxFindings: 5, maxGaps: 3, maxNextExperiments: 3 };
}
