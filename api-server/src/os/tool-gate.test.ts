/**
 * WORA OS — the structural check behind the approval gate.
 *
 * A test that only proves one branch of the gate proves nothing about the tools
 * that ship. This one enumerates every tool the registry actually exposes, asks
 * the same function the orchestrator asks, and prints the list so a reader can
 * see what was covered rather than trusting a count. It fails if the enumeration
 * comes back empty or thin, because a test that passes by finding nothing to
 * check is the failure mode this is meant to prevent.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { listTools, getTool } = await import('./tools.js');
const { decideToolGate, isKnownToolRisk } = await import('./tool-gate.js');

const WS = 'wora-tool-gate';

function gate(toolId: string | null) {
  const tool = toolId ? getTool(toolId) : null;
  return decideToolGate({ tool, toolId, payload: {}, workspaceId: WS, action: `run ${toolId ?? 'nothing'}`, scope: `tool:${toolId ?? 'none'}`, amountUsd: null });
}

test('every registered tool is classified, and the high-risk ones need an approval', () => {
  const ids = listTools().map((tool) => tool.id).sort();
  assert.ok(ids.length >= 20, `the registry returned only ${ids.length} tools, so this check would prove almost nothing`);

  const rows = ids.map((id) => {
    const tool = getTool(id)!;
    const decision = gate(id);
    return { id, risk: String(tool.risk), decision: decision.decision, reason: decision.reason };
  });

  for (const row of rows) console.log(`tool-gate: ${row.id.padEnd(34)} risk=${row.risk.padEnd(7)} decision=${row.decision}`);
  const classes = new Set(rows.map((row) => row.risk));
  console.log(`tool-gate: ${rows.length} tools, risk classes seen: ${[...classes].sort().join(', ')}`);

  assert.ok(classes.has('high'), 'the registry has no high-risk tool, so the gate check proves nothing');
  assert.ok(classes.has('low'), 'the registry has no low-risk tool, so the gate check proves nothing');
  assert.ok(ids.includes('code.push'), 'code.push is missing from the registry, so the blocked-action proof has no subject');

  for (const row of rows) {
    assert.notEqual(row.decision, 'refuse', `${row.id} has risk ${row.risk} and the gate refused it: ${row.reason}`);
    if (row.risk === 'high') assert.equal(row.decision, 'approval', `${row.id} is high risk and the gate did not require an approval: ${row.reason}`);
  }
});

test('a tool the registry does not know is refused, not executed', () => {
  const decision = gate('not.a.real.tool');
  assert.equal(decision.decision, 'refuse');
  assert.match(decision.reason, /not in the registry/u);
});

test('a tool with no risk class is refused, not executed', () => {
  const tool = getTool('text.extract_summary')!;
  const stripped = { ...tool } as Record<string, unknown>;
  delete stripped['risk'];
  const decision = decideToolGate({ tool: stripped as never, toolId: tool.id, payload: {}, workspaceId: WS, action: 'run it', scope: 'tool:x', amountUsd: null });
  assert.equal(decision.decision, 'refuse');
  assert.match(decision.reason, /no usable risk class/u);
});

test('a tool with a risk class outside the three known ones is refused, not executed', () => {
  const tool = getTool('text.extract_summary')!;
  const odd = { ...tool, risk: 'critical' } as never;
  const decision = decideToolGate({ tool: odd, toolId: tool.id, payload: {}, workspaceId: WS, action: 'run it', scope: 'tool:x', amountUsd: null });
  assert.equal(decision.decision, 'refuse');
  assert.match(decision.reason, /no usable risk class/u);
});

test('the risk vocabulary itself is closed', () => {
  assert.equal(isKnownToolRisk('low'), true);
  assert.equal(isKnownToolRisk('high'), true);
  assert.equal(isKnownToolRisk('critical'), false);
  assert.equal(isKnownToolRisk(undefined), false);
  assert.equal(isKnownToolRisk(''), false);
});
