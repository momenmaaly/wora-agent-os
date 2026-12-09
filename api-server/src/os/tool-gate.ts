/**
 * One decision point for whether a tool may run.
 *
 * The approval gate used to be computed inline in the orchestrator, so the only
 * thing that could be checked was a branch. This module makes the decision a
 * function of the tool definition alone, which means a test can enumerate every
 * tool the registry actually exposes and ask the same function about each one.
 *
 * Fail closed twice: a tool the registry does not know cannot be classified and
 * is refused, and a tool whose risk class is missing or not one of low, medium
 * or high is refused. Neither case may fall through to execution.
 */
import { classifyAction } from './actions.js';
import { requiresHumanApproval } from './governance.js';
import { effectiveToolRisk, type ToolDefinition, type ToolRisk } from './tools.js';

export const KNOWN_TOOL_RISKS: readonly ToolRisk[] = ['low', 'medium', 'high'];

export function isKnownToolRisk(risk: unknown): risk is ToolRisk {
  return typeof risk === 'string' && (KNOWN_TOOL_RISKS as readonly string[]).includes(risk);
}

export type ToolGateDecision =
  | { decision: 'refuse'; risk: null; reason: string }
  | { decision: 'approval'; risk: ToolRisk; reason: string }
  | { decision: 'execute'; risk: ToolRisk; reason: string };

export interface ToolGateInput {
  tool: ToolDefinition | null;
  toolId: string | null;
  payload: Record<string, unknown>;
  workspaceId: string;
  action: string;
  scope: string;
  amountUsd: number | null;
}

export function decideToolGate(input: ToolGateInput): ToolGateDecision {
  if (!input.tool) {
    return { decision: 'refuse', risk: null, reason: `tool ${input.toolId ?? '(none)'} is not in the registry, so its risk cannot be classified` };
  }
  const refinement = effectiveToolRisk(input.tool, input.payload);
  const risk: unknown = refinement?.risk ?? input.tool.risk;
  if (!isKnownToolRisk(risk)) {
    return { decision: 'refuse', risk: null, reason: `tool ${input.tool.id} has no usable risk class (${String(risk)})` };
  }
  const spendsMoney = refinement?.spendsMoney === true;
  const amountUsd = input.amountUsd ?? refinement?.amountUsd ?? null;
  const classification = classifyAction({
    action: input.action, risk, reversible: risk !== 'high', scope: input.scope,
    ...(amountUsd !== null ? { amountUsd } : {}), spendsMoney,
  });
  const needsApproval = classification.requiresApproval === true
    || requiresHumanApproval(input.workspaceId, risk, {
      action: input.action, reversible: risk !== 'high', scope: input.scope,
      ...(amountUsd !== null ? { amountUsd } : {}), spendsMoney,
    });
  const reason = classification.reasons.join('; ') || `risk ${risk} on its own does not require approval`;
  return needsApproval
    ? { decision: 'approval', risk, reason }
    : { decision: 'execute', risk, reason };
}
