import { analysisBudget } from '../api-server/src/os/evidence-budget.ts';

const budget = analysisBudget({ WORA_RESEARCH_ANALYSIS_MAX_TOKENS: process.env['WORA_RESEARCH_ANALYSIS_MAX_TOKENS'] ?? '3000' }, 4);
console.log(JSON.stringify({ metric: budget.maxTokens, unit: 'tokens', maxFindings: budget.maxFindings, sources: 4 }));
