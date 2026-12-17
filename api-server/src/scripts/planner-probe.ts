/**
 * Benchmark probe for the external-model layer.
 *
 * Two jobs, both read-only: no provider call, no key, no write outside the file
 * it is told to write.
 *
 *   prompts <packetsDir> <outFile> [workspaceId]
 *     Prints, for every packet, the exact system and user messages
 *     buildPlannerMessages would send, so a benchmark can give every model the
 *     same bytes WORA itself would send. Nothing here re-implements the prompt.
 *
 *   score <packetsDir> <responsesDir> <outFile> [workspaceId] --repo-root <dir>
 *     Scores each model's raw answer with the planner's own validators:
 *     validateModelPlan (Zod schema plus the real specialization and tool
 *     registry), repairPlanViolations (the repair guard that refused tonight's
 *     items), and toolCanChangeSource. The benchmark does not get its own copy of
 *     these rules, because a copy would drift from the thing being measured.
 *
 * A response file is {"task_id": "...", "text": "..."} as returned by the model.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildPlannerMessages, validateModelPlan } from '../os/planner.js';
import { isRepairObjective, repairPlanViolations, toolCanChangeSource } from '../os/repair-plan-guard.js';
import { extractPaths } from '../os/repair-context.js';
import { listTools } from '../os/tools.js';

interface Packet {
  task_id: string;
  family: string;
  repo_dir: string;
  objective: string;
  source: Record<string, unknown>;
}

/** Mirrors planner.ts's extractJson, which is not exported. Same rules, so a
 *  benchmark cannot pass a plan the planner would refuse to parse. */
function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const candidate = (fenced ?? text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object found in model output');
  return JSON.parse(candidate.slice(start, end + 1));
}

function readPackets(dir: string): Packet[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json') && name !== 'MANIFEST.json')
    .sort()
    .map((name) => JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Packet);
}

function catalogFacts(workspaceId: string) {
  const tools = listTools(workspaceId);
  return {
    tool_ids: tools.map((tool) => tool.id),
    writable_tool_ids: tools.filter((tool) => tool.permission === 'workspace:write').map((tool) => tool.id),
  };
}

function commands(argv: string[]) {
  const [mode, packetsDir, second, third] = argv;
  const workspaceId = third && !third.startsWith('--') ? third : 'wora-preview';
  const repoRootFlag = argv.indexOf('--repo-root');
  // `--repo-root` with no value is a usage error, not an empty root: scoring against
  // one would report every cited path as missing and call that a grounding failure.
  const repoRoot = repoRootFlag === -1 ? process.cwd() : (argv[repoRootFlag + 1] ?? '');
  return { mode, packetsDir, second, workspaceId, repoRoot };
}

function main() {
  const { mode, packetsDir, second, workspaceId, repoRoot } = commands(process.argv.slice(2));
  if (!mode || !packetsDir || !second) {
    console.error('usage: planner-probe prompts <packetsDir> <outFile> [workspaceId] | planner-probe score <packetsDir> <responsesDir> <outFile> [workspaceId] --repo-root <dir>');
    process.exit(2);
  }
  // The probe reads the tool catalogue through planner.js -> db.js, and db.js defaults to
  // <cwd>/data/wora-os.db when WORA_OS_DB is unset. That is the real store the blocks read, so a
  // benchmark run without the variable does not fail - it opens the ledger it is meant to be
  // measuring. Measured on 17 December: such a run left the file's bytes identical and changed no
  // row in any of its 95 tables, but it created data/wora-os.db-wal and data/wora-os.db-shm beside
  // it and moved its mtime, which is enough to say opening it is not read-only in fact.
  // A benchmark must not be one forgotten variable away from the live store, so this refuses
  // before anything is opened rather than after.
  const storeEnv = (process.env['WORA_OS_DB'] ?? '').trim();
  if (!storeEnv) {
    console.error(
      'WORA_OS_DB is not set. The probe reads the tool catalogue through db.ts, whose default is '
      + '<cwd>/data/wora-os.db - the store the blocks read. Set WORA_OS_DB=:memory: for a benchmark run '
      + '(the catalogue is identical: 60 tools, 4 writable) or point it at a copy. Refusing rather than opening the live store.',
    );
    process.exit(2);
  }
  const packets = readPackets(packetsDir);
  const facts = catalogFacts(workspaceId);

  if (mode === 'prompts') {
    // Both catalog shapes are emitted for every packet. The full catalog is what
    // the primary provider receives; the compact one is what the chain falls back
    // to when a provider's per-minute token budget cannot hold the full one, and a
    // benchmark that only measured the full shape would be measuring a request the
    // free tier cannot even accept.
    const prompts = packets.map((packet) => {
      const shape = (compact: boolean) => {
        const { system, user } = buildPlannerMessages(packet.objective, workspaceId, { compact });
        return {
          system,
          user,
          prompt_hash: createHash('sha256').update(`${system}\n${user}`).digest('hex').slice(0, 16),
          system_chars: system.length,
          user_chars: user.length,
        };
      };
      return {
        task_id: packet.task_id,
        family: packet.family,
        repair_objective: isRepairObjective(packet.objective),
        full: shape(false),
        compact: shape(true),
      };
    });
    writeFileSync(second, JSON.stringify({ catalog: facts, prompts }, null, 1));
    console.log(JSON.stringify({ wrote: second, prompts: prompts.length, writable_tools: facts.writable_tool_ids.length }));
    return;
  }

  if (mode === 'score') {
    if (!repoRoot) {
      console.error('--repo-root needs a directory. Scoring against an empty root would report every cited path as missing and call that a grounding failure.');
      process.exit(2);
    }
    const root: string = repoRoot;
    const responsesDir = second;
    const outFile = process.argv[5] ?? 'probe-score.json';
    const scored = packets.map((packet) => {
      const responsePath = path.join(responsesDir, `${packet.task_id}.json`);
      const base = { task_id: packet.task_id, family: packet.family, repair_objective: isRepairObjective(packet.objective) };
      if (!existsSync(responsePath)) return { ...base, present: false };
      const raw = JSON.parse(readFileSync(responsePath, 'utf8')) as { text?: string; answered?: boolean };
      const text = String(raw.text ?? '');
      let parsed: unknown;
      try {
        parsed = extractJson(text);
      } catch (error) {
        return { ...base, present: true, parse_ok: false, parse_error: String((error as Error).message).slice(0, 200) };
      }
      const validated = validateModelPlan(parsed, workspaceId);
      const guardTasks = validated.tasks.length
        ? validated.tasks.map((task) => ({ tool: task.tool ?? null, toolInput: task.toolInput ?? {} }))
        : (((parsed as { tasks?: Array<{ tool?: string | null; toolInput?: Record<string, unknown> }> }).tasks) ?? []).map((task) => ({ tool: task.tool ?? null, toolInput: task.toolInput ?? {} }));
      const violations = repairPlanViolations(packet.objective, guardTasks);
      const cited: string[] = [];
      // A cited entry that is not a usable string is counted, never dropped: dropping it
      // would make the grounding rate look better than the plan was.
      let citedUnparseable = 0;
      const addCited = (value: unknown): void => {
        if (typeof value !== 'string' || !value.trim()) { citedUnparseable += 1; return; }
        if (!cited.includes(value)) cited.push(value);
      };
      for (const task of guardTasks) {
        for (const value of Object.values(task.toolInput ?? {})) {
          if (typeof value === 'string') for (const found of extractPaths(value)) addCited(found);
        }
      }
      for (const extra of extractPaths(text)) addCited(extra);
      const missing = cited.filter((relative) => {
        const full = path.resolve(root, relative);
        return !(full === path.resolve(root) || full.startsWith(`${path.resolve(root)}${path.sep}`)) || !existsSync(full) || !statSync(full).isFile();
      });
      const verificationText = validated.tasks
        .map((task) => [task.title, task.detail ?? '', ...task.acceptance, String((task.toolInput as Record<string, unknown>)['command'] ?? '')].join(' \n '))
        .join(' \n ');
      return {
        ...base,
        present: true,
        parse_ok: true,
        schema_errors: validated.errors,
        guard_violations: violations.map((violation) => violation.message.slice(0, 300)),
        tools: guardTasks.map((task) => task.tool),
        can_change_source: guardTasks.some((task) => (task.tool ? toolCanChangeSource(task.tool) : false)),
        cited_paths: [...new Set(cited)].slice(0, 40),
        cited_unparseable: citedUnparseable,
        missing_paths: [...new Set(missing)].slice(0, 40),
        verification_text: verificationText.slice(0, 4000),
        task_count: guardTasks.length,
      };
    });
    writeFileSync(outFile, JSON.stringify({ catalog: facts, scored }, null, 1));
    console.log(JSON.stringify({ wrote: outFile, scored: scored.length }));
    return;
  }

  console.error(`unknown mode ${mode}`);
  process.exit(2);
}

main();
